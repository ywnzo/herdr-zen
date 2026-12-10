export const PRESETS_KEY = "herdr-zen-presets.projects";
export const WINDOW_KEY = "herdr-zen-presets.window";

export function projectTerminals(project, panes) {
  const tabs = new Set(project.tabs.map(tab => tab.id));
  return panes.filter(pane => pane.terminal && tabs.has(pane.tab));
}

export function savePreset(store, project, preset) {
  const existing = store[project] ?? [];
  const index = existing.findIndex(item => item.id === preset.id);
  const list = [...existing];
  if (index >= 0) list[index] = preset;
  else list.push(preset);
  return { ...store, [project]: list };
}

export function resolvePreset(preset, available) {
  const byTerminal = new Map(available.map(pane => [pane.terminal, pane]));
  const panes = preset.terminals.map(terminal => byTerminal.get(terminal));
  return panes.every(Boolean) ? panes : null;
}

export function presetLayout(preset) {
  return {
    type: "column", background: "chrome",
    children: [
      { type: "block", size: { px: 34 }, content: {
        mod: "herdr-zen-presets", props: { header: preset.name, terminal: preset.terminals[0] },
      } },
      { type: preset.direction, divider: { width: 1, color: "border" }, children: preset.terminals.map(terminal => ({
        type: "block", content: { terminal },
      })) },
    ],
  };
}
