import { div, svg } from "gpui-kit";
import { Button } from "gpui-base";
import { run, terminals } from "herdr";
import { paneSelector } from "./switch-target.js";

export function paneSwitch(pane, t) {
  const selector = paneSelector(pane, [pane], terminals());
  if (!selector) return div().size(0);
  const chat = selector.mode === "terminal";
  const label = selector.command
    ? `Switch this pane to ${chat ? "Chat" : "Terminal"} · Ctrl+Alt+Enter`
    : "Chat available when this agent is idle";
  const icon = chat ? "mods/herdr-zen-pane/chat.svg" : "mods/workspace-chrome/terminal.svg";
  const stop = (_event, cx) => cx.stop_propagation();
  return Button.new(`zen-switch-${pane.pane}`).size(24).flex_none().rounded(5)
    .tab_stop(Boolean(selector.command)).text_color(t.muted).accessibility_label(label).tooltip(label)
    .on_mouse_down("left", stop)
    .when(!selector.command, el => el.opacity(0.55))
    .when(Boolean(selector.command), el => el.hover(b => b.bg(t.hover).text_color(t.foreground))
      .focus(b => b.bg(t.selected)).on_click((event, cx) => {
        stop(event, cx);
        run(`herdr-zen-chat-switch.pane:${pane.pane}:${pane.terminal || "chat"}`);
      }))
    .child(svg(icon).size(15).flex_none());
}
