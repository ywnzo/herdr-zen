import { svg } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { panes, run, spaces } from "herdr";
import { todoVisible } from "./todo-launch.js";

const TOOLS = {
  files: ["Files", "mods/workspace-chrome/files.svg"],
  changes: ["Changes", "mods/workspace-chrome/git-compare.svg"],
  todo: ["Zen Todo", "mods/herdr-zen-tabs/checklist.svg"],
};

export function workspaceTools({ ids, size, gap }, t, selected, pick) {
  const todoOn = ids.includes("todo") && todoVisible(spaces().find(space => space.active), panes());
  return h_flex().flex_none().items_center().gap(gap)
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
