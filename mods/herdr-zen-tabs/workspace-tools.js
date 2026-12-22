import { svg } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { focused, panes, run, spaces, terminals } from "herdr";
import { todoVisible } from "./todo-launch.js";

import { paneSelector } from "./switch-target.js";
import { headerSlots } from "./workspace-tool-slots.js";

export function headerTools(enabled, room, compact) {
  return headerSlots(enabled, room, compact, paneSelector(focused(), panes(), terminals()));
}

const TOOLS = {
  files: ["Files", "mods/workspace-chrome/files.svg"],
  changes: ["Changes", "mods/workspace-chrome/git-compare.svg"],
  todo: ["Zen Todo", "mods/herdr-zen-tabs/checklist.svg"],
};

function modeButton(mode, selector, size, t) {
  const active = mode === selector.mode;
  const name = mode === "chat" ? "Chat" : "Terminal";
  const label = active ? `${name} view` : selector.command
    ? `Switch to ${name} · Ctrl+Alt+Enter` : "Chat available when the agent is idle";
  const icon = mode === "chat" ? "mods/herdr-zen-tabs/chat.svg" : "mods/workspace-chrome/terminal.svg";
  const enabled = !active && Boolean(selector.command);
  return Button.new(`zen-view-${mode}`).size(size).flex_none().rounded(6).selected(active).tab_stop(enabled)
    .text_color(active ? t.foreground : t.muted).accessibility_label(label).tooltip(label)
    .when(active, el => el.bg(t.selected))
    .when(!active && !enabled, el => el.opacity(0.55))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .when(enabled, el => el.hover(b => b.bg(t.hover).text_color(t.foreground)).focus(b => b.bg(t.selected))
      .on_click(() => run(selector.command)))
    .child(svg(icon).size(15).flex_none());
}

export function workspaceTools({ ids, size, gap, selector, pair }, t, selected, pick) {
  const todoOn = ids.includes("todo") && todoVisible(spaces().find(space => space.active), panes());
  return h_flex().flex_none().items_center().gap(gap)
    .when(Boolean(selector), el => el.children(["terminal", "chat"]
      .filter(mode => pair || mode !== selector.mode)
      .map(mode => modeButton(mode, selector, size, t))))
    .children(ids.map(id => {
    const [name, icon] = TOOLS[id];
    const on = id === "todo" ? todoOn : selected === id;
    const label = id === "todo" ? `${on ? "Close" : "Open"} ${name}` : name;
    return Button.new(`zen-tool-${id}`).size(size).flex_none().rounded(6).tab_stop(true).selected(on)
      .text_color(on ? t.foreground : t.muted).when(on, el => el.bg(t.selected))
      .hover(el => el.bg(t.hover).text_color(t.foreground)).focus(el => el.bg(t.selected))
      .accessibility_label(label).tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((event, cx) => id === "todo" ? run("herdr-zen.toggle-todo") : pick(id, event, cx))
      .child(svg(icon).size(15).flex_none());
  }));
}
