const QUEUE_LIMIT = 40;
export const QUEUE_KEY = "herdr-zen-quiet.finished";

export function completionNotice(notice, enabled) {
  const { action, level, title } = notice;
  const terminal = action?.args?.terminal;
  if (!enabled || (level && level !== "success" && level !== "info")
    || !/\sfinished$/i.test(title ?? "") || !["agent.focus", "pane.focus"].includes(action?.name)
    || typeof terminal !== "string" || !terminal) return null;
  return { terminal, title };
}

export function routeNotice(notice, options) {
  const silent = options.zen_quiet_toasts === true;
  const completion = completionNotice(notice, silent || options.zen_quiet === true);
  return { completion, showToast: !silent && !completion };
}

export function enqueueCompletion(queue, entry) {
  return [entry, ...queue.filter(item => item.terminal !== entry.terminal)].slice(0, QUEUE_LIMIT);
}

export function finishedEntries(queue, agents) {
  const queued = new Set(queue.map(row => row.terminal));
  return [...queue, ...agents.filter(agent => agent.status === "done" && !agent.focused && !queued.has(agent.address))
    .map(agent => ({ terminal: agent.address, title: agent.pane_name || agent.title || agent.program?.name || "Finished session" }))];
}
