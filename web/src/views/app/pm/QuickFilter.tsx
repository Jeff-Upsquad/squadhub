import { useEffect, useId, useMemo, useState } from 'react';
import type { TaskPriority } from '@squadhub/shared';
import {
  clearQuickFilterField,
  countQuickFilters,
  toggleQuickFilterValue,
  type QuickFilterField,
  type QuickFilterOption,
  type QuickFilterState,
} from '../../../lib/quickFilters';

const QUICK_PRIORITY_META: Record<TaskPriority, { label: string; dot: string }> = {
  emergency: { label: 'Emergency', dot: '#FF453A' },
  top: { label: 'Top Priority', dot: '#FFB340' },
  urgent: { label: 'Urgent', dot: '#FF453A' },
  high: { label: 'High', dot: '#FFB340' },
  normal: { label: 'Normal', dot: '#2962FF' },
  low: { label: 'Low', dot: '#A0A0A0' },
  none: { label: 'No priority', dot: '#C7C5C2' },
};

const QUICK_PRIORITY_ORDER: TaskPriority[] = [
  'emergency',
  'top',
  'urgent',
  'high',
  'normal',
  'low',
  'none',
];

function buildPriorityOptions(counts: Record<TaskPriority, number>): QuickFilterOption[] {
  return QUICK_PRIORITY_ORDER.map((p) => ({
    value: p,
    label: QUICK_PRIORITY_META[p].label,
    color: QUICK_PRIORITY_META[p].dot,
    count: counts[p] ?? 0,
  }));
}

function OptionButton({
  option,
  active,
  onToggle,
}: {
  option: QuickFilterOption;
  active: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="tov-qf-opt"
      data-on={active || undefined}
      data-empty={option.count === 0 && !active ? true : undefined}
      aria-pressed={active}
      title={`${option.label} · ${option.count} open ${option.count === 1 ? 'task' : 'tasks'}`}
      onClick={onToggle}
    >
      {option.color && <span className="tov-dot" style={{ background: option.color }} />}
      <span className="tov-qf-opt-label">{option.label}</span>
      <span className="tov-qf-opt-count">{option.count}</span>
    </button>
  );
}

function SectionHead({
  title,
  selected,
  onClear,
}: {
  title: string;
  selected: number;
  onClear: () => void;
}) {
  return (
    <div className="tov-qf-sec-head">
      <span className="tov-qf-sec-title">
        {title}
        {selected > 0 && <span className="tov-qf-sec-badge">{selected}</span>}
      </span>
      {selected > 0 && (
        <button
          type="button"
          className="tov-qf-sec-clear"
          aria-label={`Clear ${title} quick filter`}
          onClick={onClear}
        >
          Clear
        </button>
      )}
    </div>
  );
}

