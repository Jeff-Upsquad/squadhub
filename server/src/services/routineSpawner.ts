import { supabaseAdmin } from '../supabase';
import { taskRecurrenceOccursOn, type TaskRecurrence } from '@squadhub/shared';
import { todayIST, formatTimeIST } from '../utils/ist';
import { nextDayStr } from '../utils/workBlockSummary';

// Spawns concrete task copies from routine templates (tasks with a non-null
// `recurrence` rule). Idempotency is guaranteed by the partial unique index
// uq_tasks_routine_instance on (recurring_parent_id, recurrence_instance_date),
// so the midnight cron, the boot catch-up sweep, and manual "Run now" can all
// fire for the same date without creating duplicates.

export type SpawnOutcome = 'created' | 'exists' | 'error';

// Mirrors the default-status logic in POST /pm/tasks: catalog-driven 'task'
// type starts at 'open'; every other type still uses legacy 'todo'.
async function defaultStatusForType(taskTypeId: string | null): Promise<string> {
  if (taskTypeId) {
    const { data: t } = await supabaseAdmin
      .from('task_types')
      .select('key')
      .eq('id', taskTypeId)
      .maybeSingle();
    if ((t as any)?.key === 'task') return 'open';
  }
  return 'todo';
}

// Instance date at the template's time-of-day (IST wall clock) shifted onto
// the occurrence date. Preserves the hour/minute the user picked on the
// template so a 9:00am routine spawns a 9:00am instance — not a 6pm phantom.
function instanceDateAtTemplateTime(templateIso: string, dateStr: string): string {
  const hhmm = formatTimeIST(new Date(templateIso));
  return new Date(`${dateStr}T${hhmm}:00+05:30`).toISOString();
}

// Instance due date: the occurrence date at the template's due time-of-day
// (IST). Templates without any dates get end-of-business 6 PM IST so the copy
// still surfaces in Today; templates that already carry a work/start time but
// no due date leave due null so the Day Planner doesn't invent a 6pm block.
function instanceDueDate(template: any, dateStr: string): string | null {
  if (template.due_date) {
    return instanceDateAtTemplateTime(template.due_date, dateStr);
  }
  if (!template.work_date && !template.start_date) {
    return new Date(`${dateStr}T18:00:00+05:30`).toISOString();
  }
  return null;
}

// Per-client sequential display number — same behaviour as POST /pm/tasks.
async function resolveDisplayNumber(listId: string): Promise<number | null> {
  const { data: parentList } = await supabaseAdmin
    .from('lists')
    .select('folder_id')
    .eq('id', listId)
    .single();
  if (!parentList?.folder_id) return null;
  const { data: parentFolder } = await supabaseAdmin
    .from('folders')
    .select('client_id')
    .eq('id', parentList.folder_id)
    .single();
  if (!parentFolder?.client_id) return null;
  const { data: n, error } = await supabaseAdmin.rpc(
    'increment_client_task_counter',
    { p_client_id: parentFolder.client_id },
  );
  if (error) {
    console.warn('[routineSpawner] increment_client_task_counter failed:', error);
    return null;
  }
  return typeof n === 'number' ? n : null;
}

// Copy the template's checklists onto a freshly spawned instance, with all
// items reset to unchecked. Item-level due dates are intentionally dropped
// (they'd be stale on every cycle); per-item assignees are kept.
async function copyChecklists(templateId: string, instanceId: string, createdBy: string): Promise<void> {
  const { data: checklists } = await supabaseAdmin
    .from('task_checklists')
    .select('id, title, position')
    .eq('task_id', templateId)
    .order('position');
  if (!checklists || checklists.length === 0) return;

  const { data: items } = await supabaseAdmin
    .from('task_checklist_items')
    .select('checklist_id, content, position, assigned_to')
    .in('checklist_id', checklists.map((c: any) => c.id))
    .order('position');

  for (const cl of checklists as any[]) {
    const { data: newCl, error: clErr } = await supabaseAdmin
      .from('task_checklists')
      .insert({ task_id: instanceId, title: cl.title, position: cl.position, created_by: createdBy })
      .select('id')
      .single();
    if (clErr || !newCl) {
      console.warn('[routineSpawner] checklist copy failed:', clErr?.message);
      continue;
    }
    const clItems = (items || []).filter((i: any) => i.checklist_id === cl.id);
    if (clItems.length > 0) {
      const { error: itemsErr } = await supabaseAdmin.from('task_checklist_items').insert(
        clItems.map((i: any) => ({
          checklist_id: (newCl as any).id,
          content: i.content,
          position: i.position,
          assigned_to: i.assigned_to,
          is_done: false,
        })),
      );
      if (itemsErr) console.warn('[routineSpawner] checklist items copy failed:', itemsErr.message);
    }
  }
}

