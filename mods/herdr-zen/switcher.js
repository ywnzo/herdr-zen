import { div, svg } from "gpui-kit";
import { sessionsNow } from "./sessions.js";
import { Button, h_flex, Input, InputState, v_flex } from "gpui-base";
import { closeOverlay, run, shared, spaces, terminals } from "herdr";
import { sleepIndicator } from "./sleep-indicator.js";
import { projectSleepStates } from "./hibernate.js";
import { resultIndex, switcherResults } from "./switcher-model.js";
import { statusIndicator } from "./status-indicator.js";

const VISIBLE_ROWS = 8;
import { sessionStatusLabel } from "./model.js";

export class Switcher {
  constructor({ recent, current }, overlay, cx) {
    this.recent = recent;
    this.current = current;
    this.overlay = overlay;
    this.index = null;
    this.start = 0;
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Find a project or live session…" });
    this.input.on("change", (_event, cx) => {
      this.index = null;
      this.start = 0;
      cx.notify();
    });
    this.input.on("submit", () => {
      const { rows, selected } = this.results();
      this.open(rows[selected]);
    });
    this.input.focus();
    cx.timer.after(100, () => this.input.focus());
  }

  results() {
    const query = this.input.value();
    const rows = switcherResults(spaces(), sessionsNow(), this.recent, query);
    return { rows, selected: resultIndex(rows, this.index, this.current, query) };
  }

  open(row) {
    if (!row) return;
    closeOverlay(this.overlay);
    if (row.kind === "session") run("agent.focus", { terminal: row.id });
    else run("space.select", { id: row.id });
  }

  row(row, selected, t, sleepStates) {
    const session = row.kind === "session";
    const asleep = !session && sleepStates.get(row.id);
    const detail = asleep ? `${row.detail} · ${asleep.label}` : row.detail;
    const description = [row.title, detail, session && sessionStatusLabel(row.status, row.kind === "session" && row.status === "blocked" ? terminals().find(t => t.address === row.id)?.status : null)].filter(Boolean).join(" · ");
    const button = Button.new(`zen-switch-${row.kind}-${row.id}`).h_flex().h(38).w_full().px(9).gap(8)
      .rounded(5).items_center().justify_start().text_color(t.foreground)
      .when(selected, el => el.bg(t.selected))
      .hover(el => el.bg(selected ? t.selected : t.hover))
      .accessibility_label(description)
      .on_click(() => this.open(row));
    if (!session) button.child(asleep ? sleepIndicator(asleep, t) : svg("mods/workspace-chrome/layers.svg").size(14).flex_shrink_0().text_color(t.muted));
    button.child(v_flex().flex_1().min_w(0).items_start()
      .child(div().w_full().truncate().text_size(13).child(row.title))
      .child(div().w_full().truncate().text_size(11.5).text_color(t.muted).child(row.detail)));
    if (session) button.child(statusIndicator(row.status, t));
    return button;
  }

  render(t) {
    const { rows, selected } = this.results();
    this.start = Math.max(0, Math.min(this.start, selected, rows.length - VISIBLE_ROWS), selected - VISIBLE_ROWS + 1);
    const visible = rows.slice(this.start, this.start + VISIBLE_ROWS);
    const list = v_flex().id("zen-switch-results").gap(1)
      .on_scroll_wheel((event, cx) => {
        if (rows.length <= VISIBLE_ROWS || !event.delta.y) return;
        this.index = resultIndex(rows, selected - Math.sign(event.delta.y), this.current, this.input.value());
        cx.stop_propagation();
        cx.notify();
      });
    if (visible.length) {
      const sleepStates = projectSleepStates(sessionsNow(), terminals(), shared);
      list.children(visible.map((row, i) => this.row(row, this.start + i === selected, t, sleepStates)));
    } else {
      list.child(div().px(9).py(10).text_size(13).text_color(t.muted).child("No matching projects or sessions"));
    }

    return v_flex().id("zen-switcher").track_focus(this.handle).w_full().p(10).gap(7)
      .bg(t.popover).text_color(t.foreground)
      .on_key_down((event, cx) => {
        if (event.key === "escape") {
          cx.stop_propagation();
          closeOverlay(this.overlay);
          return;
        }
        const offset = event.key === "down" ? 1 : event.key === "up" ? -1 : 0;
        if (!offset || !rows.length) return;
        this.index = (selected + offset + rows.length) % rows.length;
        cx.stop_propagation();
        cx.notify();
      })
      .child(h_flex().h(36).px(9).gap(8).items_center().rounded(6).border_1().border_color(t.accent).bg(t.background)
        .child(svg("mods/workspace-chrome/search.svg").size(15).flex_shrink_0().text_color(t.muted))
        .child(Input.new(this.input).flex_1().h_full().text_size(13).text_color(t.foreground)))
      .child(list)
      .child(h_flex().px(9).justify_between().text_size(11.5).text_color(t.muted)
        .child("↑ ↓ Navigate   ·   Enter Open   ·   Esc Close")
        .when(rows.length > VISIBLE_ROWS, el => el.child(`${selected + 1} of ${rows.length}`)));
  }
}
