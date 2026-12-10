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

export function canReturn(terminal) {
  const status = typeof terminal?.status === "string" ? terminal.status : terminal?.status?.state;
  return terminal?.state === "live" && (status === "idle" || status === "done");
}

export function planReturn(terminal, panes) {
  const labels = terminal?.labels;
  if (!labels?.["herdr-chat.zen-tui"] || terminal.state !== "live") return null;
  const pane = panes.find(item => item.terminal === terminal.address) ?? null;
  const ownerId = labels["herdr-chat.zen-owner"];
  const tab = pane?.tab ?? labels["herdr.tab"];
  const owners = panes.filter(item => item.mod === "herdr-zen-chat"
    && (ownerId ? item.pane === ownerId : item.tab === tab));
  return { owner: owners.length === 1 ? owners[0] : null, pane, ready: canReturn(terminal) };
}
