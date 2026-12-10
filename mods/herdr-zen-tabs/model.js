export const TAB_WIDTH = 158;
export const TAB_GAP = 3;

export function partitionTabs(tabs, room) {
  const width = Math.min(TAB_WIDTH, Math.max(0, room));
  const capacity = Math.max(1, Math.floor((room + TAB_GAP) / (TAB_WIDTH + TAB_GAP)));
  const active = tabs.findIndex(tab => tab.active);
  const priority = tabs.map((tab, index) => ({ tab, distance: Math.abs(index - Math.max(0, active)) }))
    .filter(({ tab }) => tab.active || !tab.settled || tab.status === "blocked")
    .sort((a, b) => Number(Boolean(b.tab.active)) - Number(Boolean(a.tab.active))
      || Number(b.tab.status === "blocked") - Number(a.tab.status === "blocked")
      || a.distance - b.distance);
  const visible = new Set(priority.slice(0, capacity).map(({ tab }) => tab.id));
  return { width, visible: tabs.filter(tab => visible.has(tab.id)), more: tabs.filter(tab => !visible.has(tab.id)) };
}

export function tabLabel(tab, lead) {
  const program = lead?.program?.name;
  const base = tab.named ? tab.name : program ?? "Terminal";
  if (!lead?.program?.agent || (tab.named && tab.name !== program)) return base;
  const raw = lead.title ?? "";
  const path = /^[~/]|^[A-Za-z]:\\/.test(raw.replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const live = raw.replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
  return live && !path && live !== lead.terminal && live !== program && !live.includes("@")
    && live.toLowerCase() !== lead.program.key ? live : base;
}

export function leadPanes(panes) {
  const leads = new Map();
  for (const pane of panes) {
    const current = leads.get(pane.tab);
    if (!current || (pane.program?.agent && !current.program?.agent)) leads.set(pane.tab, pane);
  }
  return leads;
}
