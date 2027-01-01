import { useState } from 'react';
import type { Task } from '@squadhub/shared';
import TaskLocation from '../../../components/pm/TaskLocation';
import TaskRelationshipsButton from '../../../components/pm/TaskRelationshipsButton';
import { HomeSnoozed, HomeUpcoming, useHomeUpcoming } from './HomeUpcoming';
import { isTaskCompleted } from '../../../lib/taskGrouping';
import { GoalTaskFlag } from '../goals/GoalIntegration';
import { openProps, useHomeTask, type HomeTaskOptions, type HomeTaskState } from './useHomeTask';
import { CheckIcon, ChevronIcon, ClockIcon, HomeAvatar, MoveIcon, PlayIcon, StopIcon } from './homeUi';

type RowProps = HomeTaskOptions & { task: Task };

export function MoveButtons({ h, title, className }: { h: HomeTaskState; title: string; className: string }) {
  return (
    <>
      {!h.done && (
        <button type="button" className={className} title="Snooze" aria-label={`Snooze ${title}`} aria-expanded={h.panel === 'snooze'} onClick={h.togglePanel('snooze')}><ClockIcon /></button>
      )}
      <button type="button" className={className} title="Move" aria-label={`Move ${title}`} aria-expanded={h.panel === 'move'} onClick={h.togglePanel('move')}><MoveIcon /></button>
    </>
  );
}

/** `clock` adds the running session's time, shown on phones. */
function PlayButton({ h, className, clock }: { h: HomeTaskState; className: string; clock?: boolean }) {
  return (
    <button type="button" className={className} title={h.live ? 'Stop timer' : 'Start timer'} aria-label={h.timerLabel} onClick={h.toggleTimer}>
      {h.live ? <StopIcon /> : <PlayIcon />}
      {clock && h.live && <span className="op-clock t-num">{h.sessionTime}</span>}
    </button>
  );
}

// Subtasks come with GET /pm/tasks/my (done ones included). A count beside the
// title opens them under the row.
function useSubtasks(t: Task) {
  const { active, upcoming, snoozed } = useHomeUpcoming(t.subtasks ?? []);
  const count = t.subtasks?.length ?? 0;
  const [open, setOpen] = useState(false);
  const done = active.filter((s) => isTaskCompleted(s as any)).length;
  const toggle = count > 0 && (
    <button type="button" className="hr-subs" aria-expanded={open} aria-label={`Subtasks, ${done} of ${count} done`}
      title={`${done} of ${active.length} subtasks done`} onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}>
      <ChevronIcon size={11} />{done}/{count}
    </button>
  );
  return { toggle, open, active, upcoming, snoozed };
}

function Marks({ task }: { task: Task }) {
  return <span className="hr-marks"><GoalTaskFlag taskId={task.id} size={14} /><TaskRelationshipsButton task={task} /></span>;
}

/** Phones fold the date and list columns into one line under the title. */
function RowMeta({ h, hideList }: { h: HomeTaskState; hideList: boolean }) {
  const when = h.late ? h.short : h.when;
  const list = [hideList ? '' : h.listName, h.parent].filter(Boolean).join(' › ');
  if (!when && !list) return null;
  return <span className="hr-meta t-num">{when && <b data-late={h.late || undefined}>{when}</b>}{when && list ? ' · ' : ''}{list}</span>;
}

const twoLetters = (name: string) => name.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase();

