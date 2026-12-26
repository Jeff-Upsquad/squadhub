import { supabaseAdmin } from '../supabase';

export function startTimerCron(): void {
  async function tick(): Promise<void> {
    try {
      const { error } = await supabaseAdmin.rpc('process_mode_timers');
      if (error) throw error;
    } catch (error) {
      console.error('[Timer Cron] Timer check failed:', error);
    } finally {
      setTimeout(tick, 15_000);
    }
  }

  void tick();
}
