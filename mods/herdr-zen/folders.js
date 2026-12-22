export const FOLDERS_KEY = "herdr-folders";
const homeOf = space => space.machine ? `machine:${space.machine}` : "root";

export function emptyFolders() {
  return { version: 1, folders: {}, machines: {}, children: { root: [] } };
}

export function folderRows(tree, projects) {
  const byKey = new Map(projects.map(project => [`space:${project.space.id}`, project]));
  const seen = new Set();
  const result = [];
  function visit(key, depth, visible, machine = null) {
    const project = byKey.get(key);
    if (project && (project.space.machine ?? null) !== machine) return;
    if (seen.has(key)) return;
    seen.add(key);
    if (key.startsWith("machine:")) {
      for (const child of tree.children[key] ?? []) visit(child, depth, visible, key.slice(8));
      return;
    }
    if (project && visible) result.push({ key, depth, project });
    const folder = key.startsWith("folder:") ? tree.folders[key.slice(7)] : null;
    if (!folder) return;
    if (visible) result.push({ key, depth, folder, machine });
    for (const child of tree.children[key] ?? []) visit(child, depth + 1, visible && !folder.folded, machine);
  }

  for (const key of tree.children.root ?? []) visit(key, 0, true);
  for (const key of Object.keys(tree.children)) {
    if (key.startsWith("machine:")) visit(key, 0, true);
  }
  for (const id of Object.keys(tree.folders)) visit(`folder:${id}`, 0, true);
  for (const [key, project] of byKey) visit(key, 0, true, project.space.machine);
  return result;
}

export function deviceSections(tree, projects, devices, narrow, folded = []) {
  const groups = new Map([[null, []]]);
  for (const { name } of devices) if (name) groups.set(name, []);
  for (const { space } of projects) if (space.machine) groups.set(space.machine, []);
  const rows = narrow
    ? projects.map(project => ({ key: `space:${project.space.id}`, depth: 0, project }))
    : folderRows(tree, projects);
  for (const row of rows) {
    const machine = row.project?.space.machine ?? row.machine ?? null;
    // Ignore cached folders of removed devices.
    groups.get(machine)?.push(row);
  }
  return Array.from(groups, ([machine, rows]) => {
    const collapsed = folded.includes(machine);
    return { machine, collapsed, rows: collapsed ? [] : rows };
  });
}

export function saveFolder(tree, id, fields, parentId = null, machine = null) {
  const existing = tree.folders[id];
  if (!existing && parentId && !tree.folders[parentId]) return tree;
  const folder = existing ?? { icon: "mods/workspace-chrome/folder.svg", color: null, folded: false };
  const key = `folder:${id}`;
  const parent = parentId ? `folder:${parentId}` : homeOf({ machine });
  return {
    ...tree,
    folders: { ...tree.folders, [id]: { ...folder, ...fields } },
    children: existing ? tree.children : {
      ...tree.children, [parent]: [...(tree.children[parent] ?? []), key], [key]: [],
    },
  };
}

export function deleteFolder(tree, id) {
  if (!tree.folders[id]) return tree;
  const key = `folder:${id}`;
  const parent = Object.keys(tree.children).find(ref => ref !== key && tree.children[ref].includes(key)) ?? "root";
  const contents = (tree.children[key] ?? []).filter(item => item !== key);
  const siblings = tree.children[parent] ?? [];
  const insertAt = siblings.indexOf(key);
  const lists = Object.fromEntries(Object.entries(tree.children)
    .filter(([ref]) => ref !== key)
    .map(([ref, items]) => [ref, items.filter(item => item !== key)]));
  lists[parent] = insertAt < 0
    ? [...siblings, ...contents]
    : [...siblings.slice(0, insertAt), ...contents, ...siblings.slice(insertAt + 1)];
  lists[parent] = [...new Set(lists[parent])];
  const { [id]: removed, ...folders } = tree.folders;
  return { ...tree, folders, children: lists };
}

export function foldersFor(tree, machine) {
  const parents = new Map();
  for (const [parent, children] of Object.entries(tree.children)) {
    for (const child of children) parents.set(child, parent);
  }
  return Object.entries(tree.folders).filter(([id]) => {
    const seen = new Set();
    let key = `folder:${id}`;
    while (key && !seen.has(key)) {
      if (key.startsWith("machine:")) return key.slice(8) === machine;
      seen.add(key);
      key = parents.get(key);
    }
    return !machine;
  });
}

