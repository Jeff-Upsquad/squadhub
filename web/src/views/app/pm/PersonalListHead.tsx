import { useState, type ReactNode } from 'react';
import type { ListViewColumnState, SpaceStatus, TaskTag, User } from '@squadhub/shared';
import { useCreateTask } from '../../../hooks/useTasks';
import { COLUMN_DEFS, toggleColumnVisibility } from '../../../lib/columns';
import {
  countActiveFilters, deriveStatusCategoryOptions, DUE_DATE_PRESETS, PRIORITY_OPTIONS, WORK_DATE_PRESETS, type TaskFilterState,
} from '../../../lib/filters';
import { PRIORITY_LABELS } from '../../../lib/taskGrouping';
import { flag, QIcon, QMenu, QMenuItem, QSearch, QSegments } from '../../../components/qx';
import '../../../styles/screens/my-tasks.css';
import '../../../styles/screens/my-tasks-grid.css';

type Option = { value: string; label: string };

function toggled<T>(list: T[] | undefined, value: T): T[] {
  const cur = list ?? [];
  return cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
}

function Chips<T extends string>({ title, options, value, onChange }: {
  title: string; options: { value: T; label: string }[]; value: T[] | undefined; onChange: (next: T[]) => void;
}) {
  if (options.length === 0) return null;
  return (
    <>
      <div className="mt">{title}</div>
      <div className="fw">
        {options.map((o) => {
          const on = !!value?.includes(o.value);
          return <button key={o.value} type="button" aria-pressed={on} data-on={flag(on)} onClick={() => onChange(toggled(value, o.value))}>{o.label}</button>;
        })}
      </div>
    </>
  );
}

function FilterMenu({ filters, onChange, statuses, assignees, tags }: {
  filters: TaskFilterState; onChange: (next: TaskFilterState) => void;
  statuses: SpaceStatus[]; assignees: User[]; tags: TaskTag[];
}) {
  const active = countActiveFilters(filters);
  const set = (patch: Partial<TaskFilterState>) => onChange({ ...filters, ...patch });
  return (
    <QMenu
      menuClassName="mn fp"
      trigger={(p) => (
        <button type="button" className="ic" title={active ? `Filter, ${active} on` : 'Filter'} aria-label="Filter" aria-pressed={active > 0} {...p}>
          <QIcon n="filter" />
        </button>
      )}
    >
      {(close) => (
        <>
          <Chips title="Status" options={deriveStatusCategoryOptions(statuses).map((s) => ({ value: s.category, label: s.name }))} value={filters.statusCategories} onChange={(statusCategories) => set({ statusCategories })} />
          <Chips title="Priority" options={PRIORITY_OPTIONS.map((p) => ({ value: p, label: PRIORITY_LABELS[p] ?? p }))} value={filters.priorities} onChange={(priorities) => set({ priorities })} />
          <Chips title="Due date" options={DUE_DATE_PRESETS} value={filters.dueDate} onChange={(dueDate) => set({ dueDate })} />
          <Chips title="Work date" options={WORK_DATE_PRESETS} value={filters.workDate} onChange={(workDate) => set({ workDate })} />
          <Chips title="Labels" options={tags.map((t) => ({ value: t.id, label: t.name }))} value={filters.tagIds} onChange={(tagIds) => set({ tagIds })} />
          <Chips title="Assignee" options={assignees.map((u) => ({ value: u.id, label: u.display_name || u.email }))} value={filters.assigneeIds} onChange={(assigneeIds) => set({ assigneeIds })} />
          <div className="fz">
            <button type="button" className="pi" disabled={active === 0} onClick={() => onChange({})}>Clear</button>
            <button type="button" className="pi k" onClick={close}>Done</button>
          </div>
        </>
      )}
    </QMenu>
  );
}

function Choices({ title, options, value, onPick }: { title: string; options: Option[]; value: string; onPick: (v: string) => void }) {
  return (
    <>
      <div className="mt">{title}</div>
      {options.map((o) => <QMenuItem key={o.value} selected={o.value === value} onClick={() => onPick(o.value)}>{o.label}</QMenuItem>)}
    </>
  );
}

export interface PersonalListHeadProps {
  title: string;
  openCount: number;
  query: string;
  onQuery: (q: string) => void;
  filters: TaskFilterState;
  onFilters: (next: TaskFilterState) => void;
  statuses: SpaceStatus[];
  assignees: User[];
  tags: TaskTag[];
  /** Grouping, sorting and fields. Only the list has them. */
  layout: {
    groupOptions: Option[]; groupBy: string; onGroupBy: (v: string) => void;
    thenBy: string; onThenBy: (v: string) => void;
    descending: boolean; onDescending: (desc: boolean) => void;
    sortOptions: Option[]; sortBy: string; onSortBy: (v: string) => void;
    columns: ListViewColumnState[]; onColumns: (next: ListViewColumnState[]) => void; onArrangeFields: () => void;
  } | null;
  filterable: boolean;
  onSettings?: () => void;
  onCreate?: () => void;
  viewTabs: ReactNode;
  dirty: boolean;
  onSaveView: () => void;
  onSaveAsNew: () => void;
  focusToday: boolean;
  onFocusToday: () => void;
  mine: boolean;
  onMine: () => void;
  snoozedCount: number;
  showSnoozed: boolean;
  onShowSnoozed: (show: boolean) => void;
}

