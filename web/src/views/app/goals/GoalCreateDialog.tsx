import { useMemo, useState } from 'react';
import type { GoalInput, GoalProject, GoalStoredStatus } from '@squadhub/shared';
import { flag, QIcon, QMenu } from '../../../components/qx';
import QWindow from '../../../components/qx/QWindow';
import { PickRow, Prop, QDayRange, QLabels, QPeople, QPick, QPriority, type PickOption } from '../../../components/qx/WindowFields';
import { useWorkspaceStore } from '../../../stores/workspaceStore';
import { useWorkspaceMembers } from '../../../hooks/useWorkspaceMembers';
import { useAuthStore } from '../../../stores/authStore';
import { useGoalActions, useGoalsData } from './goalsApi';
import { useGoalsUI } from './goalsStore';
import { PROJECT_COLORS, errorMessage } from './goalUtils';

const STATUSES: PickOption<GoalStoredStatus>[] = [
  { key: 'planned', label: 'Planned', color: '#8F8F8F' },
  { key: 'in_progress', label: 'In progress', color: '#4C82F7' },
  { key: 'on_hold', label: 'On hold', color: '#F0A030' },
];
const COLOR_NAMES: Record<string, string> = {
  '#7c5cff': 'Violet', '#ff6b4a': 'Coral', '#0ca678': 'Green', '#2f7cf6': 'Blue', '#f59f00': 'Amber',
  '#e64980': 'Pink', '#0c9fb0': 'Teal', '#5c7cfa': 'Indigo', '#82b51e': 'Lime', '#ae3ec9': 'Purple',
};

/** A project's name and colour, edited together. */
export function ProjectBox({ name, color, onName, onColor, placeholder, onUseExisting, flush = false }: {
  name: string;
  color: string;
  onName: (name: string) => void;
  onColor: (color: string) => void;
  placeholder: string;
  onUseExisting?: () => void;
  flush?: boolean;
}) {
  return (
    <div className="gw-np" style={flush ? { margin: 0 } : undefined}>
      <div>
        <u style={{ background: color }} />
        <input type="text" autoFocus aria-label="Project name" placeholder={placeholder} maxLength={160} value={name} onChange={(e) => onName(e.target.value)} />
        {onUseExisting && <button type="button" onClick={onUseExisting}>Use existing</button>}
      </div>
      <div className="gw-sw" role="radiogroup" aria-label="Project colour">
        {PROJECT_COLORS.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={c === color} aria-label={COLOR_NAMES[c] || c} title={COLOR_NAMES[c] || c}
            data-on={flag(c === color)} style={{ background: c }} onClick={() => onColor(c)}><QIcon n="check" s={15} w={2.8} /></button>
        ))}
      </div>
    </div>
  );
}

function ProjectPill({ projects, value, onPick, onNew }: {
  projects: GoalProject[];
  value: string;
  onPick: (id: string) => void;
  onNew: () => void;
}) {
  const current = projects.find((p) => p.id === value);
  return (
    <QMenu left trigger={(p) => (
      <button type="button" className="gw-pj" title="Choose project" {...p}>
        <u style={{ background: current?.color || 'var(--dim)' }} /><span className="el">{current?.name || 'Choose project'}</span><QIcon n="down" s={13} w={2.3} />
      </button>
    )}>
      {(close) => (
        <>
          <div className="mt">Project</div>
          <div className="gw-mx">
            {projects.map((p) => (
              <PickRow key={p.id} option={{ key: p.id, label: p.name, color: p.color }} selected={p.id === value} onPick={() => { onPick(p.id); close(); }} />
            ))}
          </div>
          <hr />
          <button type="button" className="mi" onClick={() => { close(); onNew(); }}><QIcon n="plus" s={16} w={2} /><span>New project</span></button>
        </>
      )}
    </QMenu>
  );
}

