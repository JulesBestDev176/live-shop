import { afterNextRender, DestroyRef, inject } from '@angular/core';

/**
 * Runs `work` now, then `milliseconds` after each end, until the page is left. Sleeps while
 * the page is hidden, and catches up as soon as the person comes back, for example from Wave.
 */
export function poll(milliseconds: number, work: () => Promise<unknown>): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let stopped = false;

  const tick = async () => {
    clearTimeout(timer);
    if (running || stopped) return;
    running = true;
    try {
      if (!document.hidden) await work();
    } finally {
      running = false;
      if (!stopped) timer = setTimeout(() => void tick(), milliseconds);
    }
  };
  const wake = () => {
    if (!document.hidden) void tick();
  };

  document.addEventListener('visibilitychange', wake);
  inject(DestroyRef).onDestroy(() => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', wake);
  });
  // After the first render, when the inputs from the route are set.
  afterNextRender(() => void tick());
}
