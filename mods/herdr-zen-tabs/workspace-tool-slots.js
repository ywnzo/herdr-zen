export function workspaceToolSlots(enabled, room, compact) {
  const size = compact ? 22 : 28;
  const gap = compact ? 1 : 3;
  const all = ["files", "changes"].filter(id => enabled.includes(id)).concat("todo");
  const width = ids => ids.length * size + Math.max(0, ids.length - 1) * gap;
  const ids = width(all) <= room ? all : size <= room ? ["todo"] : [];
  return { ids, size, gap, width: width(ids) };
}
