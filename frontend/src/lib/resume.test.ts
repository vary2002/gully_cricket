import { beforeEach, describe, expect, it, vi } from "vitest";
import { RESUME_WINDOW_MS, clearInterrupted, markInterrupted, rememberLocation, takeResumeTarget } from "./resume";

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
});

describe("resume after a dropped connection", () => {
  it("reopens the last page when the app starts at an entry page", () => {
    rememberLocation("/matches/abc/live", 1000);
    markInterrupted(2000);
    expect(takeResumeTarget("/", 3000)).toBe("/matches/abc/live");
    expect(takeResumeTarget("/", 3000)).toBeNull(); // only once
  });

  it("does nothing if the connection came back while the page was open", () => {
    rememberLocation("/t/xyz?tab=table", 1000);
    markInterrupted(2000);
    clearInterrupted();
    expect(takeResumeTarget("/", 3000)).toBeNull();
  });

  it("does not hijack a deep link or an old interruption", () => {
    rememberLocation("/m/1", 1000);
    markInterrupted(2000);
    expect(takeResumeTarget("/t/other", 3000)).toBeNull();

    rememberLocation("/m/1", 1000);
    markInterrupted(2000);
    expect(takeResumeTarget("/", 2000 + RESUME_WINDOW_MS + 1)).toBeNull();
  });

  it("never resumes into auth pages", () => {
    rememberLocation("/m/1", 1000);
    rememberLocation("/login?next=/x", 1500);
    markInterrupted(2000);
    expect(takeResumeTarget("/dashboard", 3000)).toBe("/m/1");
  });
});
