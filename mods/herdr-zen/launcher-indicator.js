import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { statusIndicator } from "./status-indicator.js";

export function launcherIndicator(t, status, { alsoFinished = false, idleIcon = false } = {}) {
  const mark = idleIcon && status === "idle"
    ? svg("mods/workspace-chrome/layers.svg").size(16).text_color(t.muted)
    : statusIndicator(status, t, 20);
  return h_flex().relative().size(21).flex_none().items_center().justify_center()
    .child(mark)
    .when(status === "blocked" && alsoFinished, el => el.child(div().size(5).rounded_full().bg(t.done)
      .absolute().top(2).right(2)));
}
