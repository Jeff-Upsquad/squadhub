/** True for the first moment after a timer starts, so the yellow only sweeps in
 *  then: not on page load, and not when a running row is drawn again. */
export function justStarted(startedAt: number | null | undefined): boolean {
  return startedAt != null && Date.now() - startedAt < 1200;
}