/** Title, search, filter, view tabs and toggles of the My Tasks page. */
export default function PersonalListHead(p: PersonalListHeadProps) {
  const { layout } = p;
  return (
    <>
      <header className="kh">
        <h1 className="qh">{p.title}{p.openCount > 0 && <b>{p.openCount}</b>}</h1>
        <span className="lo"><QIcon n="lock" s={15} />Only you can see these</span>
        <QSearch value={p.query} onChange={p.onQuery} placeholder="Search my tasks" />
        {p.filterable && <FilterMenu filters={p.filters} onChange={p.onFilters} statuses={p.statuses} assignees={p.assignees} tags={p.tags} />}
        {(layout || p.onSettings) && (
          <QMenu
            menuClassName="mn sc" style={{ maxHeight: 'min(640px, 70vh)' }}
            trigger={(t) => <button type="button" className="ic" title="Group, sort and fields" aria-label="Group, sort and fields" {...t}><QIcon n="dots" s={17} /></button>}
          >
            {(close) => (
              <>
                {layout && (
                  <>
                    <Choices title="Group by" options={layout.groupOptions} value={layout.groupBy} onPick={layout.onGroupBy} />
                    {layout.groupBy !== 'none' && (
                      <Choices title="Then group by" options={[{ value: 'none', label: 'None' }, ...layout.groupOptions.filter((o) => o.value !== 'none' && o.value !== layout.groupBy)]} value={layout.thenBy} onPick={layout.onThenBy} />
                    )}
                    {layout.groupBy !== 'none' && (
                      <Choices
                        title="Group order" options={[{ value: 'asc', label: 'First to last' }, { value: 'desc', label: 'Last to first' }]}
                        value={layout.descending ? 'desc' : 'asc'} onPick={(v) => layout.onDescending(v === 'desc')}
                      />
                    )}
                    <hr />
                    <Choices title="Sort by" options={layout.sortOptions} value={layout.sortBy} onPick={layout.onSortBy} />
                    <hr />
                    <div className="mt">Fields</div>
                    {layout.columns.map((c) => (
                      <QMenuItem key={c.id} selected={c.visible} onClick={() => layout.onColumns(toggleColumnVisibility(layout.columns, c.id))}>
                        {COLUMN_DEFS.find((d) => d.id === c.id)?.label ?? c.id}
                      </QMenuItem>
                    ))}
                    <hr />
                    <QMenuItem icon="list" onClick={() => { close(); layout.onArrangeFields(); }}>Arrange fields</QMenuItem>
                  </>
                )}
                {p.onSettings && <QMenuItem icon="sliders" onClick={() => { close(); p.onSettings?.(); }}>List settings</QMenuItem>}
              </>
            )}
          </QMenu>
        )}
        {p.onCreate && (
          <button type="button" className="pi k i" title="Shortcut ⌘⇧T" onClick={p.onCreate}><QIcon n="plus" s={16} w={2.1} />New task</button>
        )}
      </header>
      <div className="kt">
        <div className="vw">{p.viewTabs}</div>
        {p.dirty && (
          <>
            <button type="button" className="pi" title="Save these settings to this view" onClick={p.onSaveView}>Save view</button>
            <button type="button" className="pi" title="Save as a new view" onClick={p.onSaveAsNew}>Save as new</button>
          </>
        )}
        {layout && (
          <>
            <button type="button" className="pi" aria-pressed={p.focusToday} data-on={flag(p.focusToday)} title="Show only tasks planned for today" onClick={p.onFocusToday}>Focus today</button>
            <button type="button" className="pi" aria-pressed={p.mine} data-on={flag(p.mine)} title="Show only tasks assigned to me" onClick={p.onMine}>Mine</button>
          </>
        )}
        <QSegments
          label="Tasks or snoozed" value={p.showSnoozed ? 'snoozed' : 'tasks'} onChange={(v) => p.onShowSnoozed(v === 'snoozed')}
          options={[{ key: 'tasks', label: 'Tasks' }, { key: 'snoozed', label: 'Snoozed', count: p.snoozedCount || undefined }]}
        />
      </div>
    </>
  );
}

/** One-line capture at the top of the list. New tasks get the list's first status. */
export function QuickTaskInput({ listId, status, viewId }: { listId: string; status?: string; viewId?: string }) {
  const [title, setTitle] = useState('');
  const create = useCreateTask(listId);
  const add = () => {
    const value = title.trim();
    if (!value || create.isPending) return;
    create.mutate(
      { title: value, status: status || 'todo', list_id: listId, metadata: viewId ? { view_id: viewId } : undefined } as Parameters<typeof create.mutate>[0],
      { onSuccess: () => setTitle((cur) => (cur.trim() === value ? '' : cur)) },
    );
  };
  return (
    <label className="qa">
      <QIcon n="plus" s={18} w={2} />
      <input
        placeholder="Add a task and press Enter" aria-label="Add a task" value={title} onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); add(); }
          if (e.key === 'Escape' && title) { e.stopPropagation(); setTitle(''); }
        }}
      />
      <kbd>⌘⇧T</kbd>
    </label>
  );
}