export function moveProject(tree, space, folder) {
  if (folder && !foldersFor(tree, space.machine).some(([id]) => id === folder)) return tree;
  const destination = folder ? `folder:${folder}` : homeOf(space);
  const key = `space:${space.id}`;
  if (tree.children[destination]?.includes(key)) return tree;
  const children = Object.fromEntries(Object.entries(tree.children)
    .map(([ref, list]) => [ref, list.filter(item => item !== key)]));
  children[destination] = [...(children[destination] ?? []), key];
  return { ...tree, children };
}

function projectSiblings(tree, spaces, space) {
  const key = `space:${space.id}`;
  const ref = Object.keys(tree.children).find(parent => tree.children[parent].includes(key)) ?? homeOf(space);
  const placed = new Set(Object.values(tree.children).flat());
  const unlisted = spaces.filter(item => homeOf(item) === ref && !placed.has(`space:${item.id}`));
  const list = [...(tree.children[ref] ?? []), ...unlisted.map(item => `space:${item.id}`)];
  const live = new Set(spaces.map(item => `space:${item.id}`));
  const siblings = list.filter(item => live.has(item));
  return { ref, list, siblings, index: siblings.indexOf(key) };
}

export function projectPosition(tree, spaces, space) {
  const { siblings, index } = projectSiblings(tree, spaces, space);
  return { index, count: siblings.length };
}

export function reorderProject(tree, spaces, space, offset) {
  const { ref, list, siblings, index } = projectSiblings(tree, spaces, space);
  const destination = Math.max(0, Math.min(siblings.length - 1, index + offset));
  if (index < 0 || index === destination) return tree;
  const projectKeys = new Set(siblings);
  const [key] = siblings.splice(index, 1);
  siblings.splice(destination, 0, key);
  let at = 0;
  const ordered = list.map(item => projectKeys.has(item) ? siblings[at++] : item);
  return { ...tree, children: { ...tree.children, [ref]: ordered } };
}

export function dropProject(tree, spaces, id, target, side) {
  const project = spaces.find(space => space.id === id);
  const key = `space:${id}`;
  if (!project || key === target) return tree;
  if (target.startsWith("device:") && target.slice(7) !== (project.machine ?? "")) return tree;
  if (target.startsWith("device:") || target === "root") return moveProject(tree, project, null);
  if (target.startsWith("folder:")) return moveProject(tree, project, target.slice(7));

  const neighbor = spaces.find(space => `space:${space.id}` === target);
  if (!neighbor || neighbor.machine !== project.machine) return tree;
  const { ref, list } = projectSiblings(tree, spaces, neighbor);
  if (ref.startsWith("folder:") && !foldersFor(tree, project.machine).some(([folder]) => `folder:${folder}` === ref)) {
    return tree;
  }
  const next = list.filter(item => item !== key);
  next.splice(next.indexOf(target) + (side === "after" ? 1 : 0), 0, key);
  if (next.length === list.length && next.every((item, index) => item === list[index])) return tree;
  const children = Object.fromEntries(Object.entries(tree.children)
    .map(([parent, items]) => [parent, items.filter(item => item !== key)]));
  children[ref] = next;
  return { ...tree, children };
}

const sameOrder = (left, right) => left === right || (left && right &&
  left.length === right.length && left.every((item, index) => item === right[index]));

export function projectUndo(before, after) {
  const parents = new Set([...Object.keys(before.children), ...Object.keys(after.children)]);
  return [...parents].filter(ref => !sameOrder(before.children[ref], after.children[ref])).map(ref => ({
    ref, before: before.children[ref] ?? null, after: after.children[ref] ?? null,
  }));
}

export function undoProjectMove(tree, changes) {
  if (!changes.length || changes.some(item => !sameOrder(tree.children[item.ref] ?? null, item.after))) return tree;
  const children = { ...tree.children };
  for (const { ref, before } of changes) {
    if (before === null) delete children[ref];
    else children[ref] = before;
  }
  return { ...tree, children };
}
