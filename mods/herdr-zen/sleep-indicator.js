import { div, PathBuilder, svg } from "gpui-kit";

export function sleepIndicator({ fraction }, t) {
  const moon = svg("mods/herdr-zen/moon.svg").flex_shrink_0().text_color(t.accent);
  if (fraction === 1) return moon.size(14);

  // Clockwise from noon, with a quiet track for the awake remainder.
  const angle = 2 * Math.PI * fraction;
  const arc = PathBuilder.stroke(1.75).move_to(9, 1)
    .arc_to(8, 8, 0, fraction > 0.5, true, 9 + 8 * Math.sin(angle), 9 - 8 * Math.cos(angle))
    .build();
  return div().relative().size(18).flex_shrink_0().flex().items_center().justify_center()
    .child(div().absolute().top(0).left(0).size(18).rounded_full().border_2().border_color(t.border))
    .child(globalThis.window.paint_path(arc, t.accent).absolute().top(0).left(0).size_full())
    .child(moon.size(10));
}
