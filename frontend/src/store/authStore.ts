import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { User } from "../types";

/**
 * Only the user profile and a "has a session" flag are saved in the browser.
 * The access token lives in memory; the refresh token is an httpOnly cookie the
 * page can't read, so an injected script can't steal a long-lived login.
 *
 * A saved session counts as logged in straight away — even with no connection —
 * and only an explicit "session expired" answer from the server ends it.
 */
interface AuthState {
  accessToken: string | null;
  user: User | null;
  hasSession: boolean;
  isAuthenticated: boolean;
  setSession: (access: string, user?: User | null) => void;
  setAccessToken: (access: string) => void;
  setUser: (user: User) => void;
  clear: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      accessToken: null,
      user: null,
      hasSession: false,
      isAuthenticated: false,
      setSession: (access, user = null) =>
        set((s) => ({ accessToken: access, user: user ?? s.user, hasSession: true, isAuthenticated: true })),
      setAccessToken: (access) => set({ accessToken: access, hasSession: true, isAuthenticated: true }),
      setUser: (user) => set({ user }),
      clear: () => set({ accessToken: null, user: null, hasSession: false, isAuthenticated: false }),
    }),
    {
      name: "gully-cricket-auth",
      version: 2,
      partialize: (s) => ({ user: s.user, hasSession: s.hasSession }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<AuthState>;
        return { ...current, ...p, isAuthenticated: !!p.hasSession };
      },
      // Older versions stored tokens here; drop them.
      migrate: (persisted) => {
        const old = persisted as { user?: User | null; isAuthenticated?: boolean } | undefined;
        return { user: old?.user ?? null, hasSession: !!old?.isAuthenticated };
      },
    }
  )
);
