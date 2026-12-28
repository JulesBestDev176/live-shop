import { DestroyRef, effect, inject, type Signal } from '@angular/core';

/** Keeps the screen on while `needed`, for the phone that follows the sales during a live. */
export function keepAwake(needed: Signal<boolean>): void {
  let lock: WakeLockSentinel | null = null;
  const release = () => {
    void lock?.release();
    lock = null;
  };
  // The system releases the lock whenever the page is hidden.
  const wake = async () => {
    if (!needed() || document.hidden) return;
    try {
      const next = await navigator.wakeLock.request('screen');
      release();
      lock = next;
      if (!needed()) release();
    } catch {
      // Not supported, or battery saver: the page works the same.
    }
  };
  const onVisible = () => void wake();
  document.addEventListener('visibilitychange', onVisible);
  effect(() => (needed() ? void wake() : release()));
  inject(DestroyRef).onDestroy(() => {
    document.removeEventListener('visibilitychange', onVisible);
    release();
  });
}