export default function GoalCreateDialog() {
  const prefill = useGoalsUI((s) => s.create);
  const startCreate = useGoalsUI((s) => s.startCreate);
  const openGoal = useGoalsUI((s) => s.openGoal);
  const { data } = useGoalsData();
  const actions = useGoalActions();
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id);
  const { data: members = [] } = useWorkspaceMembers(workspaceId);
  const me = useAuthStore((s) => s.user?.id);
  const lastProject = (() => { try { return localStorage.getItem('gl-last-project') || ''; } catch { return ''; } })();
  const initialProject = prefill?.projectId || data.projects.find((p) => p.id === lastProject)?.id || data.projects[0]?.id || '';

  const [form, setForm] = useState<GoalInput>({
    project_id: '',
    name: '',
    description: '',
    status: 'planned',
    priority: 'normal',
    assignee_ids: me ? [me] : [],
    labels: [],
    work_start_date: null,
    work_end_date: null,
    start_date: null,
    due_date: null,
  });
  // Undefined until chosen here, so projects that finish loading after the window opened still count.
  const [projectDraft, setNewProject] = useState<{ name: string; color: string } | null | undefined>();
  const newProject = projectDraft === undefined ? (data.projects.length ? null : { name: '', color: PROJECT_COLORS[0] }) : projectDraft;
  const projectId = form.project_id || initialProject;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const labelSuggestions = useMemo(() => [...new Set(data.goals.flatMap((g) => g.labels))].sort(), [data.goals]);
  const people = useMemo(() => members.map((m) => ({ id: m.id, name: m.display_name || m.email || 'Someone', email: m.email, url: m.avatar_url })), [members]);
  const set = <K extends keyof GoalInput>(k: K, v: GoalInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const close = () => startCreate(null);
  const linked = prefill?.taskIds?.length || 0;

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy) return;
    setError('');
    if (!form.name.trim()) return setError('Give your goal a name');
    if (newProject && !newProject.name.trim()) return setError('Name the project this goal belongs to');
    if (!newProject && !projectId) return setError('Choose a project');
    setBusy(true);
    try {
      const savedIn = newProject ? (await actions.createProject(newProject.name.trim(), newProject.color)).id : projectId;
      try { localStorage.setItem('gl-last-project', savedIn); } catch { /* private mode */ }
      const goal = await actions.createGoal({ ...form, name: form.name.trim(), project_id: savedIn, task_ids: prefill?.taskIds });
      close();
      openGoal(goal.id);
    } catch (err) {
      setError(errorMessage(err, 'Couldn’t create the goal'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <QWindow label="New goal" width={620} onClose={close}>
      <form onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit(e); }}>
        <div className="gw-h">
          <h2>New goal</h2>
          {!newProject && (
            <ProjectPill projects={data.projects} value={projectId} onPick={(id) => set('project_id', id)}
              onNew={() => setNewProject({ name: '', color: PROJECT_COLORS[data.projects.length % PROJECT_COLORS.length] })} />
          )}
          <span />
          <button type="button" className="ic" title="Close" aria-label="Close" onClick={close}><QIcon n="close" s={17} w={2} /></button>
        </div>
        {newProject && (
          <ProjectBox name={newProject.name} color={newProject.color} placeholder="Project name, e.g. Website relaunch"
            onName={(name) => setNewProject({ ...newProject, name })} onColor={(color) => setNewProject({ ...newProject, color })}
            onUseExisting={data.projects.length ? () => setNewProject(null) : undefined} />
        )}
        <input type="text" className="gw-t" autoFocus={!newProject} aria-label="Goal name" placeholder="What do you want to achieve?"
          maxLength={500} value={form.name} onChange={(e) => set('name', e.target.value)} />
        <textarea className="gw-d" aria-label="Description" placeholder="Describe what success looks like…" value={form.description}
          onChange={(e) => {
            set('description', e.target.value);
            e.target.style.height = 'auto';
            e.target.style.height = `${Math.max(56, Math.min(e.target.scrollHeight, 220))}px`;
          }} />
        <div className="gw-ps">
          <Prop label="Status"><QPick label="Status" value={form.status} options={STATUSES} onChange={(s) => set('status', s)} /></Prop>
          <Prop label="Priority"><QPriority value={form.priority} title={form.name} onChange={(p) => set('priority', p)} /></Prop>
          <Prop label="Assignees"><QPeople people={people} value={form.assignee_ids} onChange={(ids) => set('assignee_ids', ids)} /></Prop>
          <Prop label="Labels"><QLabels value={form.labels} suggestions={labelSuggestions} onChange={(l) => set('labels', l)} /></Prop>
          <Prop label="Work dates" wide>
            <QDayRange start={form.work_start_date} end={form.work_end_date} startText="Start date" endText="End date"
              startLabel="Work start" endLabel="Work end" clearLabel="Clear work dates"
              onChange={(s, e) => setForm((f) => ({ ...f, work_start_date: s, work_end_date: e }))} />
          </Prop>
          <Prop label="Start and due" wide>
            <QDayRange start={form.start_date} end={form.due_date} startText="Start date" endText="Due date"
              startLabel="Start" endLabel="Due" clearLabel="Clear start and due dates"
              onChange={(s, e) => setForm((f) => ({ ...f, start_date: s, due_date: e }))} />
          </Prop>
        </div>
        {error && <p className="gw-e" role="alert">{error}</p>}
        <footer className="gw-f">
          <span>
            {linked
              ? <><QIcon n="link" s={15} w={1.9} />{linked === 1 ? 'This task' : `${linked} tasks`} will be linked</>
              : <><i className="gw-k">⌘</i><i className="gw-k">↵</i>to create</>}
          </span>
          <button type="button" className="pi" onClick={close}>Cancel</button>
          <button type="submit" className="pi k" disabled={busy}>{busy ? 'Creating…' : 'Create goal'}</button>
        </footer>
      </form>
    </QWindow>
  );
}
