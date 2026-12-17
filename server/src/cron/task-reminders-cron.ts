import { supabaseAdmin } from '../supabase';

/** The database locks due tasks and inserts the inbox rows atomically. */
export function startTaskRemindersCron() {
  let running = false;
  const sweep = async () => {
    if (running) return;
    running = true;
    try {
      const jobs = ['deliver_due_task_reminders', 'deliver_due_snooze_notifications'] as const;
      const results = await Promise.allSettled(jobs.map(async (job) => {
        const { error } = await supabaseAdmin.rpc(job);
        if (error) throw error;
      }));
      results.forEach((result, index) => {
        if (result.status === 'rejected') console.error(`[Task reminders] ${jobs[index]} failed:`, result.reason);
      });
    } catch (err) {
      console.error('[Task reminders] delivery failed:', err);
    } finally { running = false; }
  };
  void sweep();
  setInterval(() => void sweep(), 5_000);
}
