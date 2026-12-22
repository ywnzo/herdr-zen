export function switchError(error) {
  const message = String(error?.message ?? error).trim();
  const reason = message.split("herdr-chat-host: ").pop().trim();
  return reason.startsWith("lsof:") ? "Could not verify the agent’s saved session." : reason.slice(0, 240);
}

export function switchTarget(focus, panes, terminals) {
  if (!focus) return null;
  const terminal = terminals.find(item => item.address === focus.terminal);
  if (terminal?.labels?.["herdr-chat.zen-tui"]) return { kind: "return", terminal: terminal.address };
  if (terminal?.labels?.["herdr-chat.tui"]) return null;
  if (panes.some(pane => pane.pane === focus.pane && pane.mod === "herdr-zen-chat")) {
    return { kind: "chat", pane: focus.pane };
  }
  return focus.terminal ? { kind: "terminal", terminal: focus.terminal } : null;
}

// Pin clicks to the rendered pane, not whatever is focused when the command arrives.
export function paneSelector(focus, panes, terminals) {
  const pane = panes.find(item => item.pane === focus?.pane);
  if (!pane) return null;
  if (pane.mod === "herdr-zen-chat") {
    return { mode: "chat", command: `herdr-zen-chat.zen-terminal:${pane.pane}` };
  }
  const t = terminals.find(item => item.address === pane.terminal);
  if (!t || t.state !== "live" || t.address.includes("/")) return null;
  if (t.labels?.["herdr-chat.zen-tui"]) {
    return { mode: "terminal", linked: true, command: `herdr-zen-chat-switch.return:${t.address}` };
  }
  if (t.parent || t.labels?.["herdr-chat.chat"] || t.labels?.["herdr-chat.tui"]) return null;
  const agents = ["pi", "claude", "claude-code", "codex"];
  if (![t.program?.key, t.app, t.status?.app, t.report?.app, t.agent].some(key => agents.includes(key))) return null;
  return { mode: "terminal", command: canReturn(t) ? `herdr-zen-chat-switch.continue:${t.address}` : null };
}

export function canReturn(terminal) {
  const status = typeof terminal?.status === "string" ? terminal.status : terminal?.status?.state;
  return terminal?.state === "live" && (status === "idle" || status === "done");
}

// Recheck the current plan on every timer tick. Never retry a kill while
// work is active or while the terminal is visible again.
export async function finishReturn(pending, address, plan, hc, now = Date.now()) {
  if (!plan) return pending.delete(address);
  const entry = pending.get(address);
  if (!entry || plan.pane || !plan.owner || !plan.ready || now < entry.retryAt) return;
  entry.retryAt = now + 5000;
  const result = await hc(["kill", address]);
  if (result.code !== 0) throw new Error("Could not close the idle terminal. Retrying in five seconds.");
  pending.delete(address);
}

export function planReturn(terminal, panes, restoredSlot) {
  const labels = terminal?.labels;
  if (!labels?.["herdr-chat.zen-tui"] || terminal.state !== "live") return null;
  const pane = panes.find(item => item.terminal === terminal.address) ?? null;
  const ownerId = restoredSlot ?? labels["herdr-chat.zen-owner"];
  const tab = pane?.tab ?? labels["herdr.tab"];
  const owners = panes.filter(item => item.mod === "herdr-zen-chat"
    && (ownerId ? item.pane === ownerId : item.tab === tab));
  return { owner: owners.length === 1 ? owners[0] : null, pane, ready: canReturn(terminal) };
}
