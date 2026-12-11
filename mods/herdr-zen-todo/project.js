export function bareProjectId(id) {
  return typeof id === "string" ? id.slice(id.lastIndexOf("/") + 1) : null;
}

export function todoPinName(id) {
  const bare = bareProjectId(id);
  return bare && /^[a-z0-9-]+$/.test(bare) ? `zen-todo-${bare.slice(-22)}` : null;
}

export function owningTodoProject(savedId, spaces, panes) {
  if (!savedId) return null;
  const owns = space => panes.some(pane => pane.mod === "herdr-zen-todo" && space.tabs.some(tab => tab.id === pane.tab));
  const exact = spaces.find(space => space.id === savedId && owns(space));
  if (exact) return exact;
  const visible = spaces.find(space => space.active && bareProjectId(space.id) === bareProjectId(savedId) && owns(space));
  return visible ?? null;
}
