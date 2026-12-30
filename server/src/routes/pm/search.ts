import { Router, Request, Response } from 'express';
import { supabaseAdmin } from '../../supabase';
import { requireAuth } from '../../middleware/auth';
import { requireUserType } from '../../middleware/userType';
import { PARTNER_USER_TYPES } from '@squadhub/shared';

const router = Router();

// Batch size for title matches scanned when splitting open from completed.
const TASK_SCAN_BATCH_SIZE = 1000;

router.use(requireAuth);
router.use(requireUserType('internal', ...PARTNER_USER_TYPES, 'client', 'client_staff'));

function checkSearchScope(step: string, error: unknown) {
  if (!error) return;
  console.error(`[pm/search] ${step}:`, error);
  throw error;
}

// Resolve workspace-scoped admin status (workspace_members can have multiple rows
// per user across workspaces, so we filter by workspace_id rather than using .single()).
async function isAdminInWorkspace(userId: string, workspaceId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('workspace_members')
    .select('role')
    .eq('user_id', userId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  checkSearchScope('isAdminInWorkspace', error);
  return data?.role === 'admin' || data?.role === 'super_admin';
}

// GET /pm/search?workspace_id=xxx&q=...&limit=25
// Workspace-wide search: task titles, optional descriptions, and container
// names (spaces/folders/lists) for palette navigation — all scoped to what the
// user can access.
//
// Pass completed_limit to cap open and completed title matches separately
// (`limit` then applies to open tasks only, which come first in the response).
// Without it, `limit` covers both together. `description_limit` defaults to
// `limit`. `more` says which groups had further matches that were left out.
router.get('/search', async (req: Request, res: Response) => {
  try {
    const workspaceId = req.query.workspace_id as string;
    const rawQuery = (req.query.q as string) || '';
    const q = rawQuery.trim();
    const limit = Math.min(parseInt((req.query.limit as string) || '25', 10) || 25, 50);

    if (!workspaceId) {
      res.status(400).json({ success: false, error: 'workspace_id is required' });
      return;
    }

    if (q.length < 1) {
      res.json({ success: true, data: { tasks: [], descriptions: [], spaces: [], folders: [], lists: [] } });
      return;
    }

    const userId = req.userId!;
    const parseLimit = (value: unknown) => Math.min(Math.max(parseInt(String(value), 10) || limit, 1), 50);
    const completedLimit = req.query.completed_limit === undefined ? null : parseLimit(req.query.completed_limit);
    const descriptionLimit = parseLimit(req.query.description_limit);
    const section = req.query.section;
    const requestedOffset = Number(req.query.offset ?? 0);
    const offset = Number.isSafeInteger(requestedOffset) && requestedOffset > 0 ? requestedOffset : 0;
    const pageOffset = (key: string) => section === key ? offset : 0;
    const containerLimit = parseLimit(req.query.container_limit);
    const includeDescriptions = req.query.include_descriptions === 'true';

    // 1. All non-deleted spaces in this workspace
    const { data: workspaceSpaces, error: spacesErr } = await supabaseAdmin
      .from('spaces')
      .select('id, name, created_by, kind, status, position')
      .eq('workspace_id', workspaceId)
      .is('deleted_at', null);
    checkSearchScope('spaces', spacesErr);

    const workspaceSpaceIds = (workspaceSpaces || []).map((s: any) => s.id);
    if (workspaceSpaceIds.length === 0) {
      res.json({ success: true, data: { tasks: [], descriptions: [], spaces: [], folders: [], lists: [] } });
      return;
    }

    // 2. Resolve accessible list IDs in this workspace
    const admin = await isAdminInWorkspace(userId, workspaceId);

    const spaceByList = new Map<string, string>();
    // Access sets shared by the task search below and the container-name search
    // (spaces/folders/lists) further down.
    const accessibleSpaceIds = new Set<string>();
    const accessibleFolderIds = new Set<string>();

    if (admin) {
      // Admins see everything in the workspace
      for (const id of workspaceSpaceIds) accessibleSpaceIds.add(id);
      const { data: allLists, error: allListsErr } = await supabaseAdmin
        .from('lists')
        .select('id, space_id')
        .in('space_id', workspaceSpaceIds)
        .is('deleted_at', null);
      checkSearchScope('admin allLists', allListsErr);
      for (const list of allLists || []) spaceByList.set(list.id, list.space_id);
    } else {
      // Resolve via creator-of + resource_memberships at each level
      const [memSpaceRes, memFolderRes, memListRes] = await Promise.all([
        supabaseAdmin
          .from('resource_memberships')
          .select('resource_id')
          .eq('resource_type', 'space')
          .eq('user_id', userId),
        supabaseAdmin
          .from('resource_memberships')
          .select('resource_id')
          .eq('resource_type', 'folder')
          .eq('user_id', userId),
        supabaseAdmin
          .from('resource_memberships')
          .select('resource_id')
          .eq('resource_type', 'list')
          .eq('user_id', userId),
      ]);
      checkSearchScope('memSpace', memSpaceRes.error);
      checkSearchScope('memFolder', memFolderRes.error);
      checkSearchScope('memList', memListRes.error);

      for (const id of (memSpaceRes.data || []).map((m: any) => m.resource_id)) {
        if (workspaceSpaceIds.includes(id)) accessibleSpaceIds.add(id);
      }
      for (const s of (workspaceSpaces || [])) {
        if (s.created_by === userId) accessibleSpaceIds.add(s.id);
      }

      // Lists in accessible spaces (space-level inheritance) — scoped to this workspace
      let listsViaSpace: any[] = [];
      if (accessibleSpaceIds.size > 0) {
        const r = await supabaseAdmin
          .from('lists')
          .select('id, folder_id, space_id')
          .in('space_id', Array.from(accessibleSpaceIds))
          .is('deleted_at', null);
        checkSearchScope('listsViaSpace', r.error);
        listsViaSpace = r.data || [];
      }

      // Folders the user has direct access to (creator or member), scoped to workspace
      const folderMemIds = (memFolderRes.data || []).map((m: any) => m.resource_id);
      if (folderMemIds.length > 0) {
        const r = await supabaseAdmin
          .from('folders')
          .select('id, space_id')
          .in('id', folderMemIds)
          .is('deleted_at', null);
        checkSearchScope('folderRows', r.error);
        for (const f of r.data || []) {
          if (workspaceSpaceIds.includes((f as any).space_id)) {
            accessibleFolderIds.add((f as any).id);
          }
        }
      }
      {
        const r = await supabaseAdmin
          .from('folders')
          .select('id, space_id')
          .eq('created_by', userId)
          .is('deleted_at', null);
        checkSearchScope('createdFolders', r.error);
        for (const f of r.data || []) {
          if (workspaceSpaceIds.includes((f as any).space_id)) {
            accessibleFolderIds.add((f as any).id);
          }
        }
      }

      // Lists in accessible folders
      let listsViaFolder: any[] = [];
      if (accessibleFolderIds.size > 0) {
        const r = await supabaseAdmin
          .from('lists')
          .select('id')
          .in('folder_id', Array.from(accessibleFolderIds))
          .is('deleted_at', null);
        checkSearchScope('listsViaFolder', r.error);
        listsViaFolder = r.data || [];
      }

      // Lists with direct membership — scope to workspace
      const listMemIds = (memListRes.data || []).map((m: any) => m.resource_id);
      let listsViaDirect: any[] = [];
      if (listMemIds.length > 0) {
        const r = await supabaseAdmin
          .from('lists')
          .select('id, space_id')
          .in('id', listMemIds)
          .is('deleted_at', null);
        checkSearchScope('listsViaDirect', r.error);
        listsViaDirect = (r.data || []).filter((l: any) =>
          workspaceSpaceIds.includes(l.space_id),
        );
      }

      // Lists the user created — scope to workspace
      const createdListsRes = await supabaseAdmin
        .from('lists')
        .select('id, space_id')
        .eq('created_by', userId)
        .is('deleted_at', null);
      checkSearchScope('createdLists', createdListsRes.error);
      const listsViaCreator = (createdListsRes.data || []).filter((l: any) =>
        workspaceSpaceIds.includes(l.space_id),
      );

      for (const list of [...listsViaSpace, ...listsViaFolder, ...listsViaDirect, ...listsViaCreator]) {
        spaceByList.set(list.id, list.space_id);
      }
    }
    const accessibleListIds = Array.from(spaceByList.keys());

    // 3. Container-name search (spaces / folders / lists) so the global palette
    // can jump to areas, folders and lists by name. Runs even when the user has
    // no accessible lists — a share-only partner can still find the folder that
    // was shared with them.
    const safeQ = q.replace(/[\\%_]/g, (m) => `\\${m}`);
    const workspaceSpaceNameById = new Map<string, string>((workspaceSpaces || []).map((s: any) => [s.id as string, s.name as string]));

    // Spaces mirror GET /pm/spaces listing rules: personal/workspace kinds are
    // hidden, and non-admins only see active spaces they're a member of or
    // created. Names are matched client-side of the query here (in JS) since
    // step 1 already fetched every space row in the workspace.
    const lowerQ = q.toLowerCase();
    const spaceMatches = (workspaceSpaces || [])
      .filter(
        (s: any) =>
          s.kind !== 'personal' &&
          s.kind !== 'workspace' &&
          (admin || (s.status === 'active' && accessibleSpaceIds.has(s.id))) &&
          String(s.name || '').toLowerCase().includes(lowerQ),
      )
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || a.id.localeCompare(b.id))
      .slice(pageOffset('spaces'), pageOffset('spaces') + containerLimit + 1)
      .map((s: any) => ({ id: s.id, name: s.name }));

    // Scope folders before paging so inaccessible rows never consume a slot.
    let folderMatches: { id: string; name: string; space_id: string; space_name: string | null }[] = [];
    const folderScopes = [
      accessibleSpaceIds.size ? `space_id.in.(${Array.from(accessibleSpaceIds).join(',')})` : '',
      accessibleFolderIds.size ? `id.in.(${Array.from(accessibleFolderIds).join(',')})` : '',
    ].filter(Boolean);
    if ((!section || section === 'folders') && (admin || folderScopes.length)) {
      const folderStart = pageOffset('folders');
      let query = supabaseAdmin.from('folders')
        .select('id, name, space_id')
        .in('space_id', workspaceSpaceIds)
        .is('deleted_at', null)
        .ilike('name', `%${safeQ}%`)
        .order('position')
        .order('id')
        .range(folderStart, folderStart + containerLimit);
      if (!admin) query = query.or(folderScopes.join(','));
      const { data, error } = await query;
      if (error) throw error;
      folderMatches = (data || []).map((f) => ({
        id: f.id, name: f.name, space_id: f.space_id,
        space_name: workspaceSpaceNameById.get(f.space_id) ?? null,
      }));
    }

    // Lists: name match among the lists the user can already access.
    let listMatches: {
      id: string;
      name: string;
      folder_id: string | null;
      folder_name: string | null;
      space_id: string;
      space_name: string | null;
    }[] = [];
    if ((!section || section === 'lists') && accessibleListIds.length > 0) {
      const listStart = pageOffset('lists');
      const { data: listRows, error: listSearchErr } = await supabaseAdmin
        .from('lists')
        .select('id, name, folder_id, space_id')
        .in('id', accessibleListIds)
        .is('deleted_at', null)
        .ilike('name', `%${safeQ}%`)
        .order('position')
        .order('id')
        .range(listStart, listStart + containerLimit);
      if (listSearchErr) throw listSearchErr;
      const rows = (listRows || []) as any[];
      const folderIdsNeeded = Array.from(
        new Set(rows.map((l) => l.folder_id).filter((id): id is string => !!id)),
      );
      const folderNameById: Record<string, string> = {};
      if (folderIdsNeeded.length > 0) {
        const { data: folderInfos } = await supabaseAdmin
          .from('folders')
          .select('id, name')
          .in('id', folderIdsNeeded);
        for (const f of (folderInfos || []) as any[]) {
          folderNameById[f.id] = f.name;
        }
      }
      listMatches = rows.map((l) => ({
        id: l.id,
        name: l.name,
        folder_id: l.folder_id ?? null,
        folder_name: l.folder_id ? folderNameById[l.folder_id] ?? null : null,
        space_id: l.space_id,
        space_name: workspaceSpaceNameById.get(l.space_id) ?? null,
      }));
    }

    const containers = {
      spaces: spaceMatches.slice(0, containerLimit),
      folders: folderMatches.slice(0, containerLimit),
      lists: listMatches.slice(0, containerLimit),
    };
    const containerMore = {
      spaces: spaceMatches.length > containerLimit,
      folders: folderMatches.length > containerLimit,
      lists: listMatches.length > containerLimit,
    };
    if (!accessibleListIds.length || section === 'spaces' || section === 'folders' || section === 'lists') {
      res.json({ success: true, data: { tasks: [], descriptions: [], ...containers, more: containerMore } });
      return;
    }

    // 4. Search each task field independently so title matches cannot crowd out
    // description matches. Both queries use the same accessible-list scope.
    // NOTE: prod tasks table has no updated_at column (see fix 775ca948), so
    // select + order by created_at only. Selecting a missing column makes
    // PostgREST return 500, which empties tasks/descriptions in the global
    // palette and leaves only the Messages section visible.
    const taskFields = 'id, title, description, status, priority, due_date, work_date, work_end_date:metadata->>work_end_date, start_date, assignee_ids, display_number, list_id, parent_task_id, created_at';
    const searchField = (field: 'title' | 'description', columns: string, max: number, start = 0) => {
      let query = supabaseAdmin
        .from('tasks')
        .select(columns)
        .in('list_id', accessibleListIds)
        .is('recurrence', null)
        .ilike(field, `%${safeQ}%`)
        // Newest first. created_at is guaranteed to exist; updated_at is not
        // present in prod, so it must not be used here.
        .order('created_at', { ascending: false })
        .order('id')
        .range(start, start + max - 1);
      // Preserve title-search behavior for existing callers. Description search
      // also finds subtasks, and selection opens their owning task details.
      if (field === 'title' && req.query.include_subtasks !== 'true') {
        query = query.is('parent_task_id', null);
      }
      return query;
    };

    // Title matches with separate open/completed caps, so a run of recent
    // completed tasks can't push older open ones out. Whether a status counts
    // as completed depends on the task's space, so scan slim rows, split them
    // here, then load the full rows for just the ones being returned.
    const searchTitlesSplit = async (maxCompleted: number) => {
      const empty = { data: [] as any[], error: null as any, more: { open: false, completed: false } };
      const openStart = pageOffset('open');
      const completedStart = pageOffset('completed');
      const openEnd = openStart + (section === 'completed' ? 0 : limit);
      const completedEnd = completedStart + (section === 'open' ? 0 : maxCompleted);
      const open: string[] = [];
      const completed: string[] = [];
      let openCount = 0;
      let completedCount = 0;
      const { data: doneRows, error: doneErr } = await supabaseAdmin
        .from('space_statuses').select('space_id, name').in('space_id', workspaceSpaceIds).in('category', ['done', 'closed']);
      if (doneErr) return { ...empty, error: doneErr };
      const doneKeys = new Set((doneRows || []).map((status) => `${status.space_id}::${status.name}`));

      for (let start = 0; ; start += TASK_SCAN_BATCH_SIZE) {
        const scan = await searchField('title', 'id, status, list_id', TASK_SCAN_BATCH_SIZE, start);
        if (scan.error) return { ...empty, error: scan.error };
        const rows = (scan.data || []) as unknown as { id: string; status: string | null; list_id: string }[];
        for (const task of rows) {
          const done = ['done', 'closed', 'cancelled'].includes(String(task.status || '').toLowerCase().trim())
            || doneKeys.has(`${spaceByList.get(task.list_id)}::${task.status}`);
          if (done) {
            if (completedCount >= completedStart && completedCount < completedEnd) completed.push(task.id);
            completedCount++;
          } else {
            if (openCount >= openStart && openCount < openEnd) open.push(task.id);
            openCount++;
          }
        }
        const openPageComplete = !openEnd || openCount > openEnd;
        const completedPageComplete = !completedEnd || completedCount > completedEnd;
        if (rows.length < TASK_SCAN_BATCH_SIZE || (openPageComplete && completedPageComplete)) break;
      }
      const ids = [...open, ...completed];
      if (!ids.length) return empty;
      const full = await supabaseAdmin.from('tasks').select(taskFields).in('id', ids);
      if (full.error) return { ...empty, error: full.error };
      const byId = new Map<string, any>((full.data || []).map((t: any) => [t.id, t]));
      return {
        data: ids.map((id) => byId.get(id)).filter(Boolean),
        error: null as any,
        more: {
          open: openEnd > 0 && openCount > openEnd,
          completed: completedEnd > 0 && completedCount > completedEnd,
        },
      };
    };
    // One combined cap; fetches one extra row to learn whether more exist.
    const searchCapped = async (field: 'title' | 'description', max: number) => {
      const r = await searchField(field, taskFields, max + 1, pageOffset('descriptions'));
      const rows = (r.data || []) as any[];
      return { data: rows.slice(0, max), error: r.error as any, hasMore: rows.length > max };
    };
    const searchTitles = async () => {
      if (completedLimit !== null) return searchTitlesSplit(completedLimit);
      const r = await searchCapped('title', limit);
      return { data: r.data, error: r.error, more: { open: r.hasMore, completed: r.hasMore } };
    };
    const [titleResult, descriptionResult] = await Promise.all([
      section === 'descriptions'
        ? Promise.resolve({ data: [], error: null, more: { open: false, completed: false } })
        : searchTitles(),
      includeDescriptions && (!section || section === 'descriptions')
        ? searchCapped('description', descriptionLimit)
        : Promise.resolve({ data: [] as any[], error: null as any, hasMore: false }),
    ]);
    const error = titleResult.error || descriptionResult.error;
    if (error) {
      console.error('[pm/search] tasks query error:', error);
      res.status(500).json({ success: false, error: error.message });
      return;
    }
    const matches = titleResult.data || [];
    const descriptionMatches = descriptionResult.data || [];

    // 5. Enrich with list/folder/space names for breadcrumbs
    const matchedListIds = Array.from(new Set([...matches, ...descriptionMatches].map((t: any) => t.list_id)));
    let listInfoById: Record<
      string,
      { id: string; name: string; folder_id: string | null; space_id: string }
    > = {};
    if (matchedListIds.length > 0) {
      const { data: listInfos } = await supabaseAdmin
        .from('lists')
        .select('id, name, folder_id, space_id')
        .in('id', matchedListIds);
      for (const l of (listInfos || []) as any[]) {
        listInfoById[l.id] = l;
      }
    }

    const folderIdsNeeded = Array.from(
      new Set(
        Object.values(listInfoById)
          .map((l) => l.folder_id)
          .filter((id): id is string => !!id),
      ),
    );
    let folderNameById: Record<string, string> = {};
    if (folderIdsNeeded.length > 0) {
      const { data: folderInfos } = await supabaseAdmin
        .from('folders')
        .select('id, name')
        .in('id', folderIdsNeeded);
      for (const f of (folderInfos || []) as any[]) {
        folderNameById[f.id] = f.name;
      }
    }

    const spaceIdsNeeded = Array.from(
      new Set(Object.values(listInfoById).map((l) => l.space_id)),
    );
    let spaceNameById: Record<string, string> = {};
    const spaceColorById: Record<string, string | null> = {};
    if (spaceIdsNeeded.length > 0) {
      const { data: spaceInfos } = await supabaseAdmin
        .from('spaces')
        .select('id, name, color')
        .in('id', spaceIdsNeeded);
      for (const s of (spaceInfos || []) as any[]) {
        spaceNameById[s.id] = s.name;
        spaceColorById[s.id] = s.color ?? null;
      }
    }

    // Parent titles, so a subtask can be told apart from a top-level task. Only
    // for parents in lists the user can access.
    const parentIds = Array.from(new Set(
      [...matches, ...descriptionMatches].map((t: any) => t.parent_task_id).filter(Boolean),
    ));
    const parentTitleById = new Map<string, string>();
    if (parentIds.length > 0) {
      const { data: parents, error: parentsErr } = await supabaseAdmin
        .from('tasks')
        .select('id, title, list_id')
        .in('id', parentIds);
      if (parentsErr) console.error('[pm/search] parents:', parentsErr);
      const accessible = new Set(accessibleListIds);
      for (const p of (parents || []) as any[]) {
        if (accessible.has(p.list_id)) parentTitleById.set(p.id, p.title);
      }
    }

    // Resolve each task's status category by joining space_statuses (keyed by
    // space_id + status name), mirroring the lib/taskGrouping.ts isTaskCompleted
    // category check. Custom task types complete under a space-specific status
    // name (e.g. "Delivered", "RESOLVED") whose category is 'done'/'closed' even
    // though the name isn't literally that — the raw status string alone can't
    // tell those apart from open work.
    let statusCategoryByKey: Record<string, string> = {};
    if (spaceIdsNeeded.length > 0) {
      const { data: spaceStatuses } = await supabaseAdmin
        .from('space_statuses')
        .select('space_id, name, category')
        .in('space_id', spaceIdsNeeded);
      for (const s of (spaceStatuses || []) as any[]) {
        statusCategoryByKey[`${s.space_id}::${s.name}`] = s.category;
      }
    }

    const enrich = (t: any) => {
      const list = listInfoById[t.list_id];
      const spaceId = list?.space_id || null;
      const category =
        spaceId && t.status != null
          ? statusCategoryByKey[`${spaceId}::${t.status}`] ?? null
          : null;
      return {
        id: t.id,
        title: t.title,
        description: t.description ?? null,
        status: t.status,
        category,
        priority: t.priority,
        due_date: t.due_date,
        work_date: t.work_date ?? null,
        work_end_date: t.work_end_date ?? null,
        start_date: t.start_date ?? null,
        assignee_ids: t.assignee_ids || [],
        parent_task_id: t.parent_task_id ?? null,
        parent_title: parentTitleById.get(t.parent_task_id) ?? null,
        display_number: t.display_number ?? null,
        list_id: t.list_id,
        created_at: t.created_at ?? null,
        updated_at: t.updated_at ?? null,
        list_name: list?.name || null,
        folder_id: list?.folder_id || null,
        folder_name: list?.folder_id ? folderNameById[list.folder_id] || null : null,
        space_id: spaceId,
        space_name: spaceId ? spaceNameById[spaceId] || null : null,
        space_color: spaceId ? spaceColorById[spaceId] ?? null : null,
      };
    };

    res.json({
      success: true,
      data: {
        tasks: matches.map(enrich),
        descriptions: descriptionMatches.map(enrich),
        ...containers,
        more: { ...containerMore, ...titleResult.more, descriptions: descriptionResult.hasMore },
      },
    });
  } catch (err) {
    console.error('GET /pm/search error:', err);
    res.status(500).json({ success: false, error: 'Could not search tasks in this workspace' });
  }
});

export default router;
