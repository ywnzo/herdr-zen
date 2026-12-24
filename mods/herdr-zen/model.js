// agents() folds Core errors into blocked; terminals() retains the reason.
export function sessionStatusLabel(status, raw) {
  if (status === "blocked" && raw === "error") return "Error";
  if (status === "blocked" && raw === "blocked") return "Needs you";
  return { blocked: "Needs attention", done: "Finished", working: "Working", idle: "Idle" }[status];
}

const ATTENTION = { blocked: 0, done: 1, working: 2 };

export function sidebarRootActions(hasUndo) {
  return [
    { id: "new-project", label: "New project" },
    { id: "new-folder", label: "New folder…" },
    { id: "reopen-project", label: "Reopen agent project…" },
    ...(hasUndo ? [{ id: "undo-move", label: "Undo project move", section: "history" }] : []),
  ];
}

export function launcherSummary(attention, sessions) {
  const blocked = attention.filter(agent => agent.status === "blocked").length;
  const done = attention.filter(agent => agent.status === "done").length;
  const working = sessions.filter(session => session.status === "working").length;
  const idle = sessions.filter(session => session.status === "idle" || (session.status === "done" && session.focused)).length;
  const status = blocked ? "blocked" : done ? "done" : working ? "working" : "idle";
  return { status, blocked, done, working, idle };
}

// During terminal handoff GPUI reports both the TUI and its parked Chat host.
export function visibleSessions(agents, terminals) {
  const labels = new Map(terminals.map(t => [t.address, t.labels]));
  const linked = new Map();
  for (const agent of agents) {
    const chat = labels.get(agent.address)?.["herdr-chat.zen-tui"];
    if (chat && agent.tab && agent.space) linked.set(chat, agent);
  }
  return agents.filter(agent => {
    const host = labels.get(agent.address);
    if (!["host", "zen-host"].includes(host?.["herdr-chat.role"])) return true;
    const tui = linked.get(host["herdr-chat.chat"]);
    return !tui || tui.space !== agent.space || tui.tab !== agent.tab;
  });
}

export function sidebarModel(spaces, agents, showIdle) {
  const attention = agents.filter(agent => Object.hasOwn(ATTENTION, agent.status)
      && !(agent.status === "done" && agent.focused))
    .sort((a, b) => ATTENTION[a.status] - ATTENTION[b.status] || b.seq - a.seq);
  const attentionIds = new Set(attention.filter(agent => agent.status !== "working").map(agent => agent.address));
  const bySpace = new Map();
  for (const agent of agents) {
    const group = bySpace.get(agent.space) ?? [];
    group.push(agent);
    bySpace.set(agent.space, group);
  }

  const projects = spaces.map(space => {
    const group = bySpace.get(space.id) ?? [];
    const working = group.filter(agent => agent.status === "working").length;
    const available = group.filter(agent => !attentionIds.has(agent.address));
    const passesFilter = agent => agent.focused || agent.status !== "idle" || showIdle;
    const visible = space.active ? available.filter(passesFilter)
      .sort((a, b) => Number(b.focused) - Number(a.focused) || Number(a.status === "idle") - Number(b.status === "idle")) : [];
    const hiddenWorking = working - visible.filter(agent => agent.status === "working").length;
    return { space, working, visible, hiddenWorking, hiddenIdle: space.active ? available.length - visible.length : 0 };
  });

  const order = [...new Set([...attention, ...projects.flatMap(project => project.visible), ...agents]
    .map(agent => agent.address))];
  return { attention, projects, order };
}
