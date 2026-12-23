// Runs in Zen's generated Chat host, never in the stock installation.
import fs from "node:fs";

export function verifiedFile(path) {
  if (!path?.startsWith("/") || !path.endsWith(".jsonl")) return null;
  let fd;
  try {
    fd = fs.openSync(path, fs.constants.O_NOFOLLOW | fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || !st.size || st.uid !== process.getuid()) return null;
    const buf = Buffer.alloc(65536);
    const first = buf.toString("utf8", 0, fs.readSync(fd, buf)).split("\n")[0];
    const record = JSON.parse(first);
    if (!record?.type) return null;
    return [st.dev, st.ino, first].join(":");
  } catch { return null; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

function children(pid) {
  const dir = `/proc/${pid}/task`;
  return fs.readdirSync(dir).flatMap(id =>
    fs.readFileSync(`${dir}/${id}/children`, "utf8").trim().split(/\s+/).filter(Boolean));
}

// These private stdio clients are started by Pi, in independent sessions.
// Never signal them. Refuse browser descendants, shells or unknown helpers.
function detachedClient(pid) {
  const dir = `/proc/${pid}`;
  const stat = fs.readFileSync(dir + "/stat", "utf8").split(") ").pop().split(" ");
  if (stat[3] !== pid || !/^(socket|pipe):/.test(fs.readlinkSync(dir + "/fd/0"))) return false;
  const [cmd, script, mode] = fs.readFileSync(dir + "/cmdline", "utf8").split("\0");
  const kids = children(pid);
  if (/^npm exec chrome-devtools-mcp@[\d.]+ /.test(cmd)) {
    return kids.length === 1 && !children(kids[0]).length
      && fs.readFileSync(`/proc/${kids[0]}/cmdline`, "utf8").split("\0")[0] === "chrome-devtools-mcp";
  }
  return !kids.length && mode === "mcp" && /\/python3?$/.test(cmd)
    && /\/(pi-brave-control\/bridge\.py|bin\/beam)$/.test(script);
}

export function childFree(pid, provider) {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    return children(pid).every(child => provider === "pi" && detachedClient(child));
  } catch { return false; }
}

// Preflight only: a legacy Chat host cannot run zen_sleep itself.
export function legacyReady(pid, provider, file) {
  if (!verifiedFile(file)) return false;
  const agents = children(pid).filter(id =>
    fs.readFileSync("/proc/" + id + "/comm", "utf8").trim() !== "hc");
  return agents.length === 1 && childFree(Number(agents[0]), provider);
}

export function hostQuiet(h, file) {
  const s = h.state;
  return !!file && file === h.lockedFile && file === s.sessionFile && ["pi", "claude", "codex"].includes(s.provider)
    && s.phase === "idle" && h.adapter.alive && !h.busy && !h.stopping && !h.expectRun
    && !h.held.length && !h.heldSending && !h.unconfirmed.size && !s.historyPending
    && !s.dialog && !s.dialogsPending && !s.editorText && !s.handoff
    && !s.queue?.steering?.length && !s.queue?.followUp?.length;
}

// Serialize the transition against requests from other clients (including mobile).
export async function zenOperation(h, name, args) {
  if (h.zenTransition) throw new Error("Chat is changing power state. Try again.");
  if (name === "zen_sleep") {
    const file = args.sessionFile;
    const identity = hostQuiet(h, file) && !h.zenRequests && verifiedFile(file);
    if (!hostQuiet(h, file) || h.zenRequests) throw new Error("Chat still has pending work.");
    if (!identity) throw new Error("Could not verify the saved session file.");
    if (!childFree(h.adapter.proc?.pid, h.state.provider)) throw new Error("Agent has child processes or an unknown process tree.");
    h.zenTransition = true;
    try {
      await h.stopAgent();
      h.zenIdentity = identity;
      h.set({ zenSleeping: true });
      return {};
    } finally { h.zenTransition = false; }
  }
  if (h.state.zenSleeping && name !== "shutdown") {
    if (!["zen_wake", "send", "resume"].includes(name)) throw new Error("Open this chat to wake it first.");
    if (verifiedFile(h.state.sessionFile) !== h.zenIdentity) throw new Error("Saved session missing or replaced. Restore it before waking.");
    h.zenTransition = true;
    try {
      h.set({ zenSleeping: false });
      h.start(h.state.sessionFile, { agentGuard: true });
      await h.whenReady(30000);
      if (h.state.phase !== "idle") throw new Error("Check the session before continuing.");
      if (name === "resume") return {};
    } finally { h.zenTransition = false; }
  }
  if (name === "zen_wake") return {};
  h.zenRequests = (h.zenRequests ?? 0) + 1;
  try { return await h.awakeOp(name, args); }
  finally { h.zenRequests--; }
}
