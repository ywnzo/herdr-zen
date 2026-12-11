import { moveProject } from "./folders.js";

function ancestry(tree, folderId) {
  if (!Object.hasOwn(tree.folders, folderId)) return null;
  const parents = new Map(Object.entries(tree.children).flatMap(([parent, children]) => children.map(child => [child, parent])));
  const folders = new Set();
  let ref = `folder:${folderId}`;
  while (ref?.startsWith("folder:")) {
    const id = ref.slice(7);
    if (folders.has(id)) return null;
    folders.add(id);
    ref = parents.get(ref);
  }
  return { folders, machine: ref?.startsWith("machine:") ? ref.slice(8) : null };
}

export function folderMachine(tree, folderId) {
  return ancestry(tree, folderId)?.machine;
}

export function createdFolderProject(spaces, previous, machine, title) {
  let match = null;
  for (const space of spaces) {
    if (previous.has(space.id) || (space.machine ?? null) !== machine) continue;
    const tab = space.tabs.find(tab => tab.name === title);
    if (!tab) continue;
    if (match) return null;
    match = { space, tab: tab.id };
  }
  return match;
}

export function placeNewFolderProject(tree, space, folderId) {
  const location = ancestry(tree, folderId);
  if (!location || location.machine !== (space.machine ?? null)) return tree;
  const next = moveProject(tree, space, folderId);
  const folded = [...location.folders].filter(id => next.folders[id]?.folded);
  if (!folded.length) return next;
  const folders = { ...next.folders };
  for (const id of folded) folders[id] = { ...folders[id], folded: false };
  return { ...next, folders };
}
