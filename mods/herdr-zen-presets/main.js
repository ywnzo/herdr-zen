import { View, div } from "gpui-kit";
import { Button, h_flex, Input, InputState, ScrollHandle, v_flex } from "gpui-base";
import { checking, closeOverlay, focused, notify, openOverlay, panes, props, run, setShared, shared, spaces, theme } from "herdr";
import { PRESETS_KEY, presetLayout, projectTerminals, resolvePreset, savePreset, WINDOW_KEY } from "./model.js";

const LIMIT = 3;
const store = () => shared(PRESETS_KEY) ?? {};
const close = () => closeOverlay(props().overlay);
const terminalName = pane => pane.name || pane.title || pane.program?.name || "Terminal";

function button(id, title, action, t) {
  return Button.new(id).h(28).px(8).rounded(5).text_size(12).text_color(t.foreground)
    .tab_stop(true).focus(el => el.border_1().border_color(t.accent))
    .hover(el => el.bg(t.hover)).child(div().min_w(0).truncate().child(title)).on_click(action);
}

export default class Presets extends View {
  init(_props, cx) {
    const options = props() ?? {};
    if (options.header) {
      if (!checking()) cx.timer.after(75, () => run("pane.focus", { terminal: options.terminal }));
      return;
    }
    this.project = spaces().find(space => space.active)?.id;
    this.focus = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.index = 0;
    this.focus.focus();
    cx.timer.after(80, () => { if (!this.draft) this.focus.focus(); });
  }

  close() {
    const overlay = props()?.overlay;
    if (props()?.header && shared(WINDOW_KEY) === overlay) setShared(WINDOW_KEY, null);
  }

  entries() {
    return store()[this.project] ?? [];
  }

  context() {
    const project = spaces().find(space => space.id === this.project);
    return { project, terminals: project ? projectTerminals(project, panes()) : [] };
  }

  edit(preset, cx) {
    const { terminals } = this.context();
    const current = focused()?.terminal;
    this.draft = preset ? { ...preset, terminals: [...preset.terminals] } : {
      id: null, direction: "row", terminals: current && terminals.some(pane => pane.terminal === current) ? [current] : [],
    };
    this.name = InputState.new({ placeholder: "Preset name", value: preset?.name ?? "" });
    this.name.on("submit", (_event, cx) => this.save(cx));
    this.name.on("change", (_event, cx) => cx.notify());
    this.name.focus();
    cx.timer.after(1, () => this.name?.focus());
    cx.notify();
  }

  back(cx) {
    this.draft = null;
    this.name = null;
    this.focus.focus();
    cx.notify();
  }

  valid(terminals) {
    return Boolean(this.name.value().trim() && this.draft.terminals.length && resolvePreset(this.draft, terminals));
  }

  save(cx) {
    const { project, terminals } = this.context();
    if (!project || !this.valid(terminals)) return;
    const preset = { ...this.draft, id: this.draft.id ?? `p${Date.now().toString(36)}`,
      name: this.name.value().trim() };
    setShared(PRESETS_KEY, savePreset(store(), this.project, preset));
    this.back(cx);
  }

  toggle(terminal, cx) {
    const selected = this.draft.terminals;
    if (selected.includes(terminal)) this.draft.terminals = selected.filter(id => id !== terminal);
    else if (selected.length < LIMIT) this.draft.terminals = [...selected, terminal];
    cx.notify();
  }

  clearMissing(terminals, cx) {
    const available = new Set(terminals.map(pane => pane.terminal));
    this.draft.terminals = this.draft.terminals.filter(id => available.has(id));
    cx.notify();
  }

  apply(preset, cx) {
    const { terminals } = this.context();
    if (!resolvePreset(preset, terminals)) {
      this.edit(preset, cx);
      return;
    }
    close();
    const overlay = openOverlay({ kind: "window", key: WINDOW_KEY, width: 0.88, height: 0.76, layout: presetLayout(preset) });
    if (overlay) setShared(WINDOW_KEY, overlay);
    else notify({ title: "Couldn't open the preset", level: "warning" });
  }

  remove(cx) {
    setShared(PRESETS_KEY, { ...store(), [this.project]: this.entries().filter(item => item.id !== this.draft.id) });
    this.back(cx);
  }

  title(text, t, action = close) {
    return h_flex().flex_shrink_0().items_center().justify_between().gap(8).px(6)
      .child(div().min_w(0).truncate().text_size(14).font_semibold().child(text))
      .child(button("zen-preset-close", "Close", action, t));
  }

