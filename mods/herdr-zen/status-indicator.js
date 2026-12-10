import { div, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { indicatorAsset } from "./indicator-assets.js";

export const COMPACT_INDICATOR_SIZE = 16;

export function statusIndicator(status, t, size = COMPACT_INDICATOR_SIZE, { tone = t[status] ?? t.dim, compact = true } = {}) {
  const asset = indicatorAsset(status, t, compact);
  // Scoped by the parent row/tile ID, so a redraw keeps its animation frame.
  if (asset) return image(asset).id(`indicator-${status}`).size(size).flex_none();
  const slot = h_flex().size(size).flex_none().items_center().justify_center();
  if (!status) return slot;
  const dot = div().size(size * (status === "idle" ? .30 : .48)).rounded_full();
  return slot.child(status === "question" ? dot.border_1().border_color(tone) : dot.bg(tone));
}
