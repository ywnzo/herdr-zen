import { View, div } from "gpui-kit";
import { Button, h_flex, ScrollHandle, v_flex } from "gpui-base";
import { agents, checking, closeOverlay, layoutOptions, props, run, setShared, shared, theme } from "herdr";
import { enqueueCompletion, finishedEntries, QUEUE_KEY, routeNotice } from "./model.js";
import Toast from "./toast.js";

const queue = () => shared(QUEUE_KEY) ?? [];
const close = () => closeOverlay(props().overlay);

export default class Quiet extends View {
  init(_props, cx) {
    const options = props() ?? {};
    if (options.inbox) {
      this.index = 0;
      this.focus = cx.focus_handle();
      this.scroll = ScrollHandle.new();
      this.focus.focus();
      cx.timer.after(80, () => this.focus.focus());
      return;
    }
    const { completion, showToast } = routeNotice(options, layoutOptions());
    if (showToast) {
      this.toast = new Toast();
    } else if (!checking()) {
      if (completion) setShared(QUEUE_KEY, enqueueCompletion(queue(), completion));
      cx.timer.after(1, () => close());
    }
  }

  open(row, cx) {
    if (!row) return;
    setShared(QUEUE_KEY, queue().filter(item => item.terminal !== row.terminal));
    if (row.agent) {
      close();
      run("agent.focus", { terminal: row.terminal });
    } else cx.notify();
  }

  render(cx) {
    if (this.toast) return this.toast.render(cx);
    if (!this.focus) return div();
    const t = theme();
    const sessions = agents();
    const rows = finishedEntries(queue(), sessions).map(row => ({
      ...row, agent: sessions.find(agent => agent.address === row.terminal),
    }));
    this.index = Math.min(this.index, Math.max(0, rows.length - 1));
    return v_flex().id("zen-finished").track_focus(this.focus).w_full().p(10).gap(6)
      .bg(t.popover).text_color(t.foreground)
      .on_key_down((event, cx) => {
        if (event.key === "escape") close();
        else if (event.key === "enter") this.open(rows[this.index], cx);
        else if (rows.length && (event.key === "down" || event.key === "up")) {
          this.index = (this.index + (event.key === "down" ? 1 : -1) + rows.length) % rows.length;
          this.scroll.scroll_to_item(this.index);
          cx.notify();
        } else return;
        cx.stop_propagation();
      })
      .child(h_flex().items_center().justify_between().px(7)
        .child(div().text_size(14).font_semibold().child("Finished sessions"))
        .child(Button.new("zen-finished-close").px(7).h(25).rounded(5).text_size(12).text_color(t.muted)
          .hover(el => el.bg(t.hover)).child("Close").on_click(close)))
      .child(v_flex().id("zen-finished-list").max_h(340).min_h(0).overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .children(rows.map((row, i) => Button.new(`zen-finished:${row.terminal}`).h_flex().w_full().h(33).px(8).gap(8)
          .justify_start().rounded(5).text_size(13).text_color(t.foreground)
          .when(i === this.index, el => el.bg(t.selected)).hover(el => el.bg(t.hover))
          .child(div().min_w(0).flex_1().truncate().child(row.title))
          .child(div().min_w(0).truncate().text_size(11.5).text_color(t.muted)
            .child(row.agent?.space_name ?? "Session closed · Dismiss"))
          .on_click((_event, cx) => this.open(row, cx)))))
      .when(!rows.length, el => el.child(div().px(7).py(10).text_size(13)
        .text_color(t.muted).child("No finished sessions to review")));
  }
}
