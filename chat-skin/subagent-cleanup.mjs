import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { childFree, hostQuiet, verifiedFile } from "./host-sleep.mjs";

const grace = 5 * 60_000;

export function eligibleChild(terms, layout, address, pid, chat, now) {
  const t = terms.find(row => row.address === address);
  if (!t || !/^t[a-z0-9]+$/.test(address) || !/^c-[a-f0-9]{8}$/.test(chat) ||
      t.pid !== pid || t.template !== "pi-chat" || t.state !== "live" ||
      !t.parent || t.parent === address || t.keep !== false || t.rm !== false ||
      t.die_with_parent !== true || t.reported !== true ||
      t.labels?.["herdr-chat.role"] !== "subagent" || t.labels["herdr-chat.chat"] !== chat ||
      t.labels["herdr-chat.provider"] !== "pi" || t.status?.app !== "pi" || t.status.state !== "done" ||
      !Number.isSafeInteger(t.turn) || t.turn < 1 || !Number.isSafeInteger(t.news) || t.news < 1 || t.seen !== t.news ||
      !Number.isSafeInteger(t.status_ms) || !Number.isSafeInteger(t.seen_ms) ||
      t.seen_ms < t.status_ms || now - t.seen_ms < grace ||
      !terms.some(row => row.address === t.parent && row.state === "live") ||
      terms.some(row => row.parent === address && row.state === "live")) return false;
  function protectedPane(node) {
    return !node || node.content?.terminal === address || node.content?.props?.chat === chat ||
      !!node.children?.some(protectedPane);
  }
  return !!layout?.spaces?.length && layout.spaces.every(s =>
    Array.isArray(s.tabs) && s.tabs.every(tab => !protectedPane(tab.root)));
}

export function quietChild(h, clients) {
  return clients === 0 && !h.runActive && !h.zenRequests && !h.zenTransition &&
    !h.dialogs.length && h.state.provider === "pi" && hostQuiet(h, h.state.sessionFile);
}

// Only the "run" entrypoint installs this timer. No cross-terminal kill or
// renderer dependency. The last check and request fence share one JS turn.
export function watchChild(h, server, address, chat, exit) {
  const session = process.env.HC_SESSION || "default";
  if (!address || !/^[a-zA-Z0-9_-]+$/.test(session)) return;
  const dir = path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local/state"),
    "herdr-core", session);
  const read = name => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
  const timer = setInterval(() => {
    try {
      if (!quietChild(h, server.clients.size)) return;
      const terms = Object.values(read("terminals.json").terminals);
      if (!eligibleChild(terms, read("docs.json")["herdr-app"].value, address, process.pid, chat, Date.now()) ||
          !verifiedFile(h.state.sessionFile) || !childFree(h.adapter.proc?.pid, "pi")) return;
      h.zenTransition = true;
      clearInterval(timer);
      void exit(0);
    } catch { /* Missing or changing Core state: leave the child alone. */ }
  }, 30_000);
  timer.unref();
}
