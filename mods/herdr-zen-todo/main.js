import { View, div, svg } from "gpui-kit";
import { Button, Input, InputState, h_flex, v_flex } from "gpui-base";
import { checking, focused, nextCommand, panes, props, run, spaces, theme } from "herdr";
import { changeBoard, emptyBoard, groups, INBOX, MAX_CATEGORY, MAX_TASK, readBoard } from "./model.js";

const MOD = "herdr-zen-todo";
const KEY = "zen-todo-board-v1";
const ICONS = "mods/workspace-chrome";
const line = value => div().min_w(0).truncate().child(value);
const glyph = (name, size, tone) => svg(`${ICONS}/${name}.svg`).size(size).flex_none().text_color(tone);
const idFor = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 11)}`;
const addForm = category => ({ type: "add-task", category });

function button(id, title, action, t) {
  return Button.new(id).h_flex().h(27).px(7).gap(4).min_w(0).items_center().rounded(4).tab_stop(true)
    .text_size(12).text_color(t.muted).accessibility_label(title)
    .hover(el => el.bg(t.hover).text_color(t.foreground)).focus(el => el.bg(t.selected).text_color(t.foreground))
    .on_click(action);
}

function iconButton(id, title, icon, action, t) {
  return button(id, title, action, t).w(26).px(0).flex_none().justify_center().tooltip(title)
    .child(glyph(icon, 13, t.muted));
}

export default class ZenTodo extends View {
  init(_props, cx) {
    this.spaceId = props()?.spaceId;
    this.form = addForm(INBOX);
    this.input = InputState.new({ placeholder: "Task or category name" });
    this.input.on("submit", (_event, cx) => this.submit(cx));
    this.input.on("change", (_event, cx) => {
      if (this.error) { this.error = null; cx.notify(); }
    });
    if (!checking()) {
      cx.timer.after(120, () => {
        const pane = this.projectPane(spaces().find(space => space.id === this.spaceId));
        if (pane && !pane.name) run("pane.rename", { pane: pane.pane, name: "Todo" });
        if (pane && pane.pane === focused()?.pane) this.input.focus();
      });
      cx.spawn(async () => {
        for (;;) if (await nextCommand() === "focus" && this.project()) this.input.focus();
      });
    }
  }

  project() {
    if (checking()) return { name: "Project" };
    const project = spaces().find(space => space.id === this.spaceId);
    return this.projectPane(project) ? project : null;
  }

  projectPane(project) {
    if (!project) return null;
    // The full machine-qualified space ID is also the mod's storage namespace.
    const tabs = new Set(project.tabs.map(tab => tab.id));
    return panes().find(pane => pane.mod === MOD && tabs.has(pane.tab)) ?? null;
  }

  board() {
    if (checking()) return emptyBoard();
    try { return readBoard(localStorage.getItem(KEY)); } catch { return null; }
  }

  apply(action, cx) {
    if (checking() || !this.project()) return false;
    const board = this.board();
    if (!board) return false;
    const next = changeBoard(board, action);
    if (next === board) return false;
    try { localStorage.setItem(KEY, JSON.stringify(next)); }
    catch {
      this.error = "Couldn’t save the list. Your previous tasks are unchanged.";
      cx.notify();
      return false;
    }
    cx.notify();
    return true;
  }

  begin(form, cx, text = "") {
    this.form = form;
    this.error = null;
    this.picking = false;
    this.confirm = false;
    this.input.set_value(text);
    this.input.focus();
    this.input.set_selected_range({ start: 0, end: text.length });
    cx.notify();
  }

  submit(cx) {
    const { type, category, id } = this.form;
    const text = this.input.value().trim();
    const isCategory = type.endsWith("category");
    if (!text || text.length > (isCategory ? MAX_CATEGORY : MAX_TASK)) {
      this.error = !text ? `Enter a ${isCategory ? "category name" : "task"}.` : `Keep it under ${isCategory ? MAX_CATEGORY : MAX_TASK} characters.`;
      cx.notify();
      return;
    }
    if (!this.apply({ type, id: id ?? idFor(), text, category }, cx)) {
      this.error ??= isCategory ? "Use a unique category name, or remove an unused category." : "This task couldn’t be saved.";
      cx.notify();
      return;
    }
    if (type === "add-task") {
      const group = this.board()?.categories.find(item => item.id === category);
      if (group?.collapsed) this.apply({ type: "toggle-category", id: category }, cx);
    }
    this.begin(addForm(category ?? INBOX), cx);
  }

  editor(board, t) {
    const { type, category, id } = this.form;
    const task = type.endsWith("task");
    const add = type.startsWith("add-");
    const group = board.categories.find(item => item.id === category);
    const title = type === "add-task" ? "New task" : type === "edit-task" ? "Edit task"
      : type === "add-category" ? "New category" : "Rename category";
    const cancel = (_event, cx) => this.begin(addForm(INBOX), cx);
    const commit = (_event, cx) => this.submit(cx);
    return v_flex().id("todo-editor").gap(5).flex_none()
      .child(h_flex().items_center().justify_between().gap(4)
        .child(div().text_size(12).text_color(t.muted).child(title))
        .when(!add || !task, el => el.child(button("todo-cancel", "Cancel", cancel, t).child("Cancel"))))
      .child(h_flex().min_w(0).items_center().gap(3)
        .child(div().h(33).min_w(0).flex_1().px(2).border_b(1).border_color(t.accent).items_center().flex()
          .child(Input.new(this.input).w_full().h_full().text_size(13).text_color(t.foreground)))
        .child(button("todo-save", add ? `Add ${task ? "task" : "category"}` : "Save changes", commit, t)
          .flex_none().text_color(t.accent).font_semibold().child(add ? "Add" : "Save")))
      .when(task, el => el.child(button("todo-pick-category", `Category: ${group?.text ?? "Inbox"}`,
        (_event, cx) => { this.picking = !this.picking; cx.notify(); }, t).self_start().max_w_full()
        .child(glyph(this.picking ? "chevron-down" : "chevron-right", 11, t.muted)).child(line(group?.text ?? "Inbox"))))
      .when(task && this.picking, el => el.child(v_flex().id("todo-category-choices").max_h(112).min_h(0)
        .overflow_y_scrollbar().mode("hover").gap(1).children(board.categories.map(item =>
          button(`todo-choose-${item.id}`, item.text, (_event, cx) => {
            this.form = { ...this.form, category: item.id };
            this.picking = false;
            this.input.focus();
            cx.notify();
          }, t).justify_start().flex_none().selected(item.id === category)
            .when(item.id === category, btn => btn.bg(t.selected)).child(line(item.text))))))
      .when(!add, el => el.child(h_flex().items_center().gap(6).min_w(0)
        .child(button("todo-delete", this.confirm ? "Confirm deletion" : `Delete ${task ? "task" : "category"}`, (_event, cx) => {
          if (!this.confirm) { this.confirm = true; cx.notify(); return; }
          if (this.apply({ type: task ? "remove-task" : "remove-category", id }, cx)) this.begin(addForm(INBOX), cx);
        }, t).flex_none().text_color(t.blocked).child(this.confirm ? "Confirm delete" : "Delete"))
        .when(this.confirm && !task, note => note.child(line("Tasks move to Inbox").text_size(12).text_color(t.muted)))))
      .when(Boolean(this.error), el => el.child(div().text_size(12).text_color(t.blocked).child(this.error)));
  }

  taskRow(task, t) {
    const edit = (_event, cx) => this.begin({ type: "edit-task", id: task.id, category: task.category }, cx, task.text);
    return h_flex().id(`todo-task-${task.id}`).min_w(0).min_h(32).flex_none().items_center().gap(3)
      .child(button(`todo-check-${task.id}`, `${task.done ? "Reopen" : "Complete"}: ${task.text}`,
        (_event, cx) => this.apply({ type: "toggle-task", id: task.id }, cx), t)
        .size(27).px(0).justify_center().flex_none().selected(task.done)
        .child(div().size(14).flex_none().rounded(3).border_1().border_color(task.done ? t.accent : t.muted)
          .flex().items_center().justify_center()
          .when(task.done, el => el.child(glyph("check", 11, t.accent)))))
      .child(button(`todo-edit-${task.id}`, `Edit task: ${task.text}`, edit, t).flex_1().justify_start().px(4)
        .tooltip(task.text).text_size(13).text_color(task.done ? t.muted : t.foreground)
        .child(line(task.text).when(task.done, el => el.line_through())));
  }

  groupRow(group, t) {
    const { id, text, tasks, collapsed } = group;
    const open = tasks.filter(task => !task.done).length;
    return v_flex().id(`todo-group-${id}`).min_w(0).flex_none().gap(2)
      .child(h_flex().min_w(0).items_center().justify_between().gap(2).border_b(1).border_color(t.border).pb(2)
        .child(button(`todo-fold-${id}`, `${collapsed ? "Expand" : "Collapse"} ${text}, ${open} open`,
          (_event, cx) => this.apply({ type: "toggle-category", id }, cx), t)
          .flex_1().justify_start().font_semibold().text_color(t.foreground).px(4)
          .child(glyph(collapsed ? "chevron-right" : "chevron-down", 12, t.muted))
          .child(line(text)).child(div().flex_none().ml(2).text_size(11).text_color(t.muted).child(String(open))))
        .child(iconButton(`todo-add-${id}`, `Add task to ${text}`, "plus",
          (_event, cx) => this.begin(addForm(id), cx), t))
        .when(id !== INBOX, el => el.child(iconButton(`todo-category-${id}`, `Edit category: ${text}`, "square-pen",
          (_event, cx) => this.begin({ type: "rename-category", id }, cx, text), t))))
      .when(!collapsed && !tasks.length, el => el.child(div().pl(31).pt(4).pb(5).text_size(12).text_color(t.muted).child("No tasks yet")))
      .when(!collapsed, el => el.children(tasks.map(task => this.taskRow(task, t))));
  }

  render() {
    const t = theme();
    const project = this.project();
    const board = project && this.board();
    const root = v_flex().id(MOD).size_full().min_w(0).min_h(0).items_center().bg(t.background).text_color(t.foreground)
      .on_key_down((event, cx) => {
        if (event.key !== "escape" || (!this.picking && this.form.type === "add-task")) return;
        this.begin(addForm(INBOX), cx);
        cx.stop_propagation();
      });
    return root.child(v_flex().w_full().max_w(640).h_full().min_h(0).px(14).pt(10).gap(9)
      .child(h_flex().min_w(0).items_center().justify_between().gap(4).flex_none()
        .child(v_flex().min_w(0).gap(1)
          .child(line("Zen Todo").font_family("Noto Serif").text_size(26).line_height("34px"))
          .when(Boolean(project), el => el.child(line(project.name).text_size(12).text_color(t.muted).tooltip(project.name))))
        .child(svg(`mods/${MOD}/garden.svg`).w(113).h(50).flex_initial().text_color(t.accent)))
      .when(!project || !board, el => el.child(div().text_size(13).text_color(t.muted)
        .child(project ? "This saved list couldn’t be read. Its data hasn’t been changed."
          : "Open Zen: Todo from the owning project on this computer.")))
      .when(Boolean(board), el => el
        .child(this.editor(board, t))
        .child(h_flex().justify_between().items_center().gap(4).flex_none()
          .child(div().text_size(12).text_color(t.muted).child("Categories"))
          .child(button("todo-new-category", "New category", (_event, cx) => this.begin({ type: "add-category" }, cx), t)
            .child(glyph("plus", 12, t.accent)).child(line("Category"))))
        .child(v_flex().id("todo-lists").w_full().flex_1().min_h(0).pb(10).gap(11)
          .overflow_y_scrollbar().mode("hover").children(groups(board).map(group => this.groupRow(group, t))))));
  }
}