  editor(t, terminals) {
    const missing = this.draft.terminals.length && !resolvePreset(this.draft, terminals);
    const choices = terminals.map(pane => {
      const index = this.draft.terminals.indexOf(pane.terminal);
      const disabled = index < 0 && this.draft.terminals.length >= LIMIT;
      return button(`zen-preset-terminal:${pane.terminal}`, terminalName(pane), (_event, cx) => this.toggle(pane.terminal, cx), t)
        .h_flex().w_full().h(31).justify_start().min_w(0).gap(7)
        .accessibility_label(`${terminalName(pane)}${index >= 0 ? `, selected ${index + 1}` : ""}`)
        .when(index >= 0, el => el.bg(t.selected).child(div().text_size(11.5).text_color(t.accent).child(String(index + 1))))
        .disabled(disabled);
    });
    return v_flex().id("zen-preset-editor").track_focus(this.focus).w_full().min_h(0)
      .p(10).gap(7).bg(t.popover).text_color(t.foreground)
      .on_key_down((event, cx) => {
        if (event.key !== "tab") return;
        if (event.modifiers.shift) globalThis.window.focus_prev();
        else globalThis.window.focus_next();
        cx.stop_propagation();
      })
      .child(this.title(this.draft.id ? "Edit preset" : "New preset", t, (_event, cx) => this.back(cx)))
      .child(Input.new(this.name).h(32).w_full().text_size(13).tab_stop(true).bg(t.background))
      .child(h_flex().gap(5).items_center().flex_shrink_0()
        .children([["row", "Side by side"], ["column", "Stacked"]].map(([value, name]) =>
          button(`zen-preset-direction-${value}`, name, (_event, cx) => { this.draft.direction = value; cx.notify(); }, t)
            .when(this.draft.direction === value, el => el.bg(t.selected)))))
      .child(div().px(7).text_size(11.5).text_color(t.muted).child("Select up to three live terminals. Selection order sets their position."))
      .when(missing, el => el.child(button("zen-preset-missing", "Remove unavailable terminals from this preset",
        (_event, cx) => this.clearMissing(terminals, cx), t).text_color(t.working)))
      .child(v_flex().id("zen-preset-terminals").max_h(206).min_h(0).overflow_y_scrollbar().mode("hover").children(choices))
      .child(h_flex().gap(5).justify_end()
        .when(Boolean(this.draft.id), el => el.child(button("zen-preset-delete", "Delete preset", (_event, cx) => this.remove(cx), t).text_color(t.blocked)))
        .child(button("zen-preset-cancel", "Cancel", (_event, cx) => this.back(cx), t))
        .child(button("zen-preset-save", "Save", (_event, cx) => this.save(cx), t).bg(t.selected).disabled(!this.valid(terminals))));
  }

  render() {
    const t = theme();
    if (props()?.header) {
      return this.title(props().header, t).size_full().bg(t.chrome).text_color(t.foreground);
    }
    const { project, terminals } = this.context();
    if (this.draft) return this.editor(t, terminals);
    const presets = this.entries();
    this.index = Math.min(this.index, presets.length);
    const choose = (index, cx) => {
      if (index === presets.length) this.edit(null, cx);
      else this.apply(presets[index], cx);
    };
    return v_flex().id("zen-presets").track_focus(this.focus).w_full().p(10).gap(6).bg(t.popover).text_color(t.foreground)
      .on_key_down((event, cx) => {
        if (event.key === "escape") close();
        else if (event.key === "enter" && event.modifiers.control && presets[this.index]) this.edit(presets[this.index], cx);
        else if (event.key === "enter" && project) choose(this.index, cx);
        else if (event.key === "down" || event.key === "up") {
          this.index = (this.index + (event.key === "down" ? 1 : -1) + presets.length + 1) % (presets.length + 1);
          this.scroll.scroll_to_item(this.index);
          cx.notify();
        } else return;
        cx.stop_propagation();
      })
      .child(this.title(project ? `Presets · ${project.name}` : "Presets", t))
      .when(!project, el => el.child(div().px(7).py(8).text_size(13).text_color(t.muted).child("Open a project to use presets")))
      .when(Boolean(project), el => el.child(v_flex().id("zen-preset-list").max_h(320).min_h(0).overflow_y_scrollbar()
        .mode("hover").track_scroll(this.scroll)
        .children(presets.map((preset, index) => h_flex().items_center().h(33).gap(4).rounded(5)
          .when(index === this.index, item => item.bg(t.selected))
          .child(button(`zen-preset:${preset.id}`, preset.name, (_event, cx) => choose(index, cx), t)
            .h_flex().flex_1().min_w(0).justify_start())
          .child(button(`zen-preset-edit:${preset.id}`, "Edit", (_event, cx) => this.edit(preset, cx), t))))
        .child(button("zen-new-preset", "New preset…", (_event, cx) => this.edit(null, cx), t)
          .h_flex().w_full().justify_start().when(this.index === presets.length, item => item.bg(t.selected)))))
      .when(presets.length > 0, el => el.child(div().px(7).text_size(11.5).text_color(t.muted).child("↑ ↓ Navigate    Enter Open    Ctrl+Enter Edit")));
  }
}
