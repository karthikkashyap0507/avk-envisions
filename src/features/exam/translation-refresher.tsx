'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';

const FAST_MS = 4_000;
const SLOW_MS = 30_000;
const STALL_MS = 4 * 60_000;

/**
 * Re-renders a server page while its Kannada is still arriving.
 *
 * The result page reads translations on the server; this asks for a fresh
 * render every few seconds while any are pending, so questions switch to
 * Kannada as the engine finishes them. After a few minutes of no progress it
 * slows to twice a minute, and waits while the tab is hidden - but it never
 * stops: a long solution on the capped server can take minutes, and stopping
 * left the rest of the page in English even after it was ready.
 */
export function TranslationRefresher({ pending, stamp }: { pending: number; stamp: number }) {
  const router = useRouter();
  const progress = React.useRef({ pending, at: Date.now() });

  // `stamp` changes on every server render, so each refresh re-arms the timer
  // even when the pending count has not moved.
  React.useEffect(() => {
    if (pending < progress.current.pending) progress.current = { pending, at: Date.now() };
    if (pending <= 0) return;
    const stalled = Date.now() - progress.current.at > STALL_MS;
    let timer: number;
    const tick = () => {
      if (document.hidden) timer = window.setTimeout(tick, SLOW_MS);
      else router.refresh();
    };
    timer = window.setTimeout(tick, stalled ? SLOW_MS : FAST_MS);
    return () => window.clearTimeout(timer);
  }, [pending, stamp, router]);

  return null;
}
