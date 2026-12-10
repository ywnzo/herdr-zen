const RECENT_LIMIT = 40;
const DEFAULT_SESSIONS = 5;

export function rememberSession(recent, address) {
  if (!address || recent[0] === address) return recent;
  return [address, ...recent.filter(id => id !== address)].slice(0, RECENT_LIMIT);
}

export function previousSession(recent, agents, current) {
  const available = new Set(agents.map(agent => agent.address));
  return recent.find(id => id !== current && available.has(id)) ?? null;
}

export function agentTitle(agent, space) {
  const tab = space?.tabs?.find(item => item.id === agent.tab);
  return agent.pane_name || (tab?.named ? tab.name : "") || agent.title?.trim() || agent.program?.name || "Agent";
}

export function switcherResults(spaces, agents, recent, query) {
  const bySpace = new Map(spaces.map(space => [space.id, space]));
  const recency = new Map(recent.map((address, index) => [address, index]));
  const sessions = [...agents].sort((a, b) => (recency.get(a.address) ?? Infinity) - (recency.get(b.address) ?? Infinity)
    || (b.seq ?? 0) - (a.seq ?? 0)).map(agent => {
    const space = bySpace.get(agent.space);
    const title = agentTitle(agent, space);
    const project = space?.name ?? agent.space_name;
    const program = agent.program?.name ?? agent.app;
    return {
      id: agent.address, kind: "session", title, status: agent.status,
      detail: [program, project, space?.machine].filter(Boolean).join(" · "),
      search: [title, agent.title, program, project, space?.folder, space?.branch, space?.machine].filter(Boolean).join(" "),
    };
  });

  const projects = spaces.map(space => ({
    id: space.id, kind: "project", title: space.name,
    detail: [space.machine || "Project", space.branch].filter(Boolean).join(" · "),
    search: [space.name, space.folder, space.branch, space.machine].filter(Boolean).join(" "),
  }));
  const rows = [...sessions.slice(0, DEFAULT_SESSIONS), ...projects, ...sessions.slice(DEFAULT_SESSIONS)];
  return filterSwitcherRows(rows, query);
}

export function filterSwitcherRows(rows, query) {
  const text = query.trim().toLowerCase();
  if (!text) return rows;
  const terms = text.split(/\s+/);
  const score = row => row.title.toLowerCase() === text ? 2 : row.title.toLowerCase().startsWith(text) ? 1 : 0;
  return rows.filter(row => terms.every(term => row.search.toLowerCase().includes(term)))
    .sort((a, b) => score(b) - score(a));
}

export function resultIndex(rows, index, current, query) {
  if (!rows.length) return 0;
  if (index !== null) return Math.max(0, Math.min(index, rows.length - 1));
  return !query.trim() && rows.length > 1 && rows[0].kind === "session" && rows[0].id === current ? 1 : 0;
}