/** Focus list / Evening / Night row. */
export function HomeListRow({ task: t, hideList = false, child = false, ...options }: RowProps & { hideList?: boolean; child?: boolean }) {
  const h = useHomeTask(t, options);
  const subs = useSubtasks(t);
  const openSubtask = (task: Task) => options.openSubtask ? options.openSubtask(task.id) : options.onOpen();
  const renderSubtask = (task: Task) => <HomeListRow key={task.id} task={task} child onOpen={() => openSubtask(task)} openSubtask={options.openSubtask} />;
  if (h.hidden) return null;
  return (
    <>
      <div className="hs-item hr-fade" data-open={!!h.panel} data-child={child || undefined} data-fading={h.fading || undefined} onTransitionEnd={h.onTransitionEnd}>
        <div className="hs-row" data-live={h.live} data-fresh={h.fresh} data-done={h.done || undefined} {...openProps(options.onOpen, t.title)}>
          <button type="button" className="hr-check" data-done={h.done} aria-label={h.completeLabel} onClick={h.toggleDone}><span><CheckIcon size={11} /></span></button>
          <div className="tl-main">
            <div className="hr-text">
              <div className="hr-line">
                <span className="hr-title">{t.title}</span>
                {subs.toggle}
                <Marks task={t} />
                {h.parent && <span className="hr-parent">in {h.parent}</span>}
              </div>
              <span className="tl-path"><TaskLocation task={t} /></span>
              <RowMeta h={h} hideList={hideList || child} />
            </div>
            <span className="tl-acts"><MoveButtons h={h} title={t.title} className="tl-act" /></span>
          </div>
          <div>
            {!hideList && !child && h.listName && (
              <div className="hs-list"><span aria-hidden="true" className="hs-code">{twoLetters(h.listName)}</span><span className="hr-ell">{h.listName}</span></div>
            )}
          </div>
          <span className="hs-when t-num" data-late={h.late || undefined} title={h.when}>{h.short}</span>
          <span className="hs-time t-num" title={h.time ? `Time logged ${h.time}` : undefined}>{h.time}{h.live && <span title="Timer running"> +{h.sessionTime}</span>}</span>
          <PlayButton h={h} className="tl-play" />
          <HomeAvatar task={t} />
        </div>
        {h.days && <div className="hs-days">{h.days}</div>}
      </div>
      {subs.open && (
        <>
          {subs.active.map(renderSubtask)}
          <HomeUpcoming count={subs.upcoming.length}>{subs.upcoming.map(renderSubtask)}</HomeUpcoming>
          <HomeSnoozed tasks={subs.snoozed} onOpen={openSubtask} />
        </>
      )}
      {h.dialogs}
    </>
  );
}

const fullPath = (t: Task) => [t.space?.name, t.folder?.name, t.list?.name].filter(Boolean).join(' › ');

/** The list name at rest; the full Space › Folder › List while the row is hovered. */
function HoverPath({ task: t, parent }: { task: Task; parent?: string | null }) {
  const above = [t.space?.name, t.folder?.name].filter(Boolean).join(' › ');
  const rest = [t.list?.name, parent].filter(Boolean).join(' › ');
  return <>{above && <span className="op-above">{above}{rest && ' › '}</span>}{rest}</>;
}

/** Row in the dark In progress tray. */
export function HomeTrayRow({ task: t, hideList = false, child = false, ...options }: RowProps & { hideList?: boolean; child?: boolean }) {
  const h = useHomeTask(t, options);
  const subs = useSubtasks(t);
  const openSubtask = (task: Task) => options.openSubtask ? options.openSubtask(task.id) : options.onOpen();
  const renderSubtask = (task: Task) => <HomeTrayRow key={task.id} task={task} child onOpen={() => openSubtask(task)} openSubtask={options.openSubtask} />;
  if (h.hidden) return null;
  return (
    <>
      <div className="op-item op-host hr-fade" data-live={h.live} data-fresh={h.fresh} data-open={!!h.panel} data-child={child || undefined} data-fading={h.fading || undefined} onTransitionEnd={h.onTransitionEnd}>
        <div className="op-r" data-done={h.done || undefined} {...openProps(options.onOpen, t.title)}>
          <button type="button" className="op-box" data-done={h.done} aria-label={h.completeLabel} onClick={h.toggleDone}><span><CheckIcon /></span></button>
          <div className="hr-text op-main">
            <span className="hr-line op-line">
              <span className="hr-title">{t.title}</span>
              {subs.toggle}
              <Marks task={t} />
              {h.parent && <span className="hr-parent">in {h.parent}</span>}
            </span>
            <span className="tl-path"><TaskLocation task={t} /></span>
            <RowMeta h={h} hideList={hideList || child} />
          </div>
          {!hideList && !child && h.listName && <span className="op-list hr-ell">{h.listName}</span>}
          <span className="op-when t-num hr-ell" data-late={h.late || undefined} title={h.when}>{h.short}</span>
          <span className="op-swap t-num">{h.time || '0m'}{h.live && <span title="Timer running"> +{h.sessionTime}</span>}</span>
          <span className="op-hov"><MoveButtons h={h} title={t.title} className="op-ic" /></span>
          <PlayButton h={h} className="op-play" />
          <HomeAvatar task={t} />
        </div>
        {h.days}
      </div>
      {subs.open && (
        <>
          {subs.active.map(renderSubtask)}
          <HomeUpcoming count={subs.upcoming.length}>{subs.upcoming.map(renderSubtask)}</HomeUpcoming>
          <HomeSnoozed tasks={subs.snoozed} onOpen={openSubtask} />
        </>
      )}
      {h.dialogs}
    </>
  );
}

