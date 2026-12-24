import { useState, type ReactNode } from 'react';
import { describeTaskRecurrence, type Task } from '@squadhub/shared';
import { useRoutines, useSetRoutinePaused, useRunRoutineNow, useDeleteRoutine, type Routine } from '../../hooks/useRoutines';
import {
  useActiveWorkBlockRun, useStopWorkBlockRun, useWorkBlocks, type WorkBlockSummary,
} from '../../hooks/useWorkBlocks';
import { useStartToday } from '../../hooks/useStartToday';
import { usePMStore } from '../../stores/pmStore';
import { formatTracked } from '../../lib/formatDuration';
import { isTaskCompleted } from '../../lib/taskGrouping';
import { describeRecurrence, formatMinute } from '../../utils/workBlockRecurrence';
import { showToast } from '../../components/Toast';
import GlobalCreateTaskModal from './pm/GlobalCreateTaskModal';

// Routines management view, in two sections:
//   - Work blocks: tasks of type `work_block`, whether they repeat or not.
//   - Routines: every other recurring-task template the user can see.
// Templates never appear in normal task lists — this page is where they live.

const ROUTINE_COLS = 'minmax(220px, 2fr) minmax(150px, 1.2fr) minmax(120px, 1fr) 80px 110px 170px';
const BLOCK_COLS = 'minmax(210px, 2fr) minmax(160px, 1.2fr) minmax(90px, 0.7fr) 95px 95px 190px';
const ROW_CLASS = 'group grid cursor-pointer items-center gap-3 border-b px-4 py-[10px] transition last:border-b-0 hover:bg-[color:var(--sh-hair-3)]';
const ACTION_CLASS = 'rounded-[7px] border px-2 py-1 text-[11.5px] text-[color:var(--sh-ink-2)] hover:bg-[color:var(--sh-hair-3)] hover:text-[color:var(--sh-ink)] disabled:opacity-50';
const HOVER_ACTIONS = 'flex items-center gap-1 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100';

function hashHue(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) h = (h * 31 + input.charCodeAt(i)) | 0;
  return Math.abs(h) % 360;
}

function initialOf(name: string | undefined | null): string {
  if (!name) return '?';
  return name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() || '').join('') || '?';
}

// "Today" / "Tomorrow" / "Mon, Jun 16" for a YYYY-MM-DD next-run date.
function formatRunDate(dateStr: string | null): string {
  if (!dateStr) return '—';
  const [y, m, d] = dateStr.split('-').map((n) => parseInt(n, 10));
  const date = new Date(y, m - 1, d);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = Math.round((date.getTime() - today.getTime()) / 86400000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';
  if (diffDays === -1) return 'Yesterday';
  return date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

const REPEAT_ICON = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="m17 2 4 4-4 4" />
    <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
    <path d="m7 22-4-4 4-4" />
    <path d="M21 13v1a4 4 0 0 1-4 4H3" />
  </svg>
);

const BLOCK_ICON = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </svg>
);

function TitleCell({ task, icon, paused }: { task: Task; icon: ReactNode; paused: boolean }) {
  const location = [task.space?.name, task.folder?.name, task.list?.name].filter(Boolean).join(' / ');
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-[#a855f7]">{icon}</span>
        <span className="truncate text-[13.5px] font-medium text-[color:var(--sh-ink)]">{task.title}</span>
        {paused && (
          <span className="shrink-0 rounded-full border px-1.5 py-[1px] text-[10px] font-semibold uppercase tracking-wide text-[color:var(--sh-ink-3)]" style={{ borderColor: 'var(--sh-hair)' }}>
            Paused
          </span>
        )}
      </div>
      {location && (
        <div className="mt-[2px] truncate pl-[22px] text-[11.5px] text-[color:var(--sh-ink-4)]">{location}</div>
      )}
    </div>
  );
}

function AssigneesCell({ task }: { task: Task }) {
  const people = task.assignees || [];
  return (
    <div className="flex items-center">
      {people.length === 0 && <span className="text-[12px] text-[color:var(--sh-ink-4)]">Unassigned</span>}
      {people.slice(0, 3).map((u) => (
        <span
          key={u.id}
          title={u.display_name || u.email}
          className="-ml-1 grid h-6 w-6 place-items-center rounded-full text-[10px] font-semibold text-white first:ml-0"
          style={{ background: `oklch(0.6 0.12 ${hashHue(u.id)})`, border: '2px solid var(--surface)' }}
        >
          {initialOf(u.display_name || u.email)}
        </span>
      ))}
      {people.length > 3 && <span className="ml-1 text-[11px] text-[color:var(--sh-ink-3)]">+{people.length - 3}</span>}
    </div>
  );
}

