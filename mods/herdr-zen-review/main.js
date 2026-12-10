import { View, div } from "gpui-kit";
import { checking, closeOverlay, layout, notify, props, run, setShared, shared } from "herdr";
import { findBlock, reviewTransition } from "./model.js";

export default class Review extends View {
  init(_props, cx) {
    if (checking()) return;
    const overlay = props()?.overlay;
    cx.timer.after(1, () => {
      if (overlay) closeOverlay(overlay);
      const current = layout();
      const panel = findBlock(current, "panel");
      const stack = findBlock(panel, "panel-body");
      if (!stack?.children?.some(child => child.id === "changes")) {
        notify({ title: "Changes panel unavailable in this layout", level: "warning" });
        return;
      }
      const state = { hidden: Boolean(panel.hidden), active: stack.active ?? stack.children[0].id };
      const key = `herdr-zen-review.${shared("layout")}`;
      const { next, saved } = reviewTransition(state, shared(key));
      if (next.active !== state.active) run("layout.select", { stack: stack.id, child: next.active });
      if (next.hidden !== state.hidden) run(next.hidden ? "layout.hide" : "layout.show", { id: panel.id });
      setShared(key, saved);
    });
  }

  render() {
    return div();
  }
}
