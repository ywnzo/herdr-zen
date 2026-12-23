import { div } from "gpui-kit";
import { Button, h_flex, Popover, v_flex } from "gpui-base";
import { ring } from "./chrome.js";
import { icon, spansText, tildePath } from "./util.js";

export function zenEmpty(view, t) {
  const cwd = view.store.state.cwd || view.cwd;
  return v_flex().gap(6).px(2).pb(3)
    .child(div().text_size(22).font_semibold().text_color(t.foreground).child(view.providerName()))
    .when(Boolean(cwd), el => el.child(div().truncate().text_size(12).text_color(t.muted).child(tildePath(cwd, view.homeDir))));
}

export function zenFooter(view, t, { width }) {
  const state = view.store.state;
  const capabilities = state.capabilities ?? {};
  const model = state.model?.name ?? state.model?.id ?? "Model";
  const level = state.thinking ?? "Default";
  const mode = capabilities.permissionModes?.find(item => item.id === state.permissionMode);
  const percent = state.usage?.percent;
  const flex = width < 330;
  const context = percent == null ? "" : `${Math.round(percent)}% context`;
  const status = (state.statuses ?? []).map(item => [item.key, spansText(item.spans ?? []).trim()])
    .filter(([, text]) => text);
  const button = (id, label, action) => Button.new(id).h_flex().h(29).w_full().px(8).gap(7)
    .justify_start().items_center().rounded(5).text_size(12.5).text_color(t.foreground)
    .hover(el => el.bg(t.hover)).focus(el => el.bg(t.selected)).tab_stop(true)
    .child(div().min_w(0).truncate().child(label))
    .on_click((_event, cx) => {
      view.zenOptions = false;
      action(cx);
      cx.notify();
    });
  const options = v_flex().w(225).max_h(280).overflow_y_scrollbar().mode("hover").p(5).gap(2)
    .rounded(8).bg(t.popover).border_1().border_color(t.border)
    .when(capabilities.tui !== false && !view.sub, el => el.child(button("zen-chat-terminal", "Switch to terminal", cx => view.switchToTerminal(cx))))
    .when(Boolean(capabilities.permissionModes?.length), el => el.child(button("zen-chat-permissions",
      `Permissions · ${mode?.label ?? state.permissionMode ?? "Select mode"}`, cx => view.control("chip:permission", cx))))
    .child(button("zen-chat-resume", "Resume a session…", cx => view.shortcut("resume", cx)))
    .when(Boolean(context), el => el.child(div().px(8).py(4).text_size(11.5).text_color(t.muted).child(context)))
    .children(status.map(([key, text]) => div().px(8).py(3).text_size(11.5).text_color(t.muted).child(`${key} · ${text}`)));
  const trigger = Button.new("zen-chat-options").size(27).rounded(5).flex_none().tab_stop(true)
    .text_color(t.muted).hover(el => el.bg(t.hover)).focus(el => el.bg(t.selected))
    .accessibility_label("Chat options").tooltip("Chat options")
    .child(icon("more", 15));
  return h_flex().flex_1().min_w(0).gap(4).items_center()
    .child(Button.new("chip-model").h_flex().h(27).min_w(0).gap(5).px(6).rounded(5).items_center().tab_stop(true)
      .text_size(12).text_color(t.muted).hover(el => el.bg(t.hover)).focus(el => el.bg(t.selected))
      .accessibility_label(`Choose model · ${model}`).tooltip(`Choose model · ${model}`)
      .child(icon("cpu", 13))
      .child(div().min_w(0).max_w(flex ? 82 : 200).truncate().child(model))
      .on_click((_event, cx) => view.control("chip:model", cx)))
    .when(Boolean(capabilities.thinkingLevels?.length), el => el.child(
      Button.new("chip-thinking").h_flex().h(27).px(6).gap(5).flex_none().rounded(5).items_center().tab_stop(true)
        .text_size(12).text_color(t.muted).hover(b => b.bg(t.hover).text_color(t.foreground)).focus(b => b.bg(t.selected))
        .accessibility_label(`Choose thinking level · ${level}`).tooltip(`Thinking level · ${level}`)
        .child(icon("sparkles", 13))
        .when(width >= 225, b => b.child(div().max_w(80).truncate().child(level)))
        .on_click((_event, cx) => view.control("chip:thinking", cx))))
    .when(Boolean(context), el => el.child(h_flex().id("zen-context-meter").h(27).px(4).items_center().flex_none()
      .accessibility_label(context).tooltip(context).child(ring(percent, t))))
    .child(div().flex_1())
    .child(Popover.new("zen-chat-options-menu").anchor("bottom_right").open(Boolean(view.zenOptions))
      .on_open_change((open, cx) => { view.zenOptions = open; cx.notify(); })
      .trigger(trigger).content(options));
}
