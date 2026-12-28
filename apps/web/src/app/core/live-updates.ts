import { afterNextRender, DestroyRef, inject } from '@angular/core';
import type { Catalog } from './models';

type Message = { type: 'ready' | 'changed' | 'alive' } | { type: 'catalog'; catalog: Catalog };

export interface LiveUpdates {
  /** What to follow: `slug=…`, `order=…` or `seller`. */
  follow: () => string;
  /** Reads the current state. Runs at the start, at each change and after each network cut. */
  refresh: () => Promise<unknown>;
  /** Takes a state that came with the message, instead of reading it again. */
  receive?: (catalog: Catalog) => void;
}

/** With the socket this only catches what it could miss. Without it, this is what keeps selling. */
const CHECK_CONNECTED_MS = 30_000;
const CHECK_CUT_MS = 5_000;
/** The server says something every 20 seconds. */
const SILENCE_MS = 45_000;
const LONGEST_RETRY_MS = 15_000;

/**
 * Keeps a page up to date through a WebSocket until the page is left. A live often runs on 4G:
 * the socket reopens by itself, the state is read again, and if the socket cannot open at all
 * the page still refreshes every few seconds.
 */
export function liveUpdates({ follow, refresh, receive }: LiveUpdates): void {
  let socket: WebSocket | null = null;
  let ready = false;
  let refused = false;
  let stopped = false;
  let attempts = 0;
  let heardAt = 0;
  let refreshing = false;
  let again = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let checkTimer: ReturnType<typeof setTimeout> | undefined;

  const update = async () => {
    // A change during a read asks for one more read, never several at once.
    if (refreshing) {
      again = true;
      return;
    }
    refreshing = true;
    try {
      do {
        again = false;
        await refresh();
      } while (again && !stopped);
    } finally {
      refreshing = false;
      check();
    }
  };

  const check = () => {
    clearTimeout(checkTimer);
    if (stopped) return;
    checkTimer = setTimeout(
      () => {
        if (document.hidden) return check();
        if (ready && Date.now() - heardAt > SILENCE_MS) reconnect();
        void update();
      },
      ready ? CHECK_CONNECTED_MS : CHECK_CUT_MS,
    );
  };

  const connect = () => {
    clearTimeout(retryTimer);
    if (stopped || refused || socket) return;
    const url = new URL(`/api/ws?${follow()}`, location.href);
    url.protocol = url.protocol.replace('http', 'ws');
    const current = new WebSocket(url);
    socket = current;
    heardAt = Date.now();
    current.onmessage = (event) => {
      heardAt = Date.now();
      const message = JSON.parse(event.data as string) as Message;
      if (message.type === 'ready') {
        ready = true;
        attempts = 0;
      }
      if (message.type === 'catalog') receive?.(message.catalog);
      else if (message.type !== 'alive') void update();
    };
    current.onclose = ({ code }) => {
      if (socket !== current) return;
      socket = null;
      ready = false;
      // Signed out or unknown: trying again would not help, and the next read says why.
      refused = code === 4403;
      check();
      if (stopped || refused) return;
      const delay = Math.min(LONGEST_RETRY_MS, 500 * 2 ** attempts++);
      // Spread out, so that all the phones do not come back in the same second.
      retryTimer = setTimeout(connect, delay * (0.5 + Math.random()));
    };
  };

  const drop = () => {
    const current = socket;
    socket = null;
    ready = false;
    current?.close();
  };
  const reconnect = () => {
    drop();
    attempts = 0;
    connect();
  };
  /** Back from Wave, from another app or from a tunnel. */
  const wake = () => {
    if (document.hidden) return;
    if (!ready || Date.now() - heardAt > SILENCE_MS) reconnect();
    void update();
  };

  document.addEventListener('visibilitychange', wake);
  window.addEventListener('online', wake);
  window.addEventListener('offline', wake);
  inject(DestroyRef).onDestroy(() => {
    stopped = true;
    clearTimeout(retryTimer);
    clearTimeout(checkTimer);
    drop();
    document.removeEventListener('visibilitychange', wake);
    window.removeEventListener('online', wake);
    window.removeEventListener('offline', wake);
  });
  // After the first render, when the inputs from the route are set.
  afterNextRender(() => {
    connect();
    void update();
  });
}
