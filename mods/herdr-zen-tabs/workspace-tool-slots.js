export function headerSlots(enabled, room, compact, selector) {
  const { size, gap } = workspaceToolSlots([], 0, compact);
  if (!selector || room < size) return workspaceToolSlots(enabled, room, compact);
  const pair = room >= 3 * size + 2 * gap;
  const reserved = pair ? 2 * size + gap : size;
  const tools = workspaceToolSlots(enabled, room - reserved - gap, compact);
  return { ...tools, selector, pair, width: reserved + (tools.width ? gap + tools.width : 0) };
}

export function workspaceToolSlots(enabled, room, compact) {
  const size = compact ? 22 : 28;
  const gap = compact ? 1 : 3;
  const all = ["files", "changes"].filter(id => enabled.includes(id)).concat("todo");
  const width = ids => ids.length * size + Math.max(0, ids.length - 1) * gap;
  const ids = width(all) <= room ? all : size <= room ? ["todo"] : [];
  return { ids, size, gap, width: width(ids) };
}
