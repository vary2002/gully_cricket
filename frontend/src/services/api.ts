import axios, { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { useAuthStore } from "../store/authStore";

export const API_BASE = import.meta.env.VITE_API_BASE_URL || "/api";

const api = axios.create({
  baseURL: API_BASE,
  headers: { "Content-Type": "application/json" },
  withCredentials: true, // sends the httpOnly refresh cookie to /api/auth/
});

api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().accessToken;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// One refresh at a time: concurrent 401s share the same request. The server
// reads and rotates the httpOnly refresh cookie itself.
let refreshing: Promise<string | null> | null = null;

async function doRefresh(): Promise<string | null> {
  const { hasSession, setAccessToken, clear } = useAuthStore.getState();
  if (!hasSession) return null;
  try {
    const res = await axios.post(`${API_BASE}/auth/refresh/`, {}, { withCredentials: true });
    setAccessToken(res.data.access);
    return res.data.access as string;
  } catch (err) {
    // Only a real "session expired" logs you out; a network blip keeps the session.
    if ((err as AxiosError).response) clear();
    return null;
  }
}

export function refreshAccessToken() {
  refreshing ??= doRefresh().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/** On app start: swap the refresh cookie for an access token and reload the profile. */
export async function restoreSession() {
  const { hasSession, setReady, setUser } = useAuthStore.getState();
  if (hasSession && (await refreshAccessToken())) {
    try {
      setUser((await api.get("/auth/me/")).data);
    } catch {
      /* profile refresh is best-effort */
    }
  }
  setReady();
}

// Auth calls that must never trigger a token refresh/retry.
const PUBLIC_AUTH = /\/auth\/(login|register|refresh|logout|social-login|password-reset)/;

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const original = error.config as (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined;
    if (error.response?.status === 401 && original && !original._retry && !PUBLIC_AUTH.test(original.url ?? "")) {
      original._retry = true;
      const token = await refreshAccessToken();
      if (token) {
        original.headers.Authorization = `Bearer ${token}`;
        return api(original);
      }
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