/** The large card at the top of the In progress tray. */
export function HomeLeadTask({ task: t, ...options }: RowProps) {
  const h = useHomeTask(t, options);
  const subs = useSubtasks(t);
  const openSubtask = (task: Task) => options.openSubtask ? options.openSubtask(task.id) : options.onOpen();
  const renderSubtask = (task: Task) => <HomeTrayRow key={task.id} task={task} child onOpen={() => openSubtask(task)} openSubtask={options.openSubtask} />;
  if (h.hidden) return null;
  const hasPath = !!(t.list?.name || h.parent);
  return (
    <>
      <div className="op-lead op-host hr-fade" data-live={h.live} data-fresh={h.fresh} data-open={!!h.panel} data-fading={h.fading || undefined} onTransitionEnd={h.onTransitionEnd}>
        <div className="op-lead-row">
          <div className="op-lead-text">
            <button type="button" className="op-title" title={t.title} onClick={options.onOpen}>{t.title}</button>
            <div className="op-sub-line t-num">
              <span className="op-tag">{h.live ? 'Working on now' : 'Last tracked'}</span>
              <HomeAvatar task={t} size={18} />
              <span className="hr-ell" title={[t.space?.name, t.folder?.name, t.list?.name].filter(Boolean).join(' › ')}>
                {h.when && <b data-late={h.late || undefined}>{h.late ? h.short : h.when}</b>}{h.when && hasPath ? ' · ' : ''}<HoverPath task={t} parent={h.parent} />
              </span>
              {subs.toggle}
              <Marks task={t} />
            </div>
          </div>
          <div className="op-go-acts">
            <button type="button" className="op-ic" title="Mark done" aria-label={h.completeLabel} onClick={h.toggleDone}><CheckIcon size={17} width={2.2} /></button>
            <MoveButtons h={h} title={t.title} className="op-ic" />
          </div>
          <div className="op-logged">
            <span className="t-stat op-num">{h.live ? h.sessionTime : h.time || '0m'}</span>
            <small>{h.live ? 'current' : 'logged'}</small>
            {h.live && <small className="t-num">{h.time} logged</small>}
          </div>
          <button type="button" className="op-go" aria-label={h.timerLabel} onClick={h.toggleTimer}>
            {h.live ? <StopIcon size={12} /> : <PlayIcon size={13} />}{h.live ? 'Stop' : h.totalSecs > 0 ? 'Resume' : 'Start'}
          </button>
        </div>
        {h.days}
      </div>
      {subs.open && (
        <>
          {subs.active.map(renderSubtask)}
          <HomeUpcoming count={subs.upcoming.length}>{subs.upcoming.map(renderSubtask)}</HomeUpcoming>
          <HomeSnoozed tasks={subs.snoozed} onOpen={openSubtask} />
        </>
      )}
      {h.dialogs}
    </>
  );
}

/** Numbered Top Priority row. */
export function HomeRankRow({ task: t, no, ...options }: RowProps & { no: number }) {
  const h = useHomeTask(t, options);
  if (h.hidden) return null;
  const hasPath = !!(t.list?.name || h.parent);
  return (
    <>
      <div className="op-rk op-host op-pl hr-fade" data-live={h.live} data-fresh={h.fresh} data-open={!!h.panel} data-fading={h.fading || undefined} onTransitionEnd={h.onTransitionEnd}>
        <div className="op-rank" data-done={h.done || undefined} {...openProps(options.onOpen, t.title)}>
          <span className="t-stat op-no">{no}</span>
          <div className="op-rank-text">
            <span className="hr-line"><span className="hr-title">{t.title}</span><Marks task={t} /></span>
            <span className="op-rank-sub t-num hr-ell" title={fullPath(t)}>{h.when && <b data-late={h.late || undefined}>{h.late ? h.short : h.when}</b>}{h.when && hasPath ? ' · ' : ''}<HoverPath task={t} parent={h.parent} /></span>
          </div>
          <div className="op-rank-end">
            <span className="op-hov">
              <MoveButtons h={h} title={t.title} className="op-ic" />
              <button type="button" className="op-box" data-done={h.done} aria-label={h.completeLabel} onClick={h.toggleDone}><span><CheckIcon /></span></button>
            </span>
            <span className="op-swap t-num">{h.time || '0m'}{h.live && <span title="Timer running"> +{h.sessionTime}</span>}</span>
            <PlayButton h={h} className="op-play" clock />
            <HomeAvatar task={t} />
          </div>
        </div>
        {h.days}
      </div>
      {h.dialogs}
    </>
  );
}

const urgentText = (t: Task) => (t.priority === 'urgent' ? 'Urgent' : '');

