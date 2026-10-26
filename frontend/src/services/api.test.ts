// @vitest-environment jsdom
import axios, { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import api from "./api";
import { useAuthStore } from "../store/authStore";

function jwt(lifetimeSeconds: number) {
  const iat = Math.floor(Date.now() / 1000);
  const body = btoa(JSON.stringify({ iat, exp: iat + lifetimeSeconds })).replace(/=+$/, "");
  return `h.${body}.s`;
}

/** Fake server: answers 200 to spectators, and whatever `withToken` says to logged-in calls. */
function serve(withToken: (token: string) => number) {
  const seen: (string | null)[] = [];
  api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const auth = config.headers.get("Authorization") as string | undefined;
    seen.push(auth ?? null);
    const status = auth ? withToken(auth.replace("Bearer ", "")) : 200;
    const response = { data: { ok: status === 200 }, status, statusText: "", headers: {}, config };
    if (status === 200) return response;
    throw new AxiosError("refused", "ERR_BAD_REQUEST", config, null, response);
  };
  return seen;
}

beforeEach(() => {
  vi.restoreAllMocks();
  useAuthStore.setState({ accessToken: null, user: null, hasSession: false, isAuthenticated: false });
});

describe("public pages while logged in", () => {
  it("still load when the server refuses the login token", async () => {
    useAuthStore.getState().setSession(jwt(3600));
    vi.spyOn(axios, "post").mockResolvedValue({ data: { access: jwt(3600) } }); // refresh "works"…
    const seen = serve(() => 401); // …but every token is refused

    const res = await api.get("/tournaments/");
    expect(res.data.ok).toBe(true);
    expect(seen.at(-1)).toBeNull(); // the last try went out as a spectator
  });

  it("renews a token that is about to expire before sending it", async () => {
    const old = jwt(10);
    const fresh = jwt(3600);
    useAuthStore.getState().setSession(old);
    const refresh = vi.spyOn(axios, "post").mockResolvedValue({ data: { access: fresh } });
    const seen = serve((token) => (token === fresh ? 200 : 401));

    await api.get("/matches/feed/");
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([`Bearer ${fresh}`]);
  });
});