function PauseButton({ id, paused }: { id: string; paused: boolean }) {
  const setPaused = useSetRoutinePaused();
  return (
    <button
      type="button"
      disabled={setPaused.isPending}
      onClick={() => setPaused.mutate({ id, paused: !paused })}
      className={ACTION_CLASS}
      style={{ borderColor: 'var(--sh-hair)' }}
      title={paused ? 'Resume daily copies' : 'Pause daily copies'}
    >
      {paused ? 'Resume' : 'Pause'}
    </button>
  );
}

function DeleteButton({ id, title, doneMessage }: { id: string; title: string; doneMessage: string }) {
  const deleteRoutine = useDeleteRoutine();
  const [confirming, setConfirming] = useState(false);
  return (
    <button
      type="button"
      disabled={deleteRoutine.isPending}
      onClick={() => {
        if (!confirming) {
          setConfirming(true);
          window.setTimeout(() => setConfirming(false), 2500);
          return;
        }
        deleteRoutine.mutate(id, { onSuccess: () => showToast(doneMessage) });
      }}
      className={`rounded-[7px] border px-2 py-1 text-[11.5px] transition ${
        confirming
          ? 'border-red-400 bg-red-500/10 text-red-500'
          : 'text-[color:var(--sh-ink-3)] hover:bg-[color:var(--sh-hair-3)] hover:text-red-500'
      }`}
      style={confirming ? undefined : { borderColor: 'var(--sh-hair)' }}
      title={title}
    >
      {confirming ? 'Sure?' : 'Delete'}
    </button>
  );
}

function RoutineRow({ routine }: { routine: Routine }) {
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const runNow = useRunRoutineNow();
  const paused = !!routine.recurrence_paused;

  return (
    <div
      className={ROW_CLASS}
      style={{ borderColor: 'var(--sh-hair-2)', gridTemplateColumns: ROUTINE_COLS, opacity: paused ? 0.55 : 1 }}
      onClick={() => setActiveTask(routine.id)}
      title="Open routine"
    >
      <TitleCell task={routine} icon={REPEAT_ICON} paused={paused} />
      <div className="truncate text-[12.5px] text-[color:var(--sh-ink-2)]">
        {describeTaskRecurrence(routine.recurrence)}
        {routine.recurrence?.ends_on && (
          <span className="text-[color:var(--sh-ink-4)]"> · until {routine.recurrence.ends_on}</span>
        )}
      </div>
      <AssigneesCell task={routine} />
      <div className="text-[12.5px] tabular-nums text-[color:var(--sh-ink-2)]">{routine.instance_count}×</div>
      <div className="text-[12.5px] text-[color:var(--sh-ink-2)]">{paused ? '—' : formatRunDate(routine.next_occurrence)}</div>
      <div className={`${HOVER_ACTIONS} justify-end`} onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          disabled={runNow.isPending}
          onClick={() => {
            runNow.mutate(routine.id, {
              onSuccess: (data) => showToast(data.outcome === 'created' ? 'Today’s copy created' : 'Already created for today'),
            });
          }}
          className={ACTION_CLASS}
          style={{ borderColor: 'var(--sh-hair)' }}
          title="Create today's copy now"
        >
          Run now
        </button>
        <PauseButton id={routine.id} paused={paused} />
        <DeleteButton id={routine.id} title="Delete this routine (already-created copies are kept)" doneMessage="Routine deleted — past copies kept" />
      </div>
    </div>
  );
}

