import axios, { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { useAuthStore } from "../store/authStore";
import { RECONNECT_GRACE_MS, isNetworkLike, retryDelay, useConnection, waitForRetry } from "../lib/connection";

export const API_BASE = import.meta.env.VITE_API_BASE_URL || "/api";

type Config = InternalAxiosRequestConfig & {
  _retry?: boolean;
  _anonymous?: boolean;
  _netStart?: number;
  _netTries?: number;
};

const api = axios.create({
  baseURL: API_BASE,
  headers: { "Content-Type": "application/json" },
  withCredentials: true, // sends the httpOnly refresh cookie to /api/auth/
});

// Auth calls that must never wait for, or trigger, a token refresh.
const PUBLIC_AUTH = /\/auth\/(login|register|refresh|logout|social-login|password-reset|verify-email\/$)/;

// When the current access token runs out, by this device's clock. Measured from when the
// token was first used (right after it arrived), so a wrong device clock doesn't matter.
let tokenSeen: string | null = null;
let tokenExpiresAt = 0;

function expiresSoon(token: string) {
  if (token !== tokenSeen) {
    tokenSeen = token;
    try {
      const { iat, exp } = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      tokenExpiresAt = Date.now() + (exp - iat) * 1000;
    } catch {
      tokenExpiresAt = Infinity; // unreadable: let the server decide
    }
  }
  return Date.now() > tokenExpiresAt - 30_000;
}

api.interceptors.request.use(async (config: Config) => {
  if (config._anonymous) return config;
  const auth = useAuthStore.getState();
  // Just opened the app with a saved session, or the token is about to expire: get a fresh
  // one first (briefly), so requests don't go out with a token the server will refuse.
  const stale = !auth.accessToken || expiresSoon(auth.accessToken);
  if (stale && auth.hasSession && navigator.onLine && !PUBLIC_AUTH.test(config.url ?? "")) {
    await Promise.race([refreshAccessToken(), new Promise((r) => setTimeout(r, 4000))]);
  }
  const token = useAuthStore.getState().accessToken;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// One refresh at a time: concurrent callers share the same request. The server
// reads and rotates the httpOnly refresh cookie itself.
let refreshing: Promise<string | null> | null = null;

async function doRefresh(): Promise<string | null> {
  const started = Date.now();
  for (let attempt = 0; ; attempt++) {
    const { hasSession, setAccessToken, clear } = useAuthStore.getState();
    if (!hasSession) return null;
    try {
      const res = await axios.post(`${API_BASE}/auth/refresh/`, {}, { withCredentials: true });
      setAccessToken(res.data.access);
      useConnection.getState().markOnline();
      return res.data.access as string;
    } catch (err) {
      if (!isNetworkLike(err)) {
        clear(); // the server really says the session is over
        return null;
      }
      // No connection: keep the session and keep trying for a while.
      useConnection.getState().markOffline();
      if (Date.now() - started >= RECONNECT_GRACE_MS) return null;
      await waitForRetry(retryDelay(attempt));
    }
  }
}

export function refreshAccessToken() {
  refreshing ??= doRefresh().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/** On app start: refresh the profile in the background (never blocks or logs out offline). */
export async function restoreSession() {
  const { hasSession, setUser } = useAuthStore.getState();
  if (!hasSession) return;
  try {
    setUser((await api.get("/auth/me/")).data);
  } catch {
    /* offline or expired: handled by the interceptors */
  }
}

api.interceptors.response.use(
  (response) => {
    const savedAt = Number(response.headers["x-gc-saved-at"]);
    const conn = useConnection.getState();
    if (savedAt) {
      conn.markOffline();
      conn.markSavedData(savedAt); // the service worker answered from the device cache
    } else {
      conn.markOnline();
    }
    return response;
  },
  async (error: AxiosError) => {
    const original = error.config as Config | undefined;
    if (!original) return Promise.reject(error);

    if (error.response?.status === 401 && !PUBLIC_AUTH.test(original.url ?? "")) {
      if (!original._retry) {
        original._retry = true;
        const token = await refreshAccessToken();
        if (token) {
          original.headers.Authorization = `Bearer ${token}`;
          return api(original);
        }
      }
      // Still refused: public pages (scores, tournaments) must load whatever state the
      // login is in, so read once more as a spectator. Organizer-only reads still get 401.
      if ((original.method ?? "get").toLowerCase() === "get" && !original._anonymous) {
        original._anonymous = true;
        original.headers.delete("Authorization");
        return api(original);
      }
    }

    // Reads ride out a dropped connection for up to a minute. Writes fail straight
    // away so the scoring console can save them on the device instead.
    if (isNetworkLike(error) && (original.method ?? "get").toLowerCase() === "get") {
      useConnection.getState().markOffline();
      original._netStart ??= Date.now();
      original._netTries = (original._netTries ?? 0) + 1;
      if (Date.now() - original._netStart < RECONNECT_GRACE_MS) {
        await waitForRetry(retryDelay(original._netTries - 1));
        return api(original);
      }
    } else if (!error.response) {
      useConnection.getState().markOffline();
    }
    return Promise.reject(error);
  }
);

/** Best human-readable message from a DRF error response. */
export function apiError(err: unknown, fallback = "Something went wrong. Please try again."): string {
  const e = err as AxiosError<any>;
  if (!e?.response) return e?.message === "Network Error" ? "Can't reach the server. Check your connection." : fallback;
  const data = e.response.data;
  if (!data) return fallback;
  if (typeof data === "string") return data.length < 200 ? data : fallback;
  if (data.error) return String(data.error);
  if (data.detail) return String(data.detail);
  const parts: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") parts.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(data);
  return parts.join(" ") || fallback;
}

export async function logout() {
  useAuthStore.getState().clear();
  // Don't leave this organizer's saved pages on a shared phone.
  navigator.serviceWorker?.controller?.postMessage({ type: "clear-saved-data" });
  try {
    await axios.post(`${API_BASE}/auth/logout/`, {}, { withCredentials: true });
  } catch {
    /* already logged out locally */
  }
}

/** Download a file from an authenticated endpoint. */
export async function downloadFile(url: string, filename: string) {
  const res = await api.get(url, { responseType: "blob" });
  const disposition = res.headers["content-disposition"] as string | undefined;
  const match = disposition?.match(/filename="?([^"]+)"?/);
  const href = URL.createObjectURL(res.data);
  const a = document.createElement("a");
  a.href = href;
  a.download = match?.[1] ?? filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
}

export default api;
