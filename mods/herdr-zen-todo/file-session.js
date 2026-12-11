export const TODO_FILE_LIMIT = 250_000;

// Reads can overlap a save or a newer refresh. Only the newest operation may
// publish a snapshot. Mutations use the exact bytes seen by the UI as CAS input.
export class TodoFile {
  constructor(path, read, write) {
    this.path = path;
    this.read = read;
    this.write = write;
    this.state = "loading";
    this.raw = undefined;
    this.revision = 0;
  }

  async refresh() {
    if (this.saving) return false;
    const revision = ++this.revision;
    let next, state;
    try { next = (await this.read(this.path)) ?? null; state = "ready"; }
    catch { state = "unavailable"; }
    if (revision !== this.revision) return false;
    const changed = this.state !== state || (state === "ready" && this.raw !== next);
    this.state = state;
    if (state === "ready") this.raw = next;
    return changed;
  }

  async save(expected, transform) {
    if (!this.write || this.state !== "ready" || this.saving) return "unavailable";
    if (this.raw !== expected) return "conflict";
    if (typeof expected === "string" && expected.length > TODO_FILE_LIMIT) return "too-large";
    const next = transform(expected);
    if (next === null) return "invalid";
    if (next.length > TODO_FILE_LIMIT) return "too-large";
    if (next === expected) return "saved";
    this.saving = true;
    this.revision++;
    try {
      await this.write(this.path, next, expected);
      this.raw = next;
      return "saved";
    } catch { /* The native writer rejects a stale or inaccessible file. */ }
    finally { this.saving = false; }
    await this.refresh();
    return this.state === "ready" && this.raw !== expected ? "conflict" : "unavailable";
  }
}

const absolute = path => typeof path === "string" && /^(?:\/|[a-z]:[\\/]|\\\\)/i.test(path) && !/[\r\n\0]/.test(path);
const cleanPath = path => path.replace(/[\\/]+$/, "");

export function todoFileSelection(path) {
  return absolute(path) && /[\\/]TODO\.md$/.test(path) ? path : null;
}

export function todoPath(folder, gitRoot) {
  if (!absolute(folder)) return null;
  if (gitRoot != null && !absolute(gitRoot)) return null;
  const root = cleanPath(gitRoot ?? folder);
  if (!root) return null;
  if (gitRoot) {
    const windows = /^[a-z]:|^\\\\/i.test(folder);
    const key = value => {
      const normalized = cleanPath(value).replace(/\\/g, "/");
      return windows ? normalized.toLowerCase() : normalized;
    };
    if (key(folder) !== key(root) && !key(folder).startsWith(`${key(root)}/`)) return null;
  }
  return `${root}/TODO.md`;
}
