import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";

function finishedDot(t, size) {
  return div().size(size).rounded_full().bg(t.done).loop("opacity", { from: 0.25, to: 1, period: 1100 });
}

export function launcherIndicator(t, status, { alsoFinished = false, idleIcon = false } = {}) {
  let mark;
  if (status === "blocked") mark = svg("mods/chat/icons/alert.svg").size(17).text_color(t.blocked);
  else if (status === "done") mark = finishedDot(t, 9);
  else if (status === "working") mark = svg("mods/workspace-chrome/spinner.svg").size(16).text_color(t.working).spin(900);
  else if (idleIcon) mark = svg("mods/workspace-chrome/layers.svg").size(16).text_color(t.muted);
  else mark = div().size(6).rounded_full().bg(t.dim);

  return h_flex().relative().size(21).flex_shrink_0().items_center().justify_center()
    .child(mark)
    .when(status === "blocked" && alsoFinished, el => el.child(finishedDot(t, 6).absolute().top(0).right(0)));
}