export function QuickFilterControl({
  open,
  onToggle,
  onClose,
  filters,
  onChange,
  priorityCounts,
  stageOptions,
  taskTypeOptions,
  labelOptions,
  matchCount,
  totalCount,
}: {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  filters: QuickFilterState;
  onChange: (next: QuickFilterState) => void;
  priorityCounts: Record<TaskPriority, number>;
  stageOptions: QuickFilterOption[];
  taskTypeOptions: QuickFilterOption[];
  labelOptions: QuickFilterOption[];
  matchCount: number;
  totalCount: number;
}) {
  const popId = useId();
  const [labelQuery, setLabelQuery] = useState('');
  const savedCount = countQuickFilters(filters);
  const configured = savedCount > 0;
  const enabled = configured && !filters.disabled;
  const priorityOptions = useMemo(() => buildPriorityOptions(priorityCounts), [priorityCounts]);

  useEffect(() => {
    if (!open) setLabelQuery('');
  }, [open]);

  const visibleLabels = useMemo(() => {
    const q = labelQuery.trim().toLowerCase();
    if (!q) return labelOptions;
    return labelOptions.filter((o) => o.label.toLowerCase().includes(q));
  }, [labelOptions, labelQuery]);

  const toggle = (field: QuickFilterField, value: string) =>
    onChange(toggleQuickFilterValue(filters, field, value));
  const clearField = (field: QuickFilterField) =>
    onChange(clearQuickFilterField(filters, field));

  return (
    <div className="tov-menu-root" data-tov-menu>
      <div className={configured ? "tov-qf-split" : undefined}>
        <button
          type="button"
          className="tov-ctl"
          data-on={enabled || undefined}
          aria-pressed={configured ? enabled : undefined}
          aria-expanded={configured ? undefined : open}
          aria-haspopup={configured ? undefined : 'dialog'}
          aria-controls={!configured && open ? popId : undefined}
          title={configured ? (enabled ? 'Turn off Quick Filter' : 'Turn on Quick Filter') : 'Set up Quick Filter'}
          onClick={configured ? () => {
            onChange({ ...filters, disabled: enabled });
            onClose();
          } : onToggle}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M13 2 4.5 13.5H11l-1 8.5 8.5-11.5H12l1-8.5Z" />
          </svg>
          Quick filter
          {configured && <span className="tov-ctl-badge">{savedCount}</span>}
        </button>
        {configured && (
          <button
            type="button"
            className="tov-ctl"
            aria-label="Edit Quick Filter"
            title="Edit Quick Filter"
            aria-expanded={open}
            aria-haspopup="dialog"
            aria-controls={open ? popId : undefined}
            onClick={onToggle}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
        )}
      </div>

      {open && (
        <div
          id={popId}
          className="tov-menu tov-quick-menu"
          role="dialog"
          aria-label="Quick filter tasks"
        >
          <div className="tov-qf-head">
            <div className="tov-qf-head-text">
              <div className="tov-qf-title">Quick filter</div>
              <div className="tov-qf-sub">Match every field you pick · any value inside a field</div>
            </div>
            {configured && (
              <button type="button" className="tov-qf-clear" onClick={() => onChange({})}>
                Clear all
              </button>
            )}
          </div>

          <div className="tov-qf-grid">
            <section className="tov-qf-section" aria-label="Priority">
              <SectionHead
                title="Priority"
                selected={filters.priorities?.length ?? 0}
                onClear={() => clearField('priorities')}
              />
              <div className="tov-qf-opts">
                {priorityOptions.map((o) => (
                  <OptionButton
                    key={o.value}
                    option={o}
                    active={!!filters.priorities?.includes(o.value as TaskPriority)}
                    onToggle={() => toggle('priorities', o.value)}
                  />
                ))}
              </div>
            </section>

            <section className="tov-qf-section" aria-label="Stage">
              <SectionHead
                title="Stage"
                selected={filters.stageKeys?.length ?? 0}
                onClear={() => clearField('stageKeys')}
              />
              {stageOptions.length > 0 ? (
                <div className="tov-qf-opts">
                  {stageOptions.map((o) => (
                    <OptionButton
                      key={o.value}
                      option={o}
                      active={!!filters.stageKeys?.includes(o.value)}
                      onToggle={() => toggle('stageKeys', o.value)}
                    />
                  ))}
                </div>
              ) : (
                <div className="tov-qf-empty">No stages in this view.</div>
              )}
            </section>

            <section className="tov-qf-section" aria-label="Task type">
              <SectionHead
                title="Task type"
                selected={filters.taskTypeIds?.length ?? 0}
                onClear={() => clearField('taskTypeIds')}
              />
              {taskTypeOptions.length > 0 ? (
                <div className="tov-qf-opts">
                  {taskTypeOptions.map((o) => (
                    <OptionButton
                      key={o.value}
                      option={o}
                      active={!!filters.taskTypeIds?.includes(o.value)}
                      onToggle={() => toggle('taskTypeIds', o.value)}
                    />
                  ))}
                </div>
              ) : (
                <div className="tov-qf-empty">No task types in this view.</div>
              )}
            </section>

            <section className="tov-qf-section" aria-label="Labels">
              <SectionHead
                title="Labels"
                selected={filters.tagIds?.length ?? 0}
                onClear={() => clearField('tagIds')}
              />
              {labelOptions.length > 8 && (
                <label className="tov-qf-search">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.5-3.5" />
                  </svg>
                  <input
                    value={labelQuery}
                    onChange={(e) => setLabelQuery(e.target.value)}
                    placeholder="Find labels"
                    aria-label="Search labels"
                  />
                </label>
              )}
              {visibleLabels.length > 0 ? (
                <div className="tov-qf-opts">
                  {visibleLabels.map((o) => (
                    <OptionButton
                      key={o.value}
                      option={o}
                      active={!!filters.tagIds?.includes(o.value)}
                      onToggle={() => toggle('tagIds', o.value)}
                    />
                  ))}
                </div>
              ) : (
                <div className="tov-qf-empty">
                  {labelOptions.length > 0 ? 'No labels match.' : 'No labels in this view.'}
                </div>
              )}
            </section>
          </div>

          <div className="tov-qf-foot">
            <span className="tov-qf-result">Showing {matchCount} of {totalCount} tasks</span>
            <button type="button" className="tov-qf-done" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function QuickFilterActiveBar({
  filters,
  onChange,
  stageOptions,
  taskTypeOptions,
  labelOptions,
  matchCount,
  totalCount,
}: {
  filters: QuickFilterState;
  onChange: (next: QuickFilterState) => void;
  stageOptions: QuickFilterOption[];
  taskTypeOptions: QuickFilterOption[];
  labelOptions: QuickFilterOption[];
  matchCount: number;
  totalCount: number;
}) {
  const items = useMemo(() => {
    const out: { field: QuickFilterField; value: string; fieldLabel: string; label: string; color?: string }[] = [];
    const find = (options: QuickFilterOption[], value: string, fallback: string) => {
      const hit = options.find((o) => o.value === value);
      return { label: hit?.label || fallback, color: hit?.color };
    };
    for (const p of filters.priorities ?? []) {
      const meta = QUICK_PRIORITY_META[p];
      out.push({
        field: 'priorities',
        value: p,
        fieldLabel: 'Priority',
        label: meta?.label || p,
        color: meta?.dot,
      });
    }
    for (const value of filters.stageKeys ?? []) {
      const hit = find(stageOptions, value, 'Unavailable stage');
      out.push({ field: 'stageKeys', value, fieldLabel: 'Stage', ...hit });
    }
    for (const value of filters.taskTypeIds ?? []) {
      const hit = find(taskTypeOptions, value, 'Unavailable type');
      out.push({ field: 'taskTypeIds', value, fieldLabel: 'Type', ...hit });
    }
    for (const value of filters.tagIds ?? []) {
      const hit = find(labelOptions, value, 'Unavailable label');
      out.push({ field: 'tagIds', value, fieldLabel: 'Label', ...hit });
    }
    return out;
  }, [filters, stageOptions, taskTypeOptions, labelOptions]);

  if (items.length === 0) return null;

  return (
    <div className="tov-qf-active" role="region" aria-label="Active quick filters">
      <span className="tov-qf-active-lbl">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M13 2 4.5 13.5H11l-1 8.5 8.5-11.5H12l1-8.5Z" />
        </svg>
        Quick filter
      </span>
      <div className="tov-qf-active-chips">
        {items.map((item) => (
          <button
            key={`${item.field}:${item.value}`}
            type="button"
            className="tov-qf-chip"
            title={`Remove ${item.fieldLabel}: ${item.label}`}
            onClick={() => onChange(toggleQuickFilterValue(filters, item.field, item.value))}
          >
            <span className="tov-qf-chip-field">{item.fieldLabel}</span>
            {item.color && <span className="tov-dot" style={{ background: item.color }} />}
            <span className="tov-qf-chip-val">{item.label}</span>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        ))}
      </div>
      <button type="button" className="tov-qf-active-clear" onClick={() => onChange({})}>
        Clear all
      </button>
      <span className="tov-qf-active-count">Showing {matchCount} of {totalCount} tasks</span>
    </div>
  );
}
