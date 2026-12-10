import { filterSwitcherRows } from "./switcher-model.js";

const normalize = text => text.trim().toLowerCase().replace(/\s+/g, " ");
const splitPath = text => text.split("/").map(normalize).filter(Boolean);

function parentPath(key, tree, parents) {
  const path = [];
  const visited = new Set([key]);
  for (let parent = parents.get(key); parent && !visited.has(parent); parent = parents.get(parent)) {
    visited.add(parent);
    if (parent.startsWith("machine:")) path.push(parent.slice(8));
    if (parent.startsWith("folder:")) {
      const name = tree.folders[parent.slice(7)]?.name;
      if (name) path.push(name);
    }
  }
  return path.reverse();
}

function matchesPath(path, query, absolute = false) {
  let at = 0;
  for (const [index, part] of path.entries()) {
    if (normalize(part).includes(query[at])) at++;
    else if (absolute && index === 0) return false;
    if (at === query.length) return true;
  }
  return false;
}

export function searchWorkspace(results, spaces, agents, tree, query) {
  const parents = new Map();
  for (const [parent, children] of Object.entries(tree.children)) {
    for (const key of children) parents.set(key, parent);
  }
  const bySpace = new Map(spaces.map(space => [space.id, space]));
  const byAgent = new Map(agents.map(agent => [agent.address, agent]));
  const projectPaths = new Map(spaces.map(space => {
    const ancestors = parentPath(`space:${space.id}`, tree, parents);
    if (!ancestors.length && space.machine) ancestors.push(space.machine);
    return [space.id, [...ancestors, space.name]];
  }));
  const records = results.map(row => {
    const agent = row.kind === "session" ? byAgent.get(row.id) : null;
    const space = row.kind === "folder" ? null : bySpace.get(agent?.space ?? row.id);
    const ancestors = row.kind === "folder" ? parentPath(`folder:${row.id}`, tree, parents)
      : row.kind === "session" ? projectPaths.get(agent?.space) ?? [agent?.space_name].filter(Boolean)
      : (projectPaths.get(row.id) ?? []).slice(0, -1);
    const context = ancestors.join(" / ") || space?.folder || "Top level";
    return { row, agent, space, ancestors, context, title: row.title, search: row.search };
  });
  const segments = splitPath(query);
  const isPath = query.includes("/") && segments.length > 0;
  const literalPath = normalize(query).replace(/\s*\/\s*/g, "/");
  let matched = isPath ? records.filter(item => normalize(item.search).includes(literalPath))
    : filterSwitcherRows(records, query);
  if (isPath) {
    const included = new Set(matched.map(item => item.row));
    const absolute = query.trim().startsWith("/");
    matched = [...matched, ...records.filter(({ row, space, ancestors }) => {
      if (included.has(row)) return false;
      if (!absolute && matchesPath([...ancestors, row.title], segments)) return true;
      if (!space?.folder || (absolute && !space.folder.startsWith("/"))) return false;
      const physical = splitPath(space.folder);
      if (row.kind === "session") physical.push(row.title);
      return matchesPath(physical, segments, absolute);
    })];
  }

  const titles = new Map();
  const paths = new Map();
  for (const item of matched) {
    const title = normalize(item.row.title);
    const path = `${title}\0${normalize(item.context)}`;
    titles.set(title, (titles.get(title) ?? 0) + 1);
    paths.set(path, (paths.get(path) ?? 0) + 1);
  }
  return matched.map(({ row, agent, space, context }) => {
    const title = normalize(row.title);
    if (titles.get(title) < 2) return { ...row, pane: agent?.pane };
    const collision = paths.get(`${title}\0${normalize(context)}`) > 1;
    const qualifier = agent ? [agent.tab_name, agent.address].filter(Boolean).join(" · ")
      : space?.folder !== context ? space?.folder : null;
    const breadcrumb = collision && qualifier ? `${context} · ${qualifier}` : context;
    return { ...row, pane: agent?.pane, breadcrumb };
  });
}
