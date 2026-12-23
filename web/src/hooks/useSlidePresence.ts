import { useEffect, useState } from 'react';

/** Slightly longer than --slide-time in globals.css, so the slide always finishes. */
const SLIDE_OUT_MS = 300;

/**
 * Keeps a slider mounted while it slides out. Pass what the slider shows (or
 * null when closed): `shown` holds the last value until the slide ends, and
 * `closing` goes on the `.slide-root` wrapper as `data-closing`.
 */
export function useSlidePresence<T>(value: T | null | undefined): { shown: T | null; closing: boolean } {
  const [kept, setKept] = useState<T | null>(value ?? null);
  if (value != null && !Object.is(value, kept)) setKept(value);
  const closing = value == null && kept != null;

  useEffect(() => {
    if (!closing) return undefined;
    const id = window.setTimeout(() => setKept(null), SLIDE_OUT_MS);
    return () => window.clearTimeout(id);
  }, [closing]);

  return { shown: value ?? kept, closing };
}
