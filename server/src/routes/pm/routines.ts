import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { nextTaskRecurrenceDate, type TaskRecurrence } from '@squadhub/shared';
import { PARTNER_USER_TYPES } from '@squadhub/shared';
import { supabaseAdmin } from '../../supabase';
import { requireAuth } from '../../middleware/auth';
import { requireUserType } from '../../middleware/userType';
import { checkResourceAccess, meetsAccessLevel } from '../../middleware/permissions';
import { spawnRoutineInstance, syncTomorrowCopy } from '../../services/routineSpawner';
import { todayIST } from '../../utils/ist';
import { FINISHED_BLOCK_STATUSES, blockTimes, nextBlockDate, nextDayStr, rollUpBlockRuns, type BlockRunRow } from '../../utils/workBlockSummary';
import { hydrateAssignees, hydrateLists } from './tasks';

const router = Router();
router.use(requireAuth);
router.use(requireUserType('internal', ...PARTNER_USER_TYPES, 'client', 'client_staff'));

const TODAY_COPY_COLS = 'id, title, status, list_id, time_tracked, recurring_parent_id';

// Keep only tasks whose parent list the caller can see (same approach as
// GET /pm/tasks/emergency).
async function filterByListAccess(userId: string, rows: any[]): Promise<any[]> {
  const listIds = Array.from(new Set(rows.map((t) => t.list_id).filter(Boolean)));
  const allowed = new Set<string>();
  await Promise.all(listIds.map(async (listId) => {
    if (await checkResourceAccess(userId, 'list', listId as string)) allowed.add(listId as string);
  }));
  return rows.filter((t) => allowed.has(t.list_id));
}