// Create the concrete task copy for one (template, date) pair.
export async function spawnRoutineInstance(template: any, dateStr: string): Promise<SpawnOutcome> {
  // Cheap pre-check; the unique index still catches races.
  const { data: existing } = await supabaseAdmin
    .from('tasks')
    .select('id')
    .eq('recurring_parent_id', template.id)
    .eq('recurrence_instance_date', dateStr)
    .maybeSingle();
  if (existing) return 'exists';

  const status = await defaultStatusForType(template.task_type_id ?? null);
  const displayNumber = await resolveDisplayNumber(template.list_id);

  const insertData: Record<string, any> = {
    list_id: template.list_id,
    title: template.title,
    description: template.description ?? null,
    status,
    priority: template.priority || 'none',
    due_date: instanceDueDate(template, dateStr),
    // Carry the template's work/start clock times onto the occurrence date so
    // the instance renders at the same time-of-day (fixes 6pm duplicates where
    // a 9am routine spawned a due-only 18:00 copy).
    work_date: template.work_date ? instanceDateAtTemplateTime(template.work_date, dateStr) : null,
    start_date: template.start_date ? instanceDateAtTemplateTime(template.start_date, dateStr) : null,
    task_type_id: template.task_type_id ?? null,
    assignee_ids: template.assignee_ids || [],
    time_estimate: template.time_estimate ?? null,
    metadata: template.metadata || {},
    created_by: template.created_by,
    created_via: 'system',
    recurring_parent_id: template.id,
    recurrence_instance_date: dateStr,
  };
  if (displayNumber != null) insertData.display_number = displayNumber;

  const { data: instance, error } = await supabaseAdmin
    .from('tasks')
    .insert(insertData)
    .select('id')
    .single();

  if (error) {
    // 23505 = unique_violation: another worker spawned this occurrence first.
    if ((error as any).code === '23505') return 'exists';
    console.error(`[routineSpawner] spawn failed for template ${template.id} on ${dateStr}:`, error.message);
    return 'error';
  }

  await copyChecklists(template.id, (instance as any).id, template.created_by);
  return 'created';
}

// Template fields a copy is built from. When one changes, a copy made ahead of
// time is out of date.
const COPIED_FIELDS = [
  'list_id', 'title', 'description', 'priority', 'due_date', 'work_date', 'start_date',
  'task_type_id', 'assignee_ids', 'time_estimate', 'metadata', 'recurrence',
] as const;

export function copiedFieldsChanged(before: any, after: any): boolean {
  return COPIED_FIELDS.some((f) => JSON.stringify(before?.[f] ?? null) !== JSON.stringify(after?.[f] ?? null));
}

// A routine shown in the Tomorrow card has tomorrow's copy created a day early.
export function wantsTomorrowCopy(template: any, tomorrow: string): boolean {
  const rule = template.recurrence as TaskRecurrence | null;
  return !!rule?.show_in?.includes('tomorrow')
    && !template.recurrence_paused
    && taskRecurrenceOccursOn(rule, tomorrow);
}

// Delete tomorrow's early copy, unless someone has already used it.
export async function removeTomorrowCopy(templateId: string): Promise<void> {
  const { data: copy, error } = await supabaseAdmin
    .from('tasks')
    .select('id, last_modified_by, time_tracked, focused_at, snoozed_until')
    .eq('recurring_parent_id', templateId)
    .eq('recurrence_instance_date', nextDayStr(todayIST()))
    .maybeSingle();
  if (error) throw error;
  if (!copy) return;
  const c = copy as any;
  if (c.last_modified_by || c.time_tracked || c.focused_at || c.snoozed_until) return;

  const used = await Promise.all([
    supabaseAdmin.from('task_comments').select('id').eq('task_id', c.id).limit(1),
    supabaseAdmin.from('task_attachments').select('id').eq('task_id', c.id).limit(1),
    supabaseAdmin.from('task_day_plans').select('id').eq('task_id', c.id).limit(1),
    supabaseAdmin.from('tasks').select('id').eq('parent_task_id', c.id).limit(1),
    supabaseAdmin.from('task_checklist_items').select('id, task_checklists!inner(task_id)')
      .eq('task_checklists.task_id', c.id).eq('is_done', true).limit(1),
  ]);
  for (const r of used) {
    if (r.error) throw r.error;
    if (r.data?.length) return;
  }

  const { error: delErr } = await supabaseAdmin.from('tasks').delete().eq('id', c.id);
  if (delErr) throw delErr;
  await supabaseAdmin.from('notifications').delete().eq('reference_type', 'task').eq('reference_id', c.id);
}

// Bring tomorrow's early copy in line with a routine that was just created,
// edited, paused or resumed. Never fails the caller: the nightly sweep still
// creates each day's copy.
export async function syncTomorrowCopy(template: any): Promise<void> {
  try {
    const tomorrow = nextDayStr(todayIST());
    await removeTomorrowCopy(template.id);
    if (wantsTomorrowCopy(template, tomorrow)) await spawnRoutineInstance(template, tomorrow);
  } catch (err) {
    console.error(`[routineSpawner] tomorrow copy sync failed for template ${template.id}:`, err);
  }
}

// Sweep all active templates and spawn every instance whose rule fires on
// `dateStr` (defaults to today in IST). Called by the midnight cron, the
// boot catch-up, and nothing else.
export async function spawnDueRoutineInstances(dateStr?: string): Promise<{ checked: number; spawned: number }> {
  const date = dateStr || todayIST();
  const { data: templates, error } = await supabaseAdmin
    .from('tasks')
    .select('*')
    .not('recurrence', 'is', null)
    .eq('recurrence_paused', false);

  if (error) {
    console.error('[routineSpawner] template scan failed:', error.message);
    return { checked: 0, spawned: 0 };
  }

  let spawned = 0;
  const due = (templates || []).filter((t: any) =>
    taskRecurrenceOccursOn(t.recurrence as TaskRecurrence, date),
  );
  for (const template of due) {
    const outcome = await spawnRoutineInstance(template, date);
    if (outcome === 'created') spawned++;
  }
  const tomorrow = nextDayStr(date);
  for (const template of (templates || []) as any[]) {
    if (!wantsTomorrowCopy(template, tomorrow)) continue;
    if (await spawnRoutineInstance(template, tomorrow) === 'created') spawned++;
  }
  if (due.length > 0 || spawned > 0) {
    console.log(`[routineSpawner] ${date}: ${due.length} routine(s) due, ${spawned} instance(s) spawned`);
  }
  return { checked: due.length, spawned };
}
