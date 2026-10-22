// Shared connection state: are we online, and is the page showing saved (cached) data?
//
// When the connection drops we keep retrying for RECONNECT_GRACE_MS before giving up on a
// request, and never log anyone out because of a network problem.

import { create } from "zustand";

export const RECONNECT_GRACE_MS = 60_000;
export const RECONNECTED_EVENT = "gc:reconnected";

interface ConnectionState {
  online: boolean;
  offlineSince: number | null;
  /** Set when the page is showing data the service worker saved earlier (epoch ms). */
  savedDataFrom: number | null;
  markOffline: () => void;
  markOnline: () => void;
  markSavedData: (at: number) => void;
}

export const useConnection = create<ConnectionState>()((set, get) => ({
  online: typeof navigator === "undefined" ? true : navigator.onLine,
  offlineSince: null,
  savedDataFrom: null,
  markOffline: () => {
    if (!get().online) return;
    set({ online: false, offlineSince: Date.now() });
  },
  markOnline: () => {
    const wasOffline = !get().online;
    set({ online: true, offlineSince: null, savedDataFrom: null });
    if (wasOffline && typeof window !== "undefined") window.dispatchEvent(new Event(RECONNECTED_EVENT));
  },
  markSavedData: (at) => set({ savedDataFrom: at }),
}));

/** Delay before retry number `attempt` (0-based): quick at first, then every 5 seconds. */
export function retryDelay(attempt: number) {
  return [1000, 2000, 3000, 5000][attempt] ?? 5000;
}

/** Resolves after `ms`, or straight away if the browser reports it is back online. */
export function waitForRetry(ms: number) {
  return new Promise<void>((resolve) => {
    const done = () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", done);
      resolve();
    };
    const timer = window.setTimeout(done, ms);
    window.addEventListener("online", done);
  });
}

/** No answer at all, or a gateway saying the backend is unreachable. */
export function isNetworkLike(err: unknown) {
  const e = err as { response?: { status?: number } };
  if (!e?.response) return true;
  return [502, 503, 504].includes(e.response.status ?? 0);
}

/** Wire the browser's own online/offline events into the store (call once). */
export function watchBrowserConnection() {
  window.addEventListener("offline", () => useConnection.getState().markOffline());
  window.addEventListener("online", () => useConnection.getState().markOnline());
}
