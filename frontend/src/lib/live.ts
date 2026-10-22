import { useEffect, useRef, useState } from "react";
import { RECONNECTED_EVENT, RECONNECT_GRACE_MS, useConnection } from "./connection";

type Kind = "match" | "tournament";

function socketUrl(kind: Kind, id: string) {
  const explicit = import.meta.env.VITE_WS_BASE_URL as string | undefined;
  const base = explicit || `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}`;
  return `${base}/ws/${kind === "match" ? "matches" : "tournaments"}/${id}/`;
}

/**
 * Calls `onUpdate` whenever the match/tournament changes on the server.
 *
 * Uses a WebSocket push; while the socket is down it falls back to calling
 * `onUpdate` every `fallbackMs`. Also refreshes when the tab becomes visible.
 * After a drop it retries every 2 seconds for the first minute, and reconnects
 * the moment the browser says the internet is back (then re-syncs the page).
 */
export function useLiveUpdates(
  kind: Kind,
  id: string | undefined,
  onUpdate: () => void,
  { enabled = true, fallbackMs = 15000 }: { enabled?: boolean; fallbackMs?: number } = {}
) {
  const [connected, setConnected] = useState(false);
  const cb = useRef(onUpdate);
  cb.current = onUpdate;

  useEffect(() => {
    if (!id || !enabled) return;
    let ws: WebSocket | null = null;
    let closed = false;
    let retry = 0;
    let droppedAt: number | null = null;
    let reconnectTimer: number | undefined;
    let debounce: number | undefined;
    let ping: number | undefined;

    const fire = () => {
      window.clearTimeout(debounce);
      debounce = window.setTimeout(() => cb.current(), 250);
    };

    const connect = () => {
      if (closed) return;
      try {
        ws = new WebSocket(socketUrl(kind, id));
      } catch {
        scheduleReconnect();
        return;
      }
      ws.onopen = () => {
        retry = 0;
        droppedAt = null;
        useConnection.getState().markOnline(); // the server is reachable again
        setConnected(true);
        fire(); // catch anything missed while disconnected
        ping = window.setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send('{"type":"ping"}'), 25000);
      };
      ws.onmessage = (e) => {
        try {
          if (JSON.parse(e.data).type === "update") fire();
        } catch {
          /* ignore */
        }
      };
      ws.onclose = () => {
        setConnected(false);
        window.clearInterval(ping);
        scheduleReconnect();
      };
      ws.onerror = () => ws?.close();
    };

    const scheduleReconnect = () => {
      if (closed) return;
      retry += 1;
      droppedAt ??= Date.now();
      const quick = Date.now() - droppedAt < RECONNECT_GRACE_MS;
      window.clearTimeout(reconnectTimer);
      reconnectTimer = window.setTimeout(connect, quick ? 2000 : Math.min(30000, 1000 * 2 ** Math.min(retry, 5)));
    };

    const reconnectNow = () => {
      if (closed) return;
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        fire(); // socket survived; still catch up on anything missed
        return;
      }
      window.clearTimeout(reconnectTimer);
      retry = 0;
      connect();
    };

    const fallback = window.setInterval(() => {
      if (!ws || ws.readyState !== WebSocket.OPEN) cb.current();
    }, fallbackMs);

    const onVisible = () => {
      if (document.visibilityState === "visible") fire();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", reconnectNow);
    window.addEventListener(RECONNECTED_EVENT, reconnectNow);
    connect();

    return () => {
      closed = true;
      window.clearTimeout(reconnectTimer);
      window.clearTimeout(debounce);
      window.clearInterval(ping);
      window.clearInterval(fallback);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", reconnectNow);
      window.removeEventListener(RECONNECTED_EVENT, reconnectNow);
      ws?.close();
    };
  }, [kind, id, enabled, fallbackMs]);

  return { connected };
}
