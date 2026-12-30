import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { supabaseAdmin } from '../../supabase';
import { requireAuth } from '../../middleware/auth';
import { requireUserType } from '../../middleware/userType';
import { requirePermission, checkResourceAccess, meetsAccessLevel, isWorkspaceAdmin, isResourceLocked, getPrimaryRolePermissions } from '../../middleware/permissions';
import { containerWorkspaceId, projectAssignmentError } from '../../utils/projects';
import { PARTNER_USER_TYPES } from '@squadhub/shared';
import type { User } from '@squadhub/shared';
import {
  aggregateFolderTimeSummary,
  aggregateFolderElapsedSummary,
} from '../../services/folderShareMetrics';
import { resolveFolderCommittedHours } from '../../utils/folderCommittedHours';

const router = Router();

// Absolute public URL for a design-space share link. Mirrors buildCardShareUrl
// in subscription-cards-admin-requests.ts.
function buildSpaceShareUrl(token: string): string {
  const base =
    process.env.WEB_APP_URL ||
    (process.env.NODE_ENV === 'production' ? 'https://squadhub.in' : 'http://localhost:3000');
  return `${base.replace(/\/$/, '')}/space/${token}`;
}

// Require manager access on a folder before mutating its share link.
async function requireFolderManager(req: Request, res: Response, folderId: string): Promise<boolean> {
  const level = await checkResourceAccess(req.userId!, 'folder', folderId);
  if (!level || !meetsAccessLevel(level, 'manager')) {
    res.status(403).json({ success: false, error: 'Manager access required' });
    return false;
  }
  return true;
}
router.use(requireAuth);
router.use(requireUserType('internal', ...PARTNER_USER_TYPES, 'client', 'client_staff'));

const createSchema = z.object({
  space_id: z.string().uuid(),
  name: z.string().min(1).max(100),
  profile_id: z.string().uuid().optional(),
  client_space_template_id: z.string().uuid().optional(),
  client_id: z.string().uuid().optional(),
  skip_template_lists: z.boolean().optional(),
  parent_folder_id: z.string().uuid().optional(),
  folder_type: z.enum(['folder', 'client']).optional(),
  status_group_id: z.string().uuid().optional(),
  task_type_group_id: z.string().uuid().optional(),
  default_task_type_id: z.string().uuid().nullable().optional(),
});