/** Task tile inside the sliders. */
export function HomeTile({ task: t, child = false, onAcknowledge, acknowledged = false, ...options }: RowProps & { child?: boolean; onAcknowledge?: () => void; acknowledged?: boolean }) {
  const h = useHomeTask(t, options);
  if (h.hidden) return null;
  const list = [t.list?.name, h.parent].filter(Boolean).join(' › ');
  const alert = [urgentText(t), h.late ? h.short : ''].filter(Boolean).join(' · ');
  const meta = [h.late ? '' : h.when, list].filter(Boolean).join(' · ');
  return (
    <>
      <div className="tp-tile hr-fade" data-live={h.live} data-fresh={h.fresh} data-open={!!h.panel} data-child={child || undefined} data-fading={h.fading || undefined} onTransitionEnd={h.onTransitionEnd}>
        <div className="tp-row" data-done={h.done || undefined} {...openProps(options.onOpen, t.title)}>
          <button type="button" className="nw-ok" data-done={h.done} aria-label={h.completeLabel} onClick={h.toggleDone}><span><CheckIcon /></span></button>
          <div className="tp-main">
            <div className="hr-line"><span className="tp-title hr-ell">{t.title}</span><Marks task={t} /></div>
            <div className="tp-by t-num">
              <HomeAvatar task={t} size={18} />
              <span className="hr-ell" title={[t.space?.name, t.folder?.name, t.list?.name].filter(Boolean).join(' › ')}>
                {alert && <em>{alert}</em>}{alert && meta ? ' · ' : ''}{meta}
              </span>
            </div>
          </div>
          {onAcknowledge && (
            <button type="button" className="tp-review" aria-label={`${acknowledged ? 'Restore' : 'Reviewed'}: ${t.title}`} onClick={(e) => { e.stopPropagation(); onAcknowledge(); }}>
              {acknowledged ? 'Restore' : <><CheckIcon />Reviewed</>}
            </button>
          )}
          <span className="tp-log t-num">{h.time}{h.live && <span title="Timer running"> +{h.sessionTime}</span>}</span>
          <span className="tp-acts"><MoveButtons h={h} title={t.title} className="tp-act" /></span>
          <PlayButton h={h} className="tp-play" />
        </div>
        {h.days}
      </div>
      {h.dialogs}
    </>
  );
}

/** The one task the Today slider puts first. */
export function HomeDayHero({ task: t, ...options }: RowProps) {
  const h = useHomeTask(t, options);
  if (h.hidden) return null;
  const path = [t.space?.name, t.folder?.name, t.list?.name, h.parent].filter(Boolean).join(' › ');
  const alert = [urgentText(t), h.late ? h.short : ''].filter(Boolean).join(' · ');
  return (
    <>
      <section className="dy-hero hr-fade" data-live={h.live} data-fresh={h.fresh} data-fading={h.fading || undefined} onTransitionEnd={h.onTransitionEnd}>
        <div className="dy-top"><span className="dy-kick">{h.live ? 'Working on now' : 'Up next'}</span><Marks task={t} /><HomeAvatar task={t} /></div>
        <button type="button" className="dy-name t-h3" onClick={options.onOpen}>{t.title}</button>
        <p className="dy-path">
          {path}{path && <br />}
          {alert && <em>{alert}</em>}{alert && !h.late && h.when ? ' · ' : ''}{h.late ? '' : h.when}
        </p>
        <div className="dy-btns">
          <button type="button" className="dy-go" data-live={h.live} aria-label={h.timerLabel} onClick={h.toggleTimer}>
            {h.live ? <StopIcon /> : <PlayIcon />}{h.live ? 'Stop' : h.totalSecs > 0 ? 'Continue' : 'Start timer'}
            {h.time && <span className="t-num">{h.live ? h.sessionTime : h.time}<i>{h.live ? ` current · ${h.time} logged` : ' logged'}</i></span>}
          </button>
          <button type="button" className="dy-ic" title="Mark done" aria-label={h.completeLabel} onClick={h.toggleDone}><CheckIcon size={18} width={2.2} /></button>
          <button type="button" className="dy-ic" title="Move" aria-label={`Move ${t.title}`} aria-expanded={h.panel === 'move'} onClick={h.togglePanel('move')}><MoveIcon size={18} /></button>
          <button type="button" className="dy-ic" title="Snooze" aria-label={`Snooze ${t.title}`} aria-expanded={h.panel === 'snooze'} onClick={h.togglePanel('snooze')}><ClockIcon size={18} /></button>
        </div>
        {h.days}
      </section>
      {h.dialogs}
    </>
  );
}
