export const TODO_MOD = "herdr-zen-todo";

export function todoTarget(space, panes, focusedPane) {
  const tabs = new Set(space?.tabs.map(tab => tab.id));
  const existing = panes.find(pane => pane.mod === TODO_MOD && tabs.has(pane.tab));
  if (existing) return { pane: existing.pane, tab: existing.tab };
  const tab = space?.tabs.find(item => item.active)?.id;
  if (!tab) return null;
  const candidates = panes.filter(pane => pane.tab === tab);
  const anchor = candidates.find(pane => pane.pane === focusedPane) ?? candidates[0];
  return anchor ? { anchor: anchor.pane } : null;
}