// GET /pm/routines — every routine template on lists the caller can see,
// hydrated for the Routines management view: assignees, list/folder/space,
// instance stats and the next date the rule fires.
router.get('/routines', async (req: Request, res: Response) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('tasks')
      .select('*, task_types(key)')
      .not('recurrence', 'is', null)
      .order('created_at', { ascending: false });

    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    const visible = await filterByListAccess(req.userId!, data || []);

    // Instance stats per template (count + most recent occurrence date).
    const today = todayIST();
    const templateIds = visible.map((t: any) => t.id);
    const copies = new Map<string, any>();
    const statsByTemplate = new Map<string, { count: number; last: string | null }>();
    if (templateIds.length > 0) {
      const [{ data: instances }, copyRes] = await Promise.all([
        supabaseAdmin
          .from('tasks')
          .select('recurring_parent_id, recurrence_instance_date')
          .in('recurring_parent_id', templateIds),
        supabaseAdmin
          .from('tasks')
          .select(TODAY_COPY_COLS)
          .in('recurring_parent_id', templateIds)
          .eq('recurrence_instance_date', today),
      ]);
      if (copyRes.error) throw copyRes.error;
      for (const c of (copyRes.data || []) as any[]) copies.set(c.recurring_parent_id, c);
      for (const inst of (instances || []) as any[]) {
        // Made ahead for the Tomorrow card: that day hasn't run yet.
        if (inst.recurrence_instance_date > today) continue;
        const cur = statsByTemplate.get(inst.recurring_parent_id) || { count: 0, last: null };
        cur.count++;
        if (inst.recurrence_instance_date && (!cur.last || inst.recurrence_instance_date > cur.last)) {
          cur.last = inst.recurrence_instance_date;
        }
        statsByTemplate.set(inst.recurring_parent_id, cur);
      }
    }

    const hydrated = await hydrateLists(await hydrateAssignees(visible));
    const result = hydrated.map(({ task_types, ...t }: any) => {
      const stats = statsByTemplate.get(t.id) || { count: 0, last: null };
      // "Next run": first firing date not already materialised.
      const from = stats.last && stats.last >= today
        ? nextDayStr(stats.last)
        : today;
      return {
        ...t,
        // Lets the Routines page list work blocks in their own section.
        task_type_key: task_types?.key ?? null,
        instance_count: stats.count,
        last_instance_date: stats.last,
        today_copy: copies.get(t.id) || null,
        next_occurrence: t.recurrence_paused
          ? null
          : nextTaskRecurrenceDate(t.recurrence as TaskRecurrence, from),
      };
    });

    res.json({ success: true, data: result });
  } catch (err) {
    console.error('Get routines error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// All of the caller's finished sessions, paged past PostgREST's row cap. The
// parent id lets sessions on a repeating block's daily copies count towards it.
async function loadBlockRuns(userId: string): Promise<BlockRunRow[]> {
  const PAGE = 1000;
  const rows: BlockRunRow[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabaseAdmin
      .from('work_block_runs')
      // `!task_id` picks the join: runs also reach tasks through completions.
      .select('task_id, started_at, duration_seconds, tasks!task_id!inner(recurring_parent_id)')
      .eq('user_id', userId)
      .not('ended_at', 'is', null)
      .order('id')
      .range(offset, offset + PAGE - 1);
    if (error) throw error;
    for (const r of (data || []) as any[]) {
      rows.push({
        block_id: r.tasks?.recurring_parent_id || r.task_id,
        started_at: r.started_at,
        duration_seconds: r.duration_seconds || 0,
      });
    }
    if ((data || []).length < PAGE) return rows;
  }
}

// GET /pm/work-blocks — work blocks on lists the caller can see. A repeating
// block appears once (its daily copies are rolled up into it); finished one-off
// blocks are left out. Session totals are the caller's own.
router.get('/work-blocks', async (req: Request, res: Response) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('tasks')
      .select('*, task_types!inner(key)')
      .eq('task_types.key', 'work_block')
      .is('recurring_parent_id', null)
      .order('created_at', { ascending: false });
    if (error) throw error;

    const candidates = await filterByListAccess(req.userId!, data || []);
    const ids = candidates.map((t) => t.id);
    if (ids.length === 0) {
      res.json({ success: true, data: [] });
      return;
    }

    const today = todayIST();
    const [configRes, copyRes, runs] = await Promise.all([
      supabaseAdmin.from('work_blocks').select('*').in('task_id', ids),
      supabaseAdmin
        .from('tasks')
        .select(TODAY_COPY_COLS)
        .in('recurring_parent_id', ids)
        .eq('recurrence_instance_date', today),
      loadBlockRuns(req.userId!),
    ]);
    if (configRes.error) throw configRes.error;
    if (copyRes.error) throw copyRes.error;

    const configs = new Map<string, any>((configRes.data || []).map((c: any) => [c.task_id, c]));
    const copies = new Map<string, any>((copyRes.data || []).map((c: any) => [c.recurring_parent_id, c]));
    const totals = rollUpBlockRuns(runs, today);

    const visible = candidates.filter((t) => {
      if (t.recurrence) return true;
      // A block repeating on its own schedule stays on the calendar whatever
      // its status, so it has to stay manageable here too.
      const kind = configs.get(t.id)?.recurrence?.kind;
      if (kind && kind !== 'none') return true;
      return !FINISHED_BLOCK_STATUSES.has(String(t.status || '').toLowerCase());
    });

    const hydrated = await hydrateLists(await hydrateAssignees(visible));
    res.json({
      success: true,
      data: hydrated.map(({ task_types: _types, ...t }: any) => {
        const config = configs.get(t.id) || null;
        const today_copy = copies.get(t.id) || null;
        return {
          ...t,
          ...blockTimes(t, config),
          block_recurrence: config?.recurrence ?? null,
          today_copy,
          next_occurrence: nextBlockDate(t, config, today, !!today_copy),
          sessions: totals.get(t.id)?.sessions ?? 0,
          total_seconds: totals.get(t.id)?.total_seconds ?? 0,
          today_seconds: totals.get(t.id)?.today_seconds ?? 0,
          last_session_at: totals.get(t.id)?.last_session_at ?? null,
        };
      }),
    });
  } catch (err) {
    console.error('Get work blocks error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

async function requireTemplateMemberAccess(req: Request, res: Response, taskId: string): Promise<any | null> {
  const { data: template } = await supabaseAdmin
    .from('tasks')
    .select('*')
    .eq('id', taskId)
    .maybeSingle();
  if (!template || !(template as any).recurrence) {
    res.status(404).json({ success: false, error: 'Routine not found' });
    return null;
  }
  const userLevel = await checkResourceAccess(req.userId!, 'list', (template as any).list_id);
  if (!userLevel || !meetsAccessLevel(userLevel, 'member')) {
    res.status(403).json({ success: false, error: 'Member access required' });
    return null;
  }
  return template;
}

// PATCH /pm/routines/:id — pause/resume spawning for a routine template.
const patchSchema = z.object({ paused: z.boolean() });

router.patch('/routines/:id', async (req: Request, res: Response) => {
  try {
    const { paused } = patchSchema.parse(req.body);
    const template = await requireTemplateMemberAccess(req, res, req.params.id as string);
    if (!template) return;

    const { data, error } = await supabaseAdmin
      .from('tasks')
      .update({ recurrence_paused: paused, last_modified_by: req.userId! })
      .eq('id', template.id)
      .select()
      .single();

    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }
    await syncTomorrowCopy(data);
    res.json({ success: true, data });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ success: false, error: err.errors[0].message });
      return;
    }
    console.error('Patch routine error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// POST /pm/routines/:id/run — manually materialise today's instance,
// whether or not the rule fires today. Idempotent per (template, date).
router.post('/routines/:id/run', async (req: Request, res: Response) => {
  try {
    const template = await requireTemplateMemberAccess(req, res, req.params.id as string);
    if (!template) return;

    const date = todayIST();
    const outcome = await spawnRoutineInstance(template, date);
    if (outcome === 'error') {
      res.status(500).json({ success: false, error: 'Failed to spawn instance' });
      return;
    }
    res.json({ success: true, data: { date, outcome } });
  } catch (err) {
    console.error('Run routine error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

export default router;
