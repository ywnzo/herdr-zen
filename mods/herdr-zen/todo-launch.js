export const TODO_MOD = "herdr-zen-todo";

export function todoVisible(space, panes) {
  const tab = space?.tabs.find(item => item.active)?.id;
  if (!tab) return false;
  const zoomed = panes.find(pane => pane.tab === tab && pane.zoomed);
  return zoomed ? zoomed.mod === TODO_MOD : panes.some(pane => pane.tab === tab && pane.mod === TODO_MOD);
}

export function todoTarget(space, panes, focusedPane) {
  const tabs = new Set(space?.tabs.map(tab => tab.id));
  const tab = space?.tabs.find(item => item.active)?.id;
  const existing = panes.find(pane => pane.mod === TODO_MOD && pane.tab === tab)
    ?? panes.find(pane => pane.mod === TODO_MOD && tabs.has(pane.tab));
  if (existing) return { pane: existing.pane, tab: existing.tab };
  if (!tab) return null;
  const candidates = panes.filter(pane => pane.tab === tab);
  const anchor = candidates.find(pane => pane.pane === focusedPane) ?? candidates[0];
  return anchor ? { anchor: anchor.pane } : null;
}
