export function findBlock(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findBlock(child, id);
    if (found) return found;
  }
  return null;
}

export function reviewTransition(panel, saved) {
  if (saved && !panel.hidden && panel.active === "changes") return { next: saved, saved: null };
  return { next: { hidden: false, active: "changes" }, saved: panel };
}