function WorkBlockRow({ block }: { block: WorkBlockSummary }) {
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const startToday = useStartToday();
  const { data: active } = useActiveWorkBlockRun();
  const stopRun = useStopWorkBlockRun();
  const [busy, setBusy] = useState(false);

  const repeatsAsRoutine = !!block.recurrence;
  const paused = repeatsAsRoutine && !!block.recurrence_paused;
  const copy = block.today_copy;
  // Sessions belong to the day's copy when the block repeats as a routine.
  const target = repeatsAsRoutine ? copy : block;
  const activeRun = active && !active.run.ended_at && active.task && (active.task.id === target?.id || active.task.id === block.id) ? active : null;
  const copyStatus = copy ? String(copy.status || '').toLowerCase() : '';
  const finishedToday = !!copy && isTaskCompleted(copy as unknown as Task);

  const repeats = repeatsAsRoutine
    ? describeTaskRecurrence(block.recurrence)
    : describeRecurrence(block.block_recurrence);
  const time = block.start_minute == null
    ? 'No set time'
    : [block.start_minute, block.end_minute].filter((m): m is number => m != null).map((m) => formatMinute(m % 1440)).join(' – ');

  const toggle = async () => {
    setBusy(true);
    try {
      if (activeRun) {
        await stopRun.mutateAsync({ run_id: activeRun.run.id, task_id: activeRun.task.id });
        return;
      }
      if (await startToday(block, true) === 'noop') showToast('Could not start the work block');
    } catch (err) {
      console.error('Work block start/stop failed:', err);
      showToast(activeRun ? 'Could not stop the work block' : 'Could not start the work block');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={ROW_CLASS}
      style={{ borderColor: 'var(--sh-hair-2)', gridTemplateColumns: BLOCK_COLS, opacity: paused && !activeRun ? 0.55 : 1 }}
      onClick={() => setActiveTask(block.id)}
      title="Open work block"
    >
      <TitleCell task={block} icon={BLOCK_ICON} paused={paused} />
      <div className="min-w-0">
        <div className="truncate text-[12.5px] text-[color:var(--sh-ink-2)]">{time}</div>
        <div className="mt-[2px] truncate text-[11.5px] text-[color:var(--sh-ink-4)]">{repeats}</div>
      </div>
      <AssigneesCell task={block} />
      <div title="Your sessions on this block">
        <div className="text-[12.5px] tabular-nums text-[color:var(--sh-ink-2)]">{formatTracked(block.total_seconds) || '—'}</div>
        {block.sessions > 0 && (
          <div className="mt-[2px] text-[11.5px] text-[color:var(--sh-ink-4)]">
            {block.sessions} session{block.sessions === 1 ? '' : 's'}
          </div>
        )}
      </div>
      <div className="text-[12.5px] text-[color:var(--sh-ink-2)]">{paused ? '—' : formatRunDate(block.next_occurrence)}</div>
      <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
        <div className={HOVER_ACTIONS}>
          {repeatsAsRoutine && <PauseButton id={block.id} paused={paused} />}
          <DeleteButton
            id={block.id}
            title={repeatsAsRoutine ? 'Delete this work block (already-created copies are kept)' : 'Delete this work block'}
            doneMessage={repeatsAsRoutine ? 'Work block deleted — past copies kept' : 'Work block deleted'}
          />
        </div>
        {finishedToday && !activeRun ? (
          <span className="whitespace-nowrap px-2 text-[11.5px] text-[color:var(--sh-ink-4)]">
            {copyStatus === 'cancelled' ? 'Cancelled today' : 'Done today'}
          </span>
        ) : (!paused || activeRun) && (
          <button
            type="button"
            disabled={busy}
            onClick={toggle}
            className={`rounded-[7px] border px-2.5 py-1 text-[11.5px] font-medium transition disabled:opacity-50 ${
              activeRun
                ? 'border-red-400 bg-red-500/10 text-red-500'
                : 'text-[color:var(--sh-ink)] hover:bg-[color:var(--sh-hair-3)]'
            }`}
            style={activeRun ? undefined : { borderColor: 'var(--sh-hair)' }}
            title={activeRun ? 'Stop this session' : 'Start a session'}
          >
            {activeRun ? 'Stop' : 'Start'}
          </button>
        )}
      </div>
    </div>
  );
}

function Section({ title, description, count, action, onAction, cols, headers, minWidth, loading, failed, onRetry, empty, footer, children }: {
  title: string;
  description: string;
  count: number;
  action: string;
  onAction: () => void;
  cols: string;
  headers: string[];
  minWidth: number;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  empty: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="mb-10" aria-label={title}>
      <div className="mb-3 flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[16px] font-semibold text-[color:var(--sh-ink)]">
            {title}
            {count > 0 && <span className="text-[12.5px] font-normal tabular-nums text-[color:var(--sh-ink-4)]">{count}</span>}
          </h3>
          <p className="mt-[2px] max-w-[660px] text-[12.5px] leading-relaxed text-[color:var(--sh-ink-3)]">{description}</p>
        </div>
        <button
          type="button"
          onClick={onAction}
          className="flex shrink-0 items-center gap-1.5 rounded-[9px] bg-[var(--sh-ink)] px-3 py-[7px] text-[12.5px] font-medium text-[var(--surface)] transition hover:opacity-90"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
            <path d="M12 5v14M5 12h14" />
          </svg>
          {action}
        </button>
      </div>

      {loading || failed || count === 0 ? (
        <div className="rounded-xl border border-dashed px-6 py-8 text-center text-[12.5px] leading-relaxed text-[color:var(--sh-ink-3)]" style={{ borderColor: 'var(--sh-hair)' }}>
          {loading ? 'Loading…' : failed ? (
            <>Couldn’t load this section. <button type="button" className="underline" onClick={onRetry}>Try again</button></>
          ) : empty}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border" style={{ borderColor: 'var(--sh-hair)', background: 'var(--surface)' }}>
          <div style={{ minWidth }}>
            <div
              className="grid items-center gap-3 border-b px-4 py-2 text-[10.5px] font-semibold uppercase tracking-wider text-[color:var(--sh-ink-4)]"
              style={{ borderColor: 'var(--sh-hair-2)', gridTemplateColumns: cols, background: 'var(--surface-alt, transparent)' }}
            >
              {headers.map((h) => <span key={h}>{h}</span>)}
              <span />
            </div>
            {children}
          </div>
        </div>
      )}
      {count > 0 && footer && <p className="mt-3 text-[11.5px] text-[color:var(--sh-ink-4)]">{footer}</p>}
    </section>
  );
}

const pausedLast = <T extends Task>(rows: T[]) =>
  [...rows].sort((a, b) => Number(!!a.recurrence_paused) - Number(!!b.recurrence_paused));

export default function RoutinesView() {
  const routinesQuery = useRoutines();
  const blocksQuery = useWorkBlocks();
  const [creating, setCreating] = useState<'work_block' | 'routine' | null>(null);

  const routines = pausedLast((routinesQuery.data || []).filter((r) => r.task_type_key !== 'work_block'));
  const blocks = pausedLast(blocksQuery.data || []);

  return (
    <div className="sh-view h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[1060px] px-6 pb-16 pt-8">
        <h2
          className="serif mb-6 text-[32px] text-[var(--sh-ink)]"
          style={{ fontFamily: 'var(--font-serif, Plus Jakarta Sans, sans-serif)', letterSpacing: '-0.01em' }}
        >
          Routines
        </h2>

        <Section
          title="Work blocks"
          description="Focus sessions you start and stop. Tasks you work on or finish during a session are recorded in it."
          count={blocks.length}
          action="New work block"
          onAction={() => setCreating('work_block')}
          cols={BLOCK_COLS}
          headers={['Work block', 'Schedule', 'Assignees', 'Your time', 'Next']}
          minWidth={940}
          loading={blocksQuery.isLoading}
          failed={blocksQuery.isError && !blocksQuery.data}
          onRetry={() => blocksQuery.refetch()}
          empty="No work blocks yet. Create one to set aside time for focused work."
        >
          {blocks.map((b) => <WorkBlockRow key={b.id} block={b} />)}
        </Section>

        <Section
          title="Routines"
          description="Recurring tasks. Each one creates a fresh copy of itself on schedule, with its assignees, description and checklists."
          count={routines.length}
          action="New routine"
          onAction={() => setCreating('routine')}
          cols={ROUTINE_COLS}
          headers={['Routine', 'Repeats', 'Assignees', 'Spawned', 'Next run']}
          minWidth={900}
          loading={routinesQuery.isLoading}
          failed={routinesQuery.isError && !routinesQuery.data}
          onRetry={() => routinesQuery.refetch()}
          empty={<>No routines yet. Create one here, or open any task and set <strong>Repeat</strong>.</>}
          footer={<>New copies are created shortly after midnight (IST). Tip: any task can become a routine — open it and set <strong>Repeat</strong>.</>}
        >
          {routines.map((r) => <RoutineRow key={r.id} routine={r} />)}
        </Section>
      </div>

      {creating && (
        <GlobalCreateTaskModal
          defaultTypeKey={creating === 'work_block' ? 'work_block' : undefined}
          onClose={() => {
            setCreating(null);
            // The block's schedule is saved after the task itself, so refresh
            // once the panel is finished with both.
            void blocksQuery.refetch();
            void routinesQuery.refetch();
          }}
        />
      )}
    </div>
  );
}
