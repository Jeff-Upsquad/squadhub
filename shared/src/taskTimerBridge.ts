/** Live task clocks are owned by the web app, which also owns split-time logging. */
export interface CompanionTaskTimer {
  taskId: string;
  taskTitle: string;
  listId: string;
  listName?: string;
  estimateSeconds?: number;
  status: 'running' | 'paused';
  /** Wall-clock session time at sampledAt; paused time never advances. */
  elapsedSeconds: number;
  sampledAt: number;
  /** Stable across pause/resume; used to seed 30-minute reminders. */
  sessionId: string;
  /** Original start of an uninterrupted, single-task segment. */
  exclusiveSegmentStartedAt?: number;
}

export interface CompanionTimerSnapshot {
  available: boolean;
  timers: CompanionTaskTimer[];
  detachedTimers?: CompanionTaskTimer[];
  stoppedSessionIds?: string[];
}

export interface CompanionTimerCommand {
  requestId: string;
  /** `start` times a task that has no running or paused clock yet. */
  action: 'start' | 'pause' | 'resume' | 'stop' | 'pause_all';
  taskId?: string;
  sessionId?: string;
}

export interface CompanionTimerReply {
  success: boolean;
  error?: string;
}

/** Ordered snapshot of the open segment shared by all running task timers. */
export interface CompanionTimerSegment {
  startedAt: number;
  timers: Array<{ taskId: string; sessionId: string; expiresAt: number }>;
}

export interface CompanionTimerTransition {
  stopped_at: string;
  stopped_task_ids: string[];
}
