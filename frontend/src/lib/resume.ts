// Bring people back to the page they were on when the connection dropped.
//
// Every navigation is remembered on the device. If the connection is lost and the
// app is reopened at an entry page (home or dashboard) soon after, we send them back.

const LAST_KEY = "gc-last-location";
const INTERRUPTED_KEY = "gc-interrupted";
export const RESUME_WINDOW_MS = 30 * 60_000;

/** Pages that should never be "resumed" into. */
const SKIP = [/^\/login/, /^\/register/, /^\/forgot-password/, /^\/reset-password/, /^\/verify-email/];
/** Where people land when they reopen the app. Resuming only happens from these. */
const ENTRY = ["/", "/dashboard"];

interface Saved {
  path: string;
  at: number;
}

function read(key: string): Saved | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "null");
    return v && typeof v.path === "string" && typeof v.at === "number" ? v : null;
  } catch {
    return null;
  }
}

function write(key: string, value: Saved | null) {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch {
    /* storage blocked: resuming is a convenience only */
  }
}

export function rememberLocation(path: string, now = Date.now()) {
  if (SKIP.some((re) => re.test(path))) return;
  write(LAST_KEY, { path, at: now });
}

/** Connection lost: if the app gets closed now, reopen it on the current page. */
export function markInterrupted(now = Date.now()) {
  const last = read(LAST_KEY);
  if (last) write(INTERRUPTED_KEY, { path: last.path, at: now });
}

/** Connection came back while the page was still open: nothing to resume. */
export function clearInterrupted() {
  write(INTERRUPTED_KEY, null);
}

/** Path to send the user back to on startup, if any (also clears the marker). */
export function takeResumeTarget(currentPath: string, now = Date.now()): string | null {
  const saved = read(INTERRUPTED_KEY);
  write(INTERRUPTED_KEY, null);
  if (!saved || now - saved.at > RESUME_WINDOW_MS) return null;
  if (!ENTRY.includes(currentPath) || saved.path === currentPath) return null;
  if (!saved.path.startsWith("/") || saved.path.startsWith("//")) return null;
  return saved.path;
}