// GET /pm/folders?space_id=xxx
router.get('/folders', async (req: Request, res: Response) => {
  try {
    const spaceId = req.query.space_id as string;
    if (!spaceId) {
      res.status(400).json({ success: false, error: 'space_id is required' });
      return;
    }

    // Check user has at least viewer access to the parent space
    const userLevel = await checkResourceAccess(req.userId!, 'space', spaceId);
    if (!userLevel) {
      res.status(403).json({ success: false, error: 'You do not have access to this area' });
      return;
    }

    // Non-admins only see active folders. Client-tagged folders appear in
    // the Clients section only, so always exclude them here.
    const admin = await isWorkspaceAdmin(req.userId!);
    let query = supabaseAdmin
      .from('folders')
      .select('*, lists(*)')
      .eq('space_id', spaceId)
      .is('deleted_at', null)
      .is('client_id', null)
      .order('position');

    if (!admin) query = query.eq('status', 'active');

    const { data, error } = await query;

    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    res.json({ success: true, data });
  } catch (err) {
    console.error('Get folders error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// GET /pm/folders/by-client/:clientId — folders owned by a client the user has access to
router.get('/folders/by-client/:clientId', async (req: Request, res: Response) => {
  try {
    const clientId = req.params.clientId as string;

    // User must have any level of client access
    const { data: access } = await supabaseAdmin
      .from('client_user_access')
      .select('id')
      .eq('client_id', clientId)
      .eq('user_id', req.userId!)
      .maybeSingle();
    if (!access) {
      res.status(403).json({ success: false, error: 'No access to this client' });
      return;
    }

    const { data: folderRows, error } = await supabaseAdmin
      .from('folders')
      .select('id, name, space_id, position, client_id, client_space_template_id, client_space_template_version, deleted_at, project_id')
      .eq('client_id', clientId)
      .order('position');

    if (error) {
      console.error('[pm/folders] by-client select error:', error);
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    const active = (folderRows || []).filter((f: any) => !f.deleted_at);

    const templateIds = Array.from(
      new Set(active.map((f: any) => f.client_space_template_id).filter(Boolean) as string[]),
    );
    const templatesMap: Record<string, { id: string; slug: string; name: string; icon: string }> = {};
    if (templateIds.length > 0) {
      const { data: tpls } = await supabaseAdmin
        .from('client_space_templates')
        .select('id, slug, name, icon')
        .in('id', templateIds);
      (tpls || []).forEach((t: any) => { templatesMap[t.id] = t; });
    }

    // Filter to folders the user has access to
    const accessibleFolders = [] as any[];
    for (const f of active) {
      const level = await checkResourceAccess(req.userId!, 'folder', f.id);
      if (level) {
        accessibleFolders.push({
          ...f,
          client_space_template: f.client_space_template_id
            ? templatesMap[f.client_space_template_id] || null
            : null,
          my_access_level: level,
        });
      }
    }

    res.json({ success: true, data: accessibleFolders });
  } catch (err) {
    console.error('Get client folders error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// GET /pm/folders/:folderId/squad-pool — users from this folder's client_user_access
// list, filtered to those NOT already members of the folder. Used by Squad Managers
// to invite teammates to their assigned space.
router.get('/folders/:folderId/squad-pool', async (req: Request, res: Response) => {
  try {
    const folderId = req.params.folderId as string;

    const userLevel = await checkResourceAccess(req.userId!, 'folder', folderId);
    if (!userLevel || userLevel !== 'manager') {
      res.status(403).json({ success: false, error: 'Manager access required' });
      return;
    }

    const { data: folder } = await supabaseAdmin
      .from('folders')
      .select('client_id')
      .eq('id', folderId)
      .single();

    if (!folder?.client_id) {
      res.json({ success: true, data: [] });
      return;
    }

    const { data: access } = await supabaseAdmin
      .from('client_user_access')
      .select('user_id, role_id')
      .eq('client_id', folder.client_id);

    const accessUserIds = Array.from(new Set((access || []).map((a: any) => a.user_id)));
    if (accessUserIds.length === 0) {
      res.json({ success: true, data: [] });
      return;
    }

    // Folder-level members already added
    const { data: existing } = await supabaseAdmin
      .from('resource_memberships')
      .select('user_id')
      .eq('resource_type', 'folder')
      .eq('resource_id', folderId);
    const existingIds = new Set((existing || []).map((e: any) => e.user_id));

    const candidateIds = accessUserIds.filter((id) => !existingIds.has(id));
    if (candidateIds.length === 0) {
      res.json({ success: true, data: [] });
      return;
    }

    const { data: users } = await supabaseAdmin
      .from('users')
      .select('id, display_name, email, avatar_url, user_type')
      .in('id', candidateIds);

    const roleIds = Array.from(new Set((access || []).map((a: any) => a.role_id).filter(Boolean)));
    const rolesMap: Record<string, any> = {};
    if (roleIds.length > 0) {
      const { data: roles } = await supabaseAdmin
        .from('roles')
        .select('id, name, color')
        .in('id', roleIds);
      (roles || []).forEach((r: any) => { rolesMap[r.id] = r; });
    }
    const roleByUser = new Map<string, any>();
    for (const a of access || []) {
      roleByUser.set(a.user_id, a.role_id ? rolesMap[a.role_id] || null : null);
    }

    const enriched = (users || []).map((u: any) => ({
      ...u,
      client_role: roleByUser.get(u.id) || null,
    }));

    res.json({ success: true, data: enriched });
  } catch (err) {
    console.error('Get squad pool error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// GET /pm/folders/:id — requires viewer access on folder
router.get('/folders/:id', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;

    const userLevel = await checkResourceAccess(req.userId!, 'folder', id);
    if (!userLevel) {
      res.status(403).json({ success: false, error: 'You do not have access to this folder or space' });
      return;
    }

    const { data: folder, error } = await supabaseAdmin
      .from('folders')
      .select('*, lists(*), custom_profiles:profile_id(id, slug, name, category, target_type, template, version), client_space_template:client_space_template_id(id, slug, name, icon)')
      .eq('id', id)
      .is('deleted_at', null)
      .single();

    if (error || !folder) {
      res.status(404).json({ success: false, error: 'Folder or space not found' });
      return;
    }

    // Filter out soft-deleted lists
    const lists = (folder.lists || []).filter((l: any) => !l.deleted_at);

    // Child folders ("spaces" within a client folder). Access does NOT cascade
    // from a parent folder, so we return only the sub-folders the caller can
    // actually reach (via their own membership / space access). This lets the
    // mobile Home render a shared client folder as a section listing its spaces.
    //
    // Walk the full parent_folder_id chain (breadth-first, cycle-safe) so the
    // desktop folder view can show and roll up arbitrarily nested subfolders.
    // Traversal continues through folders the caller cannot open because access
    // doesn't cascade — a deeper folder may still be granted directly.
    const childrenByParent = new Map<string, any[]>();
    const seen = new Set<string>([id]);
    let frontier = [id];
    while (frontier.length) {
      const { data: childRows } = await supabaseAdmin
        .from('folders')
        .select('id, name, parent_folder_id, folder_type, position, status, space_id, client_id, client_space_template_id, client_space_template:client_space_template_id(id, slug, name, icon)')
        .in('parent_folder_id', frontier)
        .is('deleted_at', null)
        .eq('status', 'active')
        .order('position');
      const next: string[] = [];
      for (const c of childRows || []) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        const siblings = childrenByParent.get(c.parent_folder_id) || [];
        siblings.push(c);
        childrenByParent.set(c.parent_folder_id, siblings);
        next.push(c.id);
      }
      frontier = next;
    }

    const directChildren = childrenByParent.get(id) || [];
    const subfolders: any[] = [];
    for (const c of directChildren) {
      const lvl = await checkResourceAccess(req.userId!, 'folder', c.id);
      if (lvl) subfolders.push({ ...c, my_access_level: lvl });
    }

    // Every reachable folder below this one, at any depth, with its lists.
    const descendants: any[] = [];
    const queue = [...directChildren];
    while (queue.length) {
      const c = queue.shift()!;
      const lvl = await checkResourceAccess(req.userId!, 'folder', c.id);
      if (lvl) descendants.push({ ...c, my_access_level: lvl, lists: [] as any[] });
      queue.push(...(childrenByParent.get(c.id) || []));
    }
    const descendantFolderIds = descendants.map((d) => d.id);
    if (descendantFolderIds.length > 0) {
      const { data: descendantLists } = await supabaseAdmin
        .from('lists')
        .select('*')
        .in('folder_id', descendantFolderIds)
        .is('deleted_at', null)
        .order('position');
      const listsByFolder = new Map<string, any[]>();
      for (const l of descendantLists || []) {
        const arr = listsByFolder.get(l.folder_id) || [];
        arr.push(l);
        listsByFolder.set(l.folder_id, arr);
      }
      for (const d of descendants) {
        d.lists = (listsByFolder.get(d.id) || []).sort((a: any, b: any) => (a.position || 0) - (b.position || 0));
      }
    }

    res.json({
      success: true,
      data: {
        ...folder,
        lists: lists.sort((a: any, b: any) => (a.position || 0) - (b.position || 0)),
        subfolders,
        descendants,
        profile: folder.custom_profiles,
        custom_profiles: undefined,
        my_access_level: userLevel,
      },
    });
  } catch (err) {
    console.error('Get folder error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// POST /pm/folders — requires can_create_folders + member access on space
router.post('/folders', requirePermission('can_create_folders'), async (req: Request, res: Response) => {
  try {
    const body = createSchema.parse(req.body);

    // Check member+ access on parent space
    const spaceAccess = await checkResourceAccess(req.userId!, 'space', body.space_id);
    if (!spaceAccess || !meetsAccessLevel(spaceAccess, 'member')) {
      res.status(403).json({ success: false, error: 'Member access on the area is required to create folders or spaces' });
      return;
    }

    // Lock check on parent space
    const adminUser = await isWorkspaceAdmin(req.userId!);
    if (!adminUser && await isResourceLocked('space', body.space_id)) {
      res.status(403).json({ success: false, error: 'This area is locked' });
      return;
    }

    if (body.parent_folder_id && !body.client_space_template_id) {
      const { data: parent, error: parentError } = await supabaseAdmin
        .from('folders')
        .select('id, is_locked')
        .eq('id', body.parent_folder_id)
        .eq('space_id', body.space_id)
        .is('deleted_at', null)
        .maybeSingle();

      if (parentError) throw parentError;
      if (!parent) {
        res.status(404).json({ success: false, error: 'Parent folder not found in this area' });
        return;
      }

      const parentAccess = await checkResourceAccess(req.userId!, 'folder', parent.id);
      if (!parentAccess || !meetsAccessLevel(parentAccess, 'member')) {
        res.status(403).json({ success: false, error: 'Member access on the parent folder is required' });
        return;
      }

      if (!adminUser && parent.is_locked) {
        res.status(403).json({ success: false, error: 'The parent folder is locked' });
        return;
      }
    }

    // If profile_id is provided, fetch the profile template
    let profile: any = null;
    if (body.profile_id) {
      const { data: profileData } = await supabaseAdmin
        .from('custom_profiles')
        .select('*')
        .eq('id', body.profile_id)
        .eq('target_type', 'folder')
        .eq('is_enabled', true)
        .single();

      if (!profileData) {
        res.status(400).json({ success: false, error: 'Invalid or disabled profile' });
        return;
      }
      profile = profileData;
    }

    // If a client-space template is provided, fetch it (alternate template source)
    let clientSpaceTemplate: any = null;
    if (body.client_space_template_id) {
      const { data: tpl } = await supabaseAdmin
        .from('client_space_templates')
        .select('*')
        .eq('id', body.client_space_template_id)
        .eq('is_enabled', true)
        .single();

      if (!tpl) {
        res.status(400).json({ success: false, error: 'Invalid or disabled client-space template' });
        return;
      }
      clientSpaceTemplate = tpl;
    }

    // If a client is provided, require workspace admin (sharing is admin-driven).
    if (body.client_id) {
      const wsAdmin = await isWorkspaceAdmin(req.userId!);
      if (!wsAdmin) {
        res.status(403).json({ success: false, error: 'Workspace admin access required to add client spaces' });
        return;
      }
    }

    const { count } = await supabaseAdmin
      .from('folders')
      .select('*', { count: 'exact', head: true })
      .eq('space_id', body.space_id);

    const insertPayload: Record<string, unknown> = {
      space_id: body.space_id,
      name: body.name,
      is_private: true,
      created_by: req.userId!,
      position: count || 0,
    };

    if (body.default_task_type_id !== undefined) {
      insertPayload.default_task_type_id = body.default_task_type_id || null;
    }

    if (profile) {
      insertPayload.profile_id = profile.id;
      insertPayload.profile_version = profile.version;
    }

    if (clientSpaceTemplate) {
      insertPayload.client_space_template_id = clientSpaceTemplate.id;
      insertPayload.client_space_template_version = clientSpaceTemplate.version;
    }

    if (body.client_id) {
      insertPayload.client_id = body.client_id;
    }

    if (body.parent_folder_id) {
      insertPayload.parent_folder_id = body.parent_folder_id;
    }

    if (body.folder_type) {
      insertPayload.folder_type = body.folder_type;
    }

    const { data, error } = await supabaseAdmin
      .from('folders')
      .insert(insertPayload)
      .select()
      .single();

    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    await supabaseAdmin.from('resource_memberships').insert({
      resource_type: 'folder',
      resource_id: data.id,
      user_id: req.userId!,
      access_level: 'manager',
    });

    // Auto-create child lists from profile template
    if (!body.skip_template_lists && profile && profile.template?.lists) {
      const templateLists = profile.template.lists as Array<{ name: string; position: number; default_view?: string }>;
      for (const tl of templateLists) {
        await supabaseAdmin.from('lists').insert({
          space_id: body.space_id,
          folder_id: data.id,
          name: tl.name,
          position: tl.position || 0,
          default_view: tl.default_view || 'list',
          is_private: true,
          created_by: req.userId!,
          profile_id: profile.id,
          profile_version: profile.version,
        });
      }
    }

    // Auto-create child lists from client-space template
    if (!body.skip_template_lists && clientSpaceTemplate && clientSpaceTemplate.template?.lists) {
      const templateLists = clientSpaceTemplate.template.lists as Array<{ name: string; position: number; default_view?: string }>;
      for (const tl of templateLists) {
        const { error: listErr } = await supabaseAdmin.from('lists').insert({
          space_id: body.space_id,
          folder_id: data.id,
          name: tl.name,
          position: tl.position || 0,
          is_private: true,
          created_by: req.userId!,
        });
        if (listErr) {
          console.error('[pm/folders] child list insert failed:', listErr);
        }
      }
    }

    // Status-group inheritance for templated spaces (designer / editor / …):
    // explicit body.status_group_id wins, else the group applied to the
    // space template in admin ("future spaces get it automatically").
    // The folder-level assignment is always recorded; when the parent
    // area still carries the untouched 3-row seed, the area board is
    // synced too so the new space works end-to-end today.
    try {
      const { upsertAssignment, getAssignmentFor, spaceHasSeedStatuses, syncSpaceToGroup } =
        await import('../../utils/statusGroups');
      let inheritedGroupId: string | null = body.status_group_id || null;
      if (!inheritedGroupId && clientSpaceTemplate) {
        const tplAssign = await getAssignmentFor('template', clientSpaceTemplate.id);
        inheritedGroupId = tplAssign?.group_id || null;
      }
      if (inheritedGroupId) {
        await upsertAssignment(inheritedGroupId, 'folder', data.id, req.userId!);
        const spaceAssign = await getAssignmentFor('space', body.space_id);
        if (!spaceAssign && (await spaceHasSeedStatuses(body.space_id))) {
          await syncSpaceToGroup(body.space_id, inheritedGroupId);
          await upsertAssignment(inheritedGroupId, 'space', body.space_id, req.userId!);
        }
      }
    } catch (e) {
      console.error('[pm/folders] status-group inheritance error:', e);
    }

    try {
      const { upsertAssignment: upsertTaskTypeAssignment, getAssignmentFor: getTaskTypeAssignmentFor } =
        await import('../../utils/taskTypeGroups');
      let inheritedTTGroupId: string | null = body.task_type_group_id || null;
      if (!inheritedTTGroupId && clientSpaceTemplate) {
        const tplAssign = await getTaskTypeAssignmentFor('template', clientSpaceTemplate.id);
        inheritedTTGroupId = tplAssign?.group_id || null;
      }
      if (inheritedTTGroupId) {
        await upsertTaskTypeAssignment(inheritedTTGroupId, 'folder', data.id, req.userId!);
      }
    } catch (e) {
      console.error('[pm/folders] task-type-group inheritance error:', e);
    }

    res.status(201).json({ success: true, data });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ success: false, error: err.errors[0].message });
      return;
    }
    console.error('Create folder error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// PUT /pm/folders/:id — requires manager access on folder
// GET /pm/folders/:id/assignable-users — viewer+ members of the folder or its
// parent space. Powers the auto-assign picker in folder settings.
router.get('/folders/:id/assignable-users', async (req: Request, res: Response) => {
  try {
    const folderId = req.params.id as string;

    const userLevel = await checkResourceAccess(req.userId!, 'folder', folderId);
    if (!userLevel) {
      res.status(403).json({ success: false, error: 'You do not have access to this folder or space' });
      return;
    }

    const resourceFilters: Array<{ type: string; id: string }> = [
      { type: 'folder', id: folderId },
    ];

    const { data: folder } = await supabaseAdmin
      .from('folders')
      .select('space_id')
      .eq('id', folderId)
      .single();
    if ((folder as any)?.space_id) {
      resourceFilters.push({ type: 'space', id: (folder as any).space_id });
    }

    const orClauses = resourceFilters
      .map(f => `and(resource_type.eq.${f.type},resource_id.eq.${f.id})`)
      .join(',');

    const { data: memberships, error } = await supabaseAdmin
      .from('resource_memberships')
      .select('user_id, users!resource_memberships_user_id_fkey(id, display_name, email, avatar_url, user_type, is_admin, status, created_at)')
      .or(orClauses);

    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    const seen = new Set<string>();
    const users: User[] = [];
    for (const m of (memberships || []) as any[]) {
      if (!m.users || seen.has(m.user_id)) continue;
      if (m.users.status && m.users.status !== 'active') continue;
      seen.add(m.user_id);
      users.push(m.users as User);
    }

    users.sort((a, b) => (a.display_name || a.email).localeCompare(b.display_name || b.email));

    res.json({ success: true, data: users });
  } catch (err) {
    console.error('Get folder assignable users error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

router.put('/folders/:id', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;

    const userLevel = await checkResourceAccess(req.userId!, 'folder', id);
    if (!userLevel || !meetsAccessLevel(userLevel, 'manager')) {
      res.status(403).json({ success: false, error: 'Manager access required to update folders or spaces' });
      return;
    }

    const adminUser = await isWorkspaceAdmin(req.userId!);
    if (!adminUser && await isResourceLocked('folder', id)) {
      res.status(403).json({ success: false, error: 'This folder or space is locked' });
      return;
    }

    const updates: Record<string, unknown> = {};
    if (req.body.name !== undefined) updates.name = req.body.name;
    if (req.body.space_id !== undefined) updates.space_id = req.body.space_id;
    // Nested-folder move: `parent_folder_id` may be a folder id (nest under it)
    // or null (move to the top level of the destination space).
    const parentProvided = req.body.parent_folder_id !== undefined;
    const requestedParentId: string | null =
      parentProvided && req.body.parent_folder_id ? String(req.body.parent_folder_id) : null;
    if (typeof req.body.group_tasks === 'boolean') updates.group_tasks = req.body.group_tasks;
    if (Array.isArray(req.body.auto_assignee_ids)) updates.auto_assignee_ids = req.body.auto_assignee_ids;
    if (req.body.default_task_type_id !== undefined) updates.default_task_type_id = req.body.default_task_type_id || null;
    if (req.body.project_id !== undefined) {
      const projectId = req.body.project_id || null;
      if (projectId) {
        const workspaceId = await containerWorkspaceId('folder', id);
        const projectError = await projectAssignmentError(projectId, workspaceId);
        if (projectError) {
          res.status(400).json({ success: false, error: projectError });
          return;
        }
      }
      updates.project_id = projectId;
    }

    // Read the current row once when the request can change its place in the
    // tree (space move and/or re-parent).
    type FolderPlacement = { space_id: string; parent_folder_id: string | null; folder_type: string | null };
    let currentFolder: FolderPlacement | null = null;
    if (updates.space_id !== undefined || parentProvided) {
      const { data: cf, error: cfErr } = await supabaseAdmin
        .from('folders')
        .select('space_id, parent_folder_id, folder_type')
        .eq('id', id)
        .is('deleted_at', null)
        .maybeSingle();
      if (cfErr) throw cfErr;
      if (!cf) {
        res.status(404).json({ success: false, error: 'Folder or space not found' });
        return;
      }
      currentFolder = cf as FolderPlacement;
    }

    // If moving to a new space, validate destination access + lock, then
    // cascade the space_id change to this folder's subtree so the invariant
    // "list.space_id == folder.space_id" holds.
    let newSpaceId: string | null = null;
    const oldSpaceId: string | null = currentFolder?.space_id ?? null;
    if (updates.space_id) {
      if (updates.space_id !== oldSpaceId) {
        newSpaceId = updates.space_id as string;
        const { data: destSpace } = await supabaseAdmin
          .from('spaces')
          .select('id, deleted_at')
          .eq('id', newSpaceId)
          .single();
        if (!destSpace || destSpace.deleted_at) {
          res.status(400).json({ success: false, error: 'Destination area does not exist' });
          return;
        }
        const destAccess = await checkResourceAccess(req.userId!, 'space', newSpaceId);
        if (!destAccess || !meetsAccessLevel(destAccess, 'member')) {
          res.status(403).json({ success: false, error: 'Member access required on destination area' });
          return;
        }
        if (!adminUser && await isResourceLocked('space', newSpaceId)) {
          res.status(403).json({ success: false, error: 'Destination area is locked' });
          return;
        }
      }
    }

    const targetSpaceId: string | null = (updates.space_id as string | undefined) ?? oldSpaceId;

    // Re-parenting. The old parent lives in the old space, so a plain space
    // move detaches the folder (it lands at the top level of the destination)
    // unless the caller names a new parent.
    if (parentProvided) {
      updates.parent_folder_id = requestedParentId;
    } else if (newSpaceId && currentFolder?.parent_folder_id) {
      updates.parent_folder_id = null;
    }

    if (requestedParentId) {
      if (requestedParentId === id) {
        res.status(400).json({ success: false, error: 'A folder cannot be moved into itself' });
        return;
      }
      // Client folders render as the top-level client section; nesting one
      // inside a regular folder would hide that section from the sidebar.
      if (currentFolder?.folder_type === 'client') {
        res.status(400).json({ success: false, error: 'Client folders cannot be moved into another folder' });
        return;
      }

      const { data: parent, error: parentError } = await supabaseAdmin
        .from('folders')
        .select('id, space_id, parent_folder_id, is_locked')
        .eq('id', requestedParentId)
        .is('deleted_at', null)
        .maybeSingle();
      if (parentError) throw parentError;
      if (!parent) {
        res.status(404).json({ success: false, error: 'Destination folder not found' });
        return;
      }
      if (parent.space_id !== targetSpaceId) {
        res.status(400).json({ success: false, error: 'Destination folder must be in the same area' });
        return;
      }

      // Cycle guard: walking up from the destination must never reach this
      // folder, otherwise the subtree would detach from the tree.
      let cursor: string | null = parent.parent_folder_id;
      for (let hops = 0; cursor && hops < 100; hops++) {
        if (cursor === id) {
          res.status(400).json({ success: false, error: 'A folder cannot be moved into its own subfolder' });
          return;
        }
        const { data: ancestor } = await supabaseAdmin
          .from('folders')
          .select('parent_folder_id')
          .eq('id', cursor)
          .maybeSingle();
        cursor = (ancestor as { parent_folder_id?: string | null } | null)?.parent_folder_id ?? null;
      }

      const parentAccess = await checkResourceAccess(req.userId!, 'folder', parent.id);
      if (!parentAccess || !meetsAccessLevel(parentAccess, 'member')) {
        res.status(403).json({ success: false, error: 'Member access on the destination folder is required' });
        return;
      }
      if (!adminUser && parent.is_locked) {
        res.status(403).json({ success: false, error: 'The destination folder is locked' });
        return;
      }
    }

    // Snapshot the subtree before the update so nested folders and their lists
    // follow a cross-space move (and can be rolled back together on failure).
    let subtreeIds: string[] = [];
    if (newSpaceId) {
      subtreeIds = [id];
      let frontier = [id];
      for (let depth = 0; depth < 50 && frontier.length > 0; depth++) {
        const { data: children } = await supabaseAdmin
          .from('folders')
          .select('id')
          .in('parent_folder_id', frontier)
          .is('deleted_at', null);
        const next = (children || [])
          .map((c: { id: string }) => c.id)
          .filter((cid) => !subtreeIds.includes(cid));
        subtreeIds.push(...next);
        frontier = next;
      }
    }

    const { data, error } = await supabaseAdmin
      .from('folders')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    // Cascade: move the rest of the subtree (nested folders + all their lists)
    // with the folder so their space_id matches.
    if (newSpaceId && oldSpaceId && newSpaceId !== oldSpaceId) {
      let cascadeError: unknown = null;
      if (subtreeIds.length > 1) {
        const { error: folderCascadeErr } = await supabaseAdmin
          .from('folders')
          .update({ space_id: newSpaceId })
          .in('id', subtreeIds.slice(1))
          .is('deleted_at', null);
        cascadeError = folderCascadeErr;
      }
      if (!cascadeError) {
        const { error: listCascadeErr } = await supabaseAdmin
          .from('lists')
          .update({ space_id: newSpaceId })
          .in('folder_id', subtreeIds)
          .is('deleted_at', null);
        cascadeError = listCascadeErr;
      }
      if (cascadeError) {
        // Roll back the folder move to keep the invariant.
        await supabaseAdmin.from('folders').update({ space_id: oldSpaceId }).in('id', subtreeIds);
        await supabaseAdmin.from('lists').update({ space_id: oldSpaceId }).in('folder_id', subtreeIds);
        console.error('[pm/folders] cascade move failed, rolled back:', cascadeError);
        res.status(500).json({ success: false, error: 'Failed to move the folder contents; folder move rolled back' });
        return;
      }
    }

    res.json({ success: true, data });
  } catch (err) {
    console.error('Update folder error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// DELETE /pm/folders/:id — soft-delete, requires manager access
router.delete('/folders/:id', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;

    const userLevel = await checkResourceAccess(req.userId!, 'folder', id);
    if (!userLevel || !meetsAccessLevel(userLevel, 'manager')) {
      res.status(403).json({ success: false, error: 'Manager access required to delete folders or spaces' });
      return;
    }

    const adminUser = await isWorkspaceAdmin(req.userId!);
    if (!adminUser && await isResourceLocked('folder', id)) {
      res.status(403).json({ success: false, error: 'This folder or space is locked' });
      return;
    }

    const now = new Date().toISOString();

    // Soft-delete the folder
    const { error } = await supabaseAdmin
      .from('folders')
      .update({ deleted_at: now })
      .eq('id', id);

    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    // Also soft-delete child lists
    await supabaseAdmin.from('lists').update({ deleted_at: now }).eq('folder_id', id).is('deleted_at', null);

    res.json({ success: true, message: 'Folder or space moved to trash' });
  } catch (err) {
    console.error('Delete folder error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// ============================================================
// GET /pm/folders/:id/link-status
//
// Returns whether this folder (client space) is linked to a
// subscription card via linked_folder_id.
// ============================================================
router.get('/folders/:id/link-status', async (req: Request, res: Response) => {
  try {
    const folderId = req.params.id as string;

    const userLevel = await checkResourceAccess(req.userId!, 'folder', folderId);
    if (!userLevel) {
      res.status(403).json({ success: false, error: 'You do not have access to this folder or space' });
      return;
    }

    const { data: folder } = await supabaseAdmin
      .from('folders')
      .select('space_id')
      .eq('id', folderId)
      .single();
    let workspaceId: string | null = null;
    if (folder?.space_id) {
      const { data: space } = await supabaseAdmin
        .from('spaces')
        .select('workspace_id')
        .eq('id', folder.space_id)
        .single();
      workspaceId = space?.workspace_id || null;
    }

    // Two assigned cards can share one client space (same client, two
    // subscriptions). maybeSingle() 500s on that and the UI shows "No card
    // linked" even though linked_folder_id is set.
    const { data: card } = await supabaseAdmin
      .from('subscription_cards')
      .select('card_code, linked_at, billing_start_date')
      .eq('linked_folder_id', folderId)
      .is('deleted_at', null)
      .order('linked_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    // Period-aware committed hours: follows the card's assignment-term timeline,
    // so a mid-engagement plan change (upgrade/downgrade) yields a blended
    // monthly figure (old plan before the change date, new plan after) instead
    // of a wholesale flip. `daily_targets` gives the per-day allotment so the
    // weekly bars can reflect the boundary too.
    const committed = await resolveFolderCommittedHours(folderId);
    const billingStartDate = card?.billing_start_date ?? null;

    res.json({
      success: true,
      data: {
        linked: !!card,
        card_code: card?.card_code ?? null,
        linked_at: card?.linked_at ?? null,
        billing_start_date: billingStartDate,
        daily_hours: committed.daily_hours,
        weekly_hours: committed.weekly_hours,
        monthly_hours: committed.monthly_hours,
        // Kept for backward compat; monthly_hours is already period-aware.
        prorated_monthly_hours: committed.monthly_hours,
        daily_targets: committed.daily_targets,
        workspace_id: workspaceId,
      },
    });
  } catch (err) {
    console.error('Folder link status error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

const SUBSCRIPTION_TO_TEMPLATE_SLUGS: Record<string, string[]> = {
  designer: ['design-space'],
  video_editor: ['video-editing-space'],
  designer_video_editor: ['design-space', 'video-editing-space'],
};

// ============================================================
// POST /pm/folders/:id/link-to-card
//
// Link a subscription card to this client-space folder using
// the card's unique 6-character code.
// ============================================================
const linkToCardSchema = z.object({
  card_code: z.string().min(1),
});

router.post('/folders/:id/link-to-card', async (req: Request, res: Response) => {
  try {
    const folderId = req.params.id as string;
    const parsed = linkToCardSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ success: false, error: parsed.error.issues[0]?.message ?? 'Invalid body' });
      return;
    }

    const userLevel = await checkResourceAccess(req.userId!, 'folder', folderId);
    if (!userLevel) {
      res.status(403).json({ success: false, error: 'You do not have access to this folder or space' });
      return;
    }

    const { card_code } = parsed.data;

    // 1. Find card by code
    const { data: card, error: cardErr } = await supabaseAdmin
      .from('subscription_cards')
      .select('id, card_code, linked_folder_id, submission_subscription_id, service_type, state')
      .eq('card_code', card_code)
      .maybeSingle();

    if (cardErr) { res.status(500).json({ success: false, error: cardErr.message }); return; }
    if (!card) { res.status(404).json({ success: false, error: 'Card not found for this code' }); return; }
    if (card.linked_folder_id) {
      res.status(409).json({ success: false, error: 'This card is already linked to a space' });
      return;
    }

    // 2. Verify folder is a client space
    const { data: folder, error: folderErr } = await supabaseAdmin
      .from('folders')
      .select('id, client_space_template_id')
      .eq('id', folderId)
      .maybeSingle();

    if (folderErr) { res.status(500).json({ success: false, error: folderErr.message }); return; }
    if (!folder) { res.status(404).json({ success: false, error: 'Folder or space not found' }); return; }
    if (!folder.client_space_template_id) {
      res.status(400).json({ success: false, error: 'This folder is not a client space' });
      return;
    }

    // 3. Look up template slug
    const { data: template, error: tplErr } = await supabaseAdmin
      .from('client_space_templates')
      .select('slug, name')
      .eq('id', folder.client_space_template_id)
      .maybeSingle();

    if (tplErr) { res.status(500).json({ success: false, error: tplErr.message }); return; }
    if (!template) { res.status(404).json({ success: false, error: 'Client space template not found' }); return; }

    // 4. Validate compatibility
    //    Try primary path (via submission_subscription_id + subscription slug)
    //    then fall back to matching card.service_type against template slug.
    let compatible = false;

    // 4a. subscription-slug path
    if (card.submission_subscription_id) {
      const { data: stagedSub } = await supabaseAdmin
        .from('client_submission_subscriptions')
        .select('subscription_id')
        .eq('id', card.submission_subscription_id)
        .maybeSingle();

      if (stagedSub) {
        const { data: subscription } = await supabaseAdmin
          .from('subscriptions')
          .select('slug')
          .eq('id', stagedSub.subscription_id)
          .maybeSingle();

        if (subscription) {
          const allowed = SUBSCRIPTION_TO_TEMPLATE_SLUGS[subscription.slug];
          if (allowed?.includes(template.slug)) compatible = true;
        }
      }
    }

    // 4b. service_type fallback
    if (!compatible && card.service_type) {
      const svc = card.service_type.toLowerCase();
      const combinedSvc = svc.replace(/[^a-z0-9]/g, '');
      if (template.slug === 'design-space' && (combinedSvc.includes('design') || combinedSvc.includes('brand'))) {
        compatible = true;
      } else if (template.slug === 'video-editing-space' && (combinedSvc.includes('editor') || combinedSvc.includes('video') || combinedSvc.includes('edit'))) {
        compatible = true;
      }
    }

    if (!compatible) {
      res.status(400).json({
        success: false,
        error: `This card type is not compatible with "${template.name}" spaces.`,
      });
      return;
    }

    // 5. Stamp the link
    const now = new Date().toISOString();
    const { error: updErr } = await supabaseAdmin
      .from('subscription_cards')
      .update({ linked_folder_id: folderId, linked_at: now })
      .eq('id', card.id);

    if (updErr) { res.status(500).json({ success: false, error: updErr.message }); return; }

    res.json({
      success: true,
      data: {
        card_id: card.id,
        card_code,
        linked_folder_id: folderId,
        linked_at: now,
        space_name: template.name,
      },
    });
  } catch (err) {
    console.error('Link to card error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// ============================================================
// POST /pm/folders/:id/billing-start-date
//
// Set or clear the billing start date for the linked card.
// When set, the first month's hours are prorated based on
// remaining calendar days from that date.
// ============================================================
const billingStartDateSchema = z.object({
  billing_start_date: z.string().nullable(),
});

router.post('/folders/:id/billing-start-date', async (req: Request, res: Response) => {
  try {
    const folderId = req.params.id as string;

    const userLevel = await checkResourceAccess(req.userId!, 'folder', folderId);
    if (!userLevel) {
      res.status(403).json({ success: false, error: 'You do not have access to this folder or space' });
      return;
    }

    const parsed = billingStartDateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ success: false, error: parsed.error.issues[0]?.message ?? 'Invalid body' });
      return;
    }

    const { billing_start_date } = parsed.data;

    if (billing_start_date != null && !/^\d{4}-\d{2}-\d{2}$/.test(billing_start_date)) {
      res.status(400).json({ success: false, error: 'billing_start_date must be YYYY-MM-DD or null' });
      return;
    }

    const { data: card } = await supabaseAdmin
      .from('subscription_cards')
      .select('id')
      .eq('linked_folder_id', folderId)
      .maybeSingle();

    if (!card) {
      res.status(404).json({ success: false, error: 'No linked card found for this space' });
      return;
    }

    const { error: updErr } = await supabaseAdmin
      .from('subscription_cards')
      .update({ billing_start_date })
      .eq('id', card.id);

    if (updErr) {
      res.status(500).json({ success: false, error: updErr.message });
      return;
    }

    res.json({ success: true, data: { billing_start_date } });
  } catch (err) {
    console.error('Set billing start date error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// GET /pm/folders/:id/time-summary?from=YYYY-MM-DD&to=YYYY-MM-DD
// Aggregates task_time_entries across all users for tasks inside this folder.
// Returns one row per date that has logged time. Used by the space dashboard.
router.get('/folders/:id/time-summary', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const from = String(req.query.from || '').trim();
    const to = String(req.query.to || '').trim();

    if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      res.status(400).json({ success: false, error: 'from and to query params (YYYY-MM-DD) are required' });
      return;
    }

    const userLevel = await checkResourceAccess(req.userId!, 'folder', id);
    if (!userLevel) {
      res.status(403).json({ success: false, error: 'You do not have access to this folder or space' });
      return;
    }

    // Aggregation (lists → tasks → task_time_entries, IST-bucketed) is shared
    // with the public design-space share view via this helper. Elapsed
    // (idle-day) time is merged in per date so the report shows Actual +
    // Elapsed side by side.
    const [actual, elapsed] = await Promise.all([
      aggregateFolderTimeSummary(id, from, to),
      aggregateFolderElapsedSummary(id, from, to),
    ]);
    const byDate = new Map<string, { date: string; total_work_seconds: number; elapsed_seconds: number }>();
    for (const r of actual) byDate.set(r.date, { date: r.date, total_work_seconds: r.total_work_seconds, elapsed_seconds: 0 });
    for (const r of elapsed) {
      const row = byDate.get(r.date) || { date: r.date, total_work_seconds: 0, elapsed_seconds: 0 };
      row.elapsed_seconds = r.elapsed_seconds;
      byDate.set(r.date, row);
    }
    const data = Array.from(byDate.values()).sort((a, b) => (a.date < b.date ? -1 : 1));
    res.json({ success: true, data });
  } catch (err) {
    console.error('Get folder time summary error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// Elapsed-time edit/remove (Squad manager / admin only). Backed by
// elapsed_time_entries (migration 149); the cron auto-writes 'midday'/'afternoon'
// rows, and these endpoints let a manager override or clear a day. A manual edit
// replaces the whole day with one 'manual' row so the report total equals the
// entered value exactly.
async function canEditElapsedTime(userId: string): Promise<boolean> {
  const { data: me } = await supabaseAdmin
    .from('users')
    .select('is_admin')
    .eq('id', userId)
    .single();
  if ((me as any)?.is_admin) return true;
  const perms = await getPrimaryRolePermissions(userId);
  return perms.can_edit_elapsed_time === true;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// PUT /pm/folders/:id/elapsed  { date: 'YYYY-MM-DD', hours: number }
router.put('/folders/:id/elapsed', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const date = String(req.body?.date || '').trim();
    const hours = Number(req.body?.hours);
    if (!DATE_RE.test(date) || !Number.isFinite(hours) || hours < 0) {
      res.status(400).json({ success: false, error: 'date (YYYY-MM-DD) and a non-negative hours are required' });
      return;
    }
    if (!(await checkResourceAccess(req.userId!, 'folder', id))) {
      res.status(403).json({ success: false, error: 'You do not have access to this folder or space' });
      return;
    }
    if (!(await canEditElapsedTime(req.userId!))) {
      res.status(403).json({ success: false, error: 'Your role cannot edit elapsed time' });
      return;
    }

    // workspace_id for the new row, via the folder's space.
    const { data: folder } = await supabaseAdmin
      .from('folders')
      .select('space:space_id(workspace_id)')
      .eq('id', id)
      .maybeSingle();
    const workspaceId = (folder as any)?.space?.workspace_id ?? null;

    // Replace the whole day with a single manual row so the total equals `hours`.
    await supabaseAdmin.from('elapsed_time_entries').delete().eq('folder_id', id).eq('date', date);
    const { error } = await supabaseAdmin.from('elapsed_time_entries').insert({
      folder_id: id,
      workspace_id: workspaceId,
      date,
      stage: 'manual',
      seconds: Math.round(hours * 3600),
      source: 'manual',
      created_by: req.userId!,
    });
    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }
    res.json({ success: true, data: { date, seconds: Math.round(hours * 3600) } });
  } catch (err) {
    console.error('Edit elapsed time error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// DELETE /pm/folders/:id/elapsed?date=YYYY-MM-DD — clear a day's elapsed time.
router.delete('/folders/:id/elapsed', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const date = String(req.query.date || '').trim();
    if (!DATE_RE.test(date)) {
      res.status(400).json({ success: false, error: 'date (YYYY-MM-DD) query param is required' });
      return;
    }
    if (!(await checkResourceAccess(req.userId!, 'folder', id))) {
      res.status(403).json({ success: false, error: 'You do not have access to this folder or space' });
      return;
    }
    if (!(await canEditElapsedTime(req.userId!))) {
      res.status(403).json({ success: false, error: 'Your role cannot edit elapsed time' });
      return;
    }
    const { error } = await supabaseAdmin
      .from('elapsed_time_entries')
      .delete()
      .eq('folder_id', id)
      .eq('date', date);
    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }
    res.json({ success: true });
  } catch (err) {
    console.error('Delete elapsed time error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// ============================================================
// Design-space PUBLIC share link management (manager only).
// Backed by `design_space_share_links` (migration 134). Persistent: a link
// can be enabled, disabled, or deleted. At most one row per folder.
// The public, unauthenticated read/submit surface lives in
// routes/design-share-public.ts.
// ============================================================

function shareLinkPayload(row: { id: string; enabled: boolean }) {
  return { token: row.id, url: buildSpaceShareUrl(row.id), enabled: row.enabled };
}

// GET /pm/folders/:id/share-link — current link for this design space, or null.
router.get('/folders/:id/share-link', async (req: Request, res: Response) => {
  try {
    const folderId = req.params.id as string;
    if (!(await requireFolderManager(req, res, folderId))) return;

    const { data } = await supabaseAdmin
      .from('design_space_share_links')
      .select('id, enabled')
      .eq('folder_id', folderId)
      .maybeSingle();

    res.json({ success: true, data: data ? shareLinkPayload(data) : null });
  } catch (err) {
    console.error('Get design share link error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// POST /pm/folders/:id/share-link — create the link if absent (else return the
// existing one). `?rotate=1` deletes the current link and issues a fresh token.
router.post('/folders/:id/share-link', async (req: Request, res: Response) => {
  try {
    const folderId = req.params.id as string;
    if (!(await requireFolderManager(req, res, folderId))) return;

    // Public links live at the CLIENT-folder level (the folder that groups the
    // design/video spaces). Refuse to attach one to a regular folder so internal
    // project folders can't be exposed publicly by mistake.
    const { data: folderRow } = await supabaseAdmin
      .from('folders')
      .select('folder_type')
      .eq('id', folderId)
      .maybeSingle();
    if ((folderRow as any)?.folder_type !== 'client') {
      res.status(400).json({ success: false, error: 'A public link can only be created on a client folder' });
      return;
    }

    const rotate = String(req.query.rotate || '') === '1' || req.query.rotate === 'true';
    if (rotate) {
      await supabaseAdmin.from('design_space_share_links').delete().eq('folder_id', folderId);
    } else {
      const { data: existing } = await supabaseAdmin
        .from('design_space_share_links')
        .select('id, enabled')
        .eq('folder_id', folderId)
        .maybeSingle();
      if (existing) {
        res.json({ success: true, data: shareLinkPayload(existing) });
        return;
      }
    }

    const { data, error } = await supabaseAdmin
      .from('design_space_share_links')
      .insert({ folder_id: folderId, created_by: req.userId! })
      .select('id, enabled')
      .single();
    if (error || !data) {
      res.status(500).json({ success: false, error: error?.message || 'Failed to generate link' });
      return;
    }
    res.json({ success: true, data: shareLinkPayload(data) });
  } catch (err) {
    console.error('Generate design share link error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// PATCH /pm/folders/:id/share-link — toggle enabled on/off.
const shareLinkPatchSchema = z.object({ enabled: z.boolean() });
router.patch('/folders/:id/share-link', async (req: Request, res: Response) => {
  try {
    const folderId = req.params.id as string;
    if (!(await requireFolderManager(req, res, folderId))) return;
    const { enabled } = shareLinkPatchSchema.parse(req.body);

    const { data, error } = await supabaseAdmin
      .from('design_space_share_links')
      .update({ enabled, updated_at: new Date().toISOString() })
      .eq('folder_id', folderId)
      .select('id, enabled')
      .maybeSingle();
    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }
    if (!data) {
      res.status(404).json({ success: false, error: 'No share link to update' });
      return;
    }
    res.json({ success: true, data: shareLinkPayload(data) });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ success: false, error: err.errors[0].message });
      return;
    }
    console.error('Update design share link error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// DELETE /pm/folders/:id/share-link — remove the link entirely.
router.delete('/folders/:id/share-link', async (req: Request, res: Response) => {
  try {
    const folderId = req.params.id as string;
    if (!(await requireFolderManager(req, res, folderId))) return;

    const { error } = await supabaseAdmin
      .from('design_space_share_links')
      .delete()
      .eq('folder_id', folderId);
    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }
    res.json({ success: true, data: null });
  } catch (err) {
    console.error('Delete design share link error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

export default router;
