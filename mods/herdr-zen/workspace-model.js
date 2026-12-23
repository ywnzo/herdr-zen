import { folderRows } from "./folders.js";
import { launcherSummary, sidebarModel } from "./model.js";
import { switcherResults } from "./switcher-model.js";
import { searchWorkspace } from "./workspace-search.js";

const section = (id, title) => ({ key: `section:${id}`, kind: "section", title, dropKey: id === "projects" ? "root" : null });

export const workspaceRowHeight = row => row.kind === "section" ? 25 : row.breadcrumb ? 42 : 32;

export function scrollAnchor(rows, offset) {
  let inset = offset;
  for (const row of rows) {
    const height = workspaceRowHeight(row);
    if (inset < height) return { key: row.key, inset };
    inset -= height;
  }
  return null;
}

export function scrollRestoreIndex(rows, anchor, viewportHeight) {
  const index = rows.findIndex(row => row.key === anchor?.key);
  if (index < 0) return -1;
  const offset = rows.slice(0, index).reduce((total, row) => total + workspaceRowHeight(row), anchor.inset);
  if (offset <= 0) return 0;
  // GPUI reveals an entire row. Choose the bottom edge nearest the saved viewport.
  const target = offset + viewportHeight;
  let bottom = 0;
  for (const [at, row] of rows.entries()) {
    const edge = bottom + workspaceRowHeight(row);
    if (edge >= target) return at > 0 && target - bottom < edge - target ? at - 1 : at;
    bottom = edge;
  }
  return rows.length - 1;
}

export function resumeSelection(rows, agents, saved) {
  if (saved) {
    const known = new Map(saved.blocked);
    const newlyBlocked = new Set(agents.filter(agent => agent.status === "blocked"
      && (!known.has(agent.address) || (agent.since != null && known.get(agent.address) !== agent.since)))
      .map(agent => agent.address));
    const first = rows.find(row => row.key.startsWith("attention:") && newlyBlocked.has(row.id));
    if (first) return { row: first, interrupted: true };
  }
  const previous = saved?.row;
  const row = rows.find(item => item.key === previous?.key)
    ?? rows.find(item => previous && item.kind === previous.kind && item.id === previous.id)
    ?? workspaceSelection(rows, null);
  return { row, interrupted: false };
}

export function updateExpandedProjects(saved, id, open) {
  const expanded = new Set(Array.isArray(saved) ? saved : []);
  if (open) expanded.add(id);
  else expanded.delete(id);
  return [...expanded];
}

export function workspaceRows(spaces, agents, tree, recent, expanded, query) {
  const { attention: sidebarAttention, projects } = sidebarModel(spaces, agents, false);
  // Running sessions already have a place in the launcher's recent list.
  const attention = sidebarAttention.filter(agent => agent.status !== "working");
  const bySpace = new Map();
  const needsAttention = new Set(attention.map(agent => agent.address));
  for (const agent of agents) {
    const group = bySpace.get(agent.space) ?? [];
    group.push(agent);
    bySpace.set(agent.space, group);
  }
  const results = switcherResults(spaces, agents, recent, "").map(row => {
    if (row.kind !== "project") return row;
    const group = bySpace.get(row.id) ?? [];
    const { status, done } = launcherSummary(group.filter(agent => needsAttention.has(agent.address)), group);
    return { ...row, status: status === "idle" ? null : status, alsoFinished: status === "blocked" && done > 0 };
  });
  const sessions = new Map(results.filter(row => row.kind === "session").map(row => [row.id, row]));
  const projectRows = new Map(results.filter(row => row.kind === "project").map(row => [row.id, row]));
  const sessionRow = (agent, key, depth = 0, parent = null) =>
    ({ ...sessions.get(agent.address), key, parent, depth, pane: agent.pane });
  const folderRow = (id, folder) => ({
    id, kind: "folder", title: folder.name, search: folder.name, color: folder.color, expanded: !folder.folded,
  });

  if (query.trim()) {
    const folders = Object.entries(tree.folders).map(([id, folder]) => ({ ...folderRow(id, folder), detail: "Folder" }));
    return searchWorkspace([...results, ...folders], spaces, agents, tree, query).map(row => ({
      ...row, key: `search:${row.kind}:${row.id}`, depth: 0,
    }));
  }

  const rows = [];
  if (attention.length) {
    rows.push(section("attention", "Needs attention"));
    rows.push(...attention.map(agent => sessionRow(agent, `attention:${agent.address}`)));
  }
  const recentRows = recent.filter(id => sessions.has(id) && !needsAttention.has(id)).slice(0, 3);
  if (recentRows.length) {
    const agentById = new Map(agents.map(agent => [agent.address, agent]));
    rows.push(section("recent", "Recent sessions"));
    rows.push(...recentRows.map(id => sessionRow(agentById.get(id), `recent:${id}`)));
  }

  rows.push(section("projects", "Projects"));
  const folders = [];
  for (const { key: dropKey, depth, folder, project } of folderRows(tree, projects)) {
    const parent = folders[depth - 1] ?? null;
    if (folder) {
      const id = dropKey.slice(7);
      const key = `tree:folder:${id}`;
      folders[depth] = key;
      rows.push({ ...folderRow(id, folder), key, depth, parent, dropKey });
      continue;
    }
    const id = project.space.id;
    const key = `tree:project:${id}`;
    const group = bySpace.get(id) ?? [];
    const open = expanded.has(id);
    rows.push({
      ...projectRows.get(id), key, depth, parent, dropKey,
      expanded: group.length ? open : null,
    });
    if (open) rows.push(...group.map(agent => sessionRow(agent, `tree:session:${agent.address}`, depth + 1, key)));
  }
  return rows;
}

export function workspaceSelection(rows, key, direction = 0) {
  const selectable = rows.filter(row => row.kind !== "section");
  if (!selectable.length) return null;
  const index = selectable.findIndex(row => row.key === key);
  const next = index < 0 ? 0 : (index + direction + selectable.length) % selectable.length;
  return selectable[next];
}
