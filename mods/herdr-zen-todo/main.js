import { View, div, svg } from "gpui-kit";
import { Button, Input, InputState, ScrollHandle, h_flex, v_flex } from "gpui-base";
import { checking, exec, focused, nextCommand, notify, panes, props, readTextFile, run, spaces, theme, window, writeTextFile } from "herdr";
import { emptyBoard, INBOX, MAX_CATEGORY, MAX_TASK, readBoard } from "./model.js";
import { fieldRows } from "./field-rows.js";
import { clipboardImport, fileBoard, importTodo, patchTodo } from "./markdown.js";
import { TODO_FILE_LIMIT, TodoFile, todoPath } from "./file-session.js";

const MOD = "herdr-zen-todo";
const KEY = "zen-todo-board-v1";
const ICONS = "mods/workspace-chrome";
const IMPORT_ERRORS = {
  empty: "There’s no Markdown text on the clipboard.",
  invalid: "The clipboard doesn’t contain readable Markdown text.",
  unclosed: "Close any open code fences or comments before importing.",
  "front-matter": "Paste without the YAML header, or import into an empty TODO.md.",
  duplicate: "This Markdown is already in TODO.md.",
  "too-large": "That import would make TODO.md too large for this pane.",
};
const line = value => div().min_w(0).truncate().child(value);
const glyph = (name, size, tone) => svg(`${ICONS}/${name}.svg`).size(size).flex_none().text_color(tone);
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
    this.form = null;
    this.folded = new Set();
    this.scroll = ScrollHandle.new();
    this.focus = cx.focus_handle();
    if (!checking()) {
      cx.timer.after(120, () => {
        const pane = this.projectPane(spaces().find(space => space.id === this.spaceId));
        if (pane && !pane.name) run("pane.rename", { pane: pane.pane, name: "Todo" });
        if (pane && pane.pane === focused()?.pane) this.focus.focus();
      });
      cx.timer.every(1600, cx => {
        if (window()?.visible !== false && this.project()?.active) this.refreshFile(cx);
      });
      cx.spawn(async () => {
        for (;;) if (await nextCommand() === "focus" && this.project()) (this.input ?? this.focus).focus();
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

  refreshFile(cx) {
    if (checking() || this.refreshing) return;
    const project = this.project();
    if (!project) return;
    this.refreshing = true;
    cx.spawn(async cx => {
      try {
        if (!this.file && !this.pathUnavailable) {
          const { folder, machine } = project;
          const git = folder && await exec("git", ["rev-parse", "--show-toplevel"], { cwd: folder, on: machine, timeout: 2500 }).catch(() => null);
          const path = todoPath(folder, git?.code === 0 ? git.stdout.trim() : null);
          if (!path) { this.pathUnavailable = true; cx.notify(); return; }
          this.file = new TodoFile(path, name => readTextFile(name, { on: machine }), machine ? null : writeTextFile);
          try { this.legacy = readBoard(localStorage.getItem(KEY)); } catch { this.legacy = null; }
        }
        if (this.file && await this.file.refresh()) cx.notify();
      } finally { this.refreshing = false; }
    });
  }

  board() {
    if (checking()) return emptyBoard();
    if (this.file?.state !== "ready" || this.file.raw?.length > TODO_FILE_LIMIT) return null;
    if (!this.memo || this.memo.raw !== this.file.raw) {
      this.memo = { raw: this.file.raw, board: fileBoard(this.file.raw, name => this.folded.has(name)) };
    }
    return this.memo.board;
  }

  write(expected, transform, cx, saved) {
    if (checking() || !this.project() || !this.file || this.writing) return;
    this.writing = true;
    cx.spawn(async cx => {
      try {
        const result = await this.file.save(expected, transform);
        if (result === "saved") {
          this.error = null;
          saved?.(cx);
        } else {
          this.error = result === "conflict" ? "TODO.md changed. Reopen the item to edit the latest version."
            : result === "invalid" ? "No change saved. Check the name or task."
              : result === "too-large" ? "TODO.md is too large for this pane."
                : "Couldn’t write TODO.md on this computer.";
        }
      } finally { this.writing = false; cx.notify(); }
    });
  }

  apply(action, cx, expected = this.file?.raw, saved) {
    if (action.type === "toggle-category") {
      const name = this.board()?.categories.find(item => item.id === action.id)?.text;
      if (!name) return;
      if (this.folded.has(name)) this.folded.delete(name);
      else this.folded.add(name);
      this.memo = null;
      cx.notify();
      return;
    }
    this.write(expected, raw => patchTodo(raw, action), cx, saved);
  }

  revealDraft(cx) {
    const input = this.input;
    cx.timer.after(24, () => {
      if (!input || input !== this.input) return;
      if (this.draftIndex >= 0) this.scroll.scroll_to_item(this.draftIndex);
      input.focus();
    });
  }

  begin(form, cx, text = "", expected = this.file?.raw) {
    if (this.writing) return;
    if (this.form) { this.revealDraft(cx); return; }
    this.form = { ...form, expected };
    this.error = null;
    this.picking = false;
    this.confirm = false;
    this.menuOpen = false;
    this.categoryMenu = null;
    this.input = InputState.new({ value: text, placeholder: form.type.endsWith("category") ? "Category name…" : "Task…" });
    this.input.on("submit", (_event, cx) => this.submit(cx));
    this.input.on("change", (_event, cx) => {
      if (this.error) { this.error = null; cx.notify(); }
    });
    this.input.set_selected_range({ start: 0, end: text.length });
    cx.notify();
    this.revealDraft(cx);
  }

  finish(cx) {
    this.input?.release();
    this.input = null;
    this.form = null;
    this.picking = false;
    this.confirm = false;
    this.error = null;
    this.focus.focus();
    cx.notify();
  }

  submit(cx) {
    const form = this.form;
    if (!form) return;
    const { type, id, expected = this.file?.raw } = form;
    const category = form.destination ?? form.category;
    const snapshot = type === "add-category" || (type === "add-task" && category === INBOX) ? this.file?.raw : expected;
    const text = this.input.value().trim();
    const isCategory = type.endsWith("category");
    if (!text || text.length > (isCategory ? MAX_CATEGORY : MAX_TASK)) {
      this.error = !text ? `Enter a ${isCategory ? "category name" : "task"}.` : `Keep it under ${isCategory ? MAX_CATEGORY : MAX_TASK} characters.`;
      cx.notify();
      return;
    }
    const name = this.board()?.categories.find(item => item.id === category)?.text;
    this.apply({ type, id, text, category }, cx, snapshot, cx => {
      if (type === "add-task" && name) { this.folded.delete(name); this.memo = null; }
      if (this.form === form) this.finish(cx);
    });
  }

  editor(board, draft, t) {
    const { type, id, expected } = draft.form;
    const category = draft.form.destination ?? draft.form.category;
    const task = type.endsWith("task");
    const add = type.startsWith("add-");
    const group = board.categories.find(item => item.id === category);
    const cancel = (_event, cx) => this.finish(cx);
    const commit = (_event, cx) => this.submit(cx);
    return v_flex().id("todo-editor").gap(3).flex_none().pt(task ? 0 : 5)
      .when(draft.stale, el => el.child(line("Draft · TODO.md changed").text_size(12).text_color(t.muted)))
      .child(h_flex().min_w(0).items_center().gap(4)
        .child(div().w(21).flex_none().flex().justify_center()
          .child(task ? div().size(13).rounded(3).border_1().border_color(t.muted) : glyph("chevron-right", 11, t.muted)))
        .child(div().h(29).min_w(0).flex_1().border_b(1).border_color(t.accent).items_center().flex()
          .child(Input.new(this.input).w_full().h_full().text_size(13).text_color(t.foreground)))
        .child(iconButton("todo-save", add ? `Add ${task ? "task" : "category"}` : "Save changes", "check", commit, t).disabled(draft.stale))
        .child(iconButton("todo-cancel", "Cancel edit", "x", cancel, t)))
      .when(task && !add && !draft.stale, el => el.child(button("todo-pick-category", `Move to category: ${group?.text ?? "Inbox"}`,
        (_event, cx) => { this.picking = !this.picking; cx.notify(); }, t).self_start().ml(24).max_w_full()
        .child(line(`Move to: ${group?.text ?? "Inbox"}`))))
      .when(task && !add && this.picking && !draft.stale, el => el.child(v_flex().id("todo-category-choices").max_h(112).min_h(0)
        .overflow_y_scrollbar().mode("hover").ml(24).gap(1).children(board.categories.map(item =>
          button(`todo-choose-${item.id}`, item.text, (_event, cx) => {
            this.form = { ...this.form, destination: item.id };
            this.picking = false;
            this.input.focus();
            cx.notify();
          }, t).justify_start().flex_none().selected(item.id === category)
            .when(item.id === category, btn => btn.bg(t.selected)).child(line(item.text))))))
      .when(!add && !draft.stale, el => el.child(h_flex().items_center().gap(6).min_w(0).pl(24)
        .child(button("todo-delete", this.confirm ? "Confirm deletion" : `Delete ${task ? "task" : "category"}`, (_event, cx) => {
          if (!this.confirm) { this.confirm = true; cx.notify(); return; }
          this.apply({ type: task ? "remove-task" : "remove-category", id }, cx, expected, cx => this.finish(cx));
        }, t).flex_none().text_color(t.blocked).child(this.confirm ? "Confirm delete" : "Delete"))
        .when(this.confirm && !task, note => note.child(line("Tasks move to Inbox").text_size(12).text_color(t.muted)))))
      .when(Boolean(this.error), el => el.child(div().pl(24).text_size(12).text_color(t.blocked).child(this.error)));
  }

  taskRow(task, t, snapshot) {
    const edit = (_event, cx) => this.begin({ type: "edit-task", id: task.id, category: task.category }, cx, task.text, snapshot);
    const wrap = value => div().min_w(0).w_full().whitespace_normal().child(value);
    return h_flex().id(`todo-task-${task.id}`).min_w(0).min_h(32).flex_none().items_start().gap(3)
      .child(button(`todo-check-${task.id}`, `${task.done ? "Reopen" : "Complete"}: ${task.text}`,
        (_event, cx) => this.apply({ type: "toggle-task", id: task.id }, cx, snapshot), t)
        .disabled(!this.file?.write).size(27).mt(2).px(0).justify_center().flex_none().selected(task.done)
        .child(div().size(14).flex_none().rounded(3).border_1().border_color(task.done ? t.accent : t.muted)
          .flex().items_center().justify_center()
          .when(task.done, el => el.child(glyph("check", 11, t.accent)))))
      .child(button(`todo-edit-${task.id}`, `Edit task: ${task.text}`, edit, t).disabled(!this.file?.write)
        .flex_1().min_w(0).h_auto().min_h(32).justify_start().items_start().px(4).py(7)
        .text_size(13).text_color(task.done ? t.muted : t.foreground)
        .child(v_flex().w_full().min_w(0).gap(1)
          .child(wrap(task.text).line_height("18px").when(task.done, el => el.line_through()))
          .children(task.details.map(note => note ? wrap(note).text_size(12).line_height("16px").text_color(t.muted) : div().h(7)))));
  }

  moreButton(id, title, action, t) {
    return button(id, title, action, t).w(26).px(0).flex_none().justify_center().tooltip(title)
      .child(svg(`mods/${MOD}/more.svg`).size(14).flex_none().text_color(t.muted));
  }

  categoryRow({ group, expanded }, t, snapshot) {
    const { id, text } = group;
    const open = this.categoryMenu === id;
    return v_flex().id(`todo-group-${id}`).min_w(0).w_full().flex_none().pt(6)
      .child(h_flex().min_w(0).items_center().justify_between()
        .child(button(`todo-fold-${id}`, `${expanded ? "Collapse" : "Expand"} ${text}`, (_event, cx) => {
          this.apply({ type: "toggle-category", id }, cx);
          this.categoryMenu = null;
        }, t).h(24).self_start().justify_start().font_semibold().px(3)
          .child(glyph(expanded ? "chevron-down" : "chevron-right", 11, t.muted)).child(line(text)))
        .when(id !== INBOX && Boolean(this.file?.write), el => el.child(this.moreButton(`todo-category-${id}`,
          `Actions for ${text}`, (_event, cx) => { this.categoryMenu = open ? null : id; cx.notify(); }, t))))
      .when(open && id !== INBOX, el => el.child(h_flex().items_center().pl(15).gap(4)
        .child(button(`todo-add-${id}`, `Add task to ${text}`, (_event, cx) => this.begin(addForm(id), cx, "", snapshot), t)
          .child(line("Add task")))
        .child(button(`todo-rename-${id}`, `Edit category: ${text}`, (_event, cx) => {
          this.begin({ type: "rename-category", id }, cx, text, snapshot);
        }, t).child(line("Edit category")))));
  }

  listRow(row, board, t, snapshot) {
    if (row.kind === "category") return this.categoryRow(row, t, snapshot);
    if (row.kind === "editor") return this.editor(board, row, t);
    if (row.kind === "task") return this.taskRow(row.task, t, snapshot);
    return h_flex().min_w(0).pt(8).flex_none()
      .child(button("todo-toggle-completed", `${row.open ? "Hide" : "Show"} ${row.count} completed tasks`, (_event, cx) => {
        this.showDone = !row.open;
        cx.notify();
      }, t).px(3).font_semibold().child(glyph(row.open ? "chevron-down" : "chevron-right", 11, t.muted)).child("Completed"));
  }

  previewImport(snapshot, incoming, cx) {
    this.clearRequest = null;
    const plan = clipboardImport(snapshot, incoming);
    this.importRequest = plan.status === "ready" ? { snapshot, incoming, plan } : null;
    this.error = IMPORT_ERRORS[plan.status] ?? null;
    cx.notify();
  }

  importPreview(request, snapshot, t) {
    const { incoming, plan } = request;
    const firstLines = incoming.trimStart().split(/\r\n|\n|\r/, 4).slice(0, 3);
    const stale = snapshot !== request.snapshot;
    const summary = `${plan.tasks} ${plan.tasks === 1 ? "task" : "tasks"}, ${plan.categories} ${plan.categories === 1 ? "category" : "categories"}`;
    return v_flex().gap(4).p(7).bg(t.surface)
      .child(div().text_size(12).whitespace_normal().child(stale ? "TODO.md changed. Review the import again."
        : `Add ${summary} and any accompanying notes to this project’s TODO.md?`))
      .child(v_flex().gap(1).pb(2).children(firstLines.map(text => line(text).text_size(12).text_color(t.muted))))
      .child(h_flex().items_center().gap(5)
        .child(button("todo-import-cancel", "Cancel Markdown import", (_event, cx) => {
          this.importRequest = null;
          cx.notify();
        }, t).child("Cancel"))
        .child(button("todo-import-confirm", stale ? "Review import again" : "Append clipboard Markdown", (_event, cx) => {
          if (stale) return this.previewImport(snapshot, incoming, cx);
          this.write(request.snapshot, () => plan.text, cx, () => {
            this.importRequest = null;
            notify({ title: "Imported into TODO.md", timeout: 1700 });
          });
        }, t).text_color(t.accent).child(stale ? "Review again" : "Import Markdown")));
  }

  boardActions(board, snapshot, t) {
    const folders = board.categories.length - 1;
    const tasks = board.tasks.length;
    const canClear = Boolean(this.file?.write) && Boolean(tasks || folders);
    const request = this.clearRequest;
    const writable = Boolean(this.file?.write);
    const menuButton = (id, name, action) => button(id, name, (event, cx) => {
      this.menuOpen = false;
      action(event, cx);
      cx.notify();
    }, t).w_full().justify_start().child(line(name));
    return v_flex().gap(4).flex_none()
      .when(this.menuOpen, el => el.child(v_flex().self_end().w(156).max_w_full().p(3).gap(1).bg(t.surface)
        .border_1().border_color(t.border)
        .when(writable, list => list.child(menuButton("todo-new-category", "New category", (_event, cx) => this.begin({ type: "add-category" }, cx))))
        .child(menuButton("todo-copy-markdown", "Copy Markdown", (_event, cx) => {
          if (typeof snapshot !== "string") return;
          cx.write_to_clipboard(snapshot);
          notify({ title: "Copied TODO.md", timeout: 1700 });
        }).disabled(typeof snapshot !== "string"))
        .when(writable, list => list.child(menuButton("todo-paste-markdown", "Import Markdown", (_event, cx) => {
          this.previewImport(snapshot, cx.read_from_clipboard(), cx);
        })))
        .when(writable, list => list.child(menuButton("todo-clear-all", "Clear all", () => {
          if (!canClear) return;
          this.importRequest = null;
          this.clearRequest = { snapshot, tasks, folders };
        }).disabled(!canClear || Boolean(request))))))
      .when(Boolean(this.importRequest), el => el.child(this.importPreview(this.importRequest, snapshot, t)))
      .when(Boolean(request), el => el.child(v_flex().gap(4).p(7).bg(t.surface)
        .child(div().text_size(12).whitespace_normal().child(`Remove ${request.tasks} ${request.tasks === 1 ? "task" : "tasks"} and ${request.folders} ${request.folders === 1 ? "category" : "categories"} from TODO.md? Other Markdown stays.`))
        .child(h_flex().items_center().gap(5)
          .child(button("todo-clear-cancel", "Cancel clear all", (_event, cx) => {
            this.clearRequest = null;
            cx.notify();
          }, t).child("Cancel"))
          .child(button("todo-clear-confirm", "Confirm clear all", (_event, cx) => {
            this.clearRequest = null;
            this.apply({ type: "clear-all" }, cx, request.snapshot, cx => {
              this.folded.clear();
              this.memo = null;
              this.finish(cx);
            });
            cx.notify();
          }, t).text_color(t.blocked).child("Clear all")))));
  }

  render(cx) {
    const t = theme();
    const project = this.project();
    if (project && !this.file && !this.pathUnavailable) this.refreshFile(cx);
    const board = project && this.board();
    const snapshot = this.file?.raw;
    const writable = checking() || Boolean(this.file?.write);
    const rows = board ? fieldRows(board, snapshot, this.form, this.showDone) : [];
    this.draftIndex = rows.findIndex(row => row.kind === "editor");
    const canImport = board && this.file?.write && this.legacy?.tasks.length && importTodo(snapshot, this.legacy) !== null;
    const status = !project ? "Open Zen: Todo from the owning project on this computer."
      : this.pathUnavailable ? "This project has no usable folder for TODO.md."
        : this.file?.state === "unavailable" ? "Couldn’t read TODO.md."
          : snapshot?.length > TODO_FILE_LIMIT ? "TODO.md is too large to show in this pane."
            : "Loading TODO.md…";
    const root = v_flex().id(MOD).track_focus(this.focus).size_full().min_w(0).min_h(0).items_center().bg(t.background).text_color(t.foreground)
      .on_key_down((event, cx) => {
        if (event.key === "tab") {
          if (event.modifiers.shift) globalThis.window.focus_prev();
          else globalThis.window.focus_next();
        } else if (event.key === "escape" && (this.clearRequest || this.importRequest)) {
          this.clearRequest = null;
          this.importRequest = null;
          cx.notify();
        } else if (event.key === "escape" && (this.menuOpen || this.categoryMenu)) {
          this.menuOpen = false;
          this.categoryMenu = null;
          cx.notify();
        } else if (event.key === "escape" && this.form) {
          this.finish(cx);
        } else return;
        cx.stop_propagation();
      });
    return root.child(v_flex().w_full().max_w(640).h_full().min_h(0).px(14).pt(14)
      .child(h_flex().min_w(0).items_center().justify_center().relative().flex_none().pb(12)
        .child(v_flex().items_center().min_w(0).gap(3).px(28)
          .child(line("Todo").font_family("Noto Serif").text_size(25).line_height("32px"))
          .child(svg(`mods/${MOD}/rake.svg`).w(43).h(10).flex_none().opacity(.62).text_color(t.accent)))
        .when(Boolean(board), el => el.child(this.moreButton("todo-actions", "Todo actions", (_event, cx) => {
          this.menuOpen = !this.menuOpen;
          cx.notify();
        }, t).absolute().top(0).right(0))))
      .when(!board, el => el.child(div().text_size(13).text_color(t.muted).child(status)))
      .when(Boolean(board), el => el
        .when(Boolean(this.menuOpen || this.importRequest || this.clearRequest), panel => panel.child(this.boardActions(board, snapshot, t)))
        .when(!writable, panel => panel.child(div().text_size(12).text_color(t.muted).child("Remote TODO.md · edit it in the project terminal.")))
        .when(Boolean(this.error && !this.form), panel => panel.child(div().text_size(12).text_color(t.blocked).child(this.error)))
        .when(Boolean(canImport), panel => panel.child(button("todo-import", "Import local tasks", (_event, cx) => {
          this.write(snapshot, raw => importTodo(raw, this.legacy), cx);
        }, t).self_start().max_w_full().tooltip("Write your old local tasks into this project’s TODO.md")
          .child(line(`Import ${this.legacy.tasks.length} local tasks`))))
        .child(v_flex().id("todo-lists").w_full().max_w(330).self_center().flex_1().min_h(0).pb(10)
          .overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
          .children(rows.map(row => this.listRow(row, board, t, snapshot))))
        .child(h_flex().w_full().flex_none().h(35).justify_between().items_center().gap(6).border_t(1).border_color(t.border)
          .when(writable, dock => dock.child(button("todo-add-inbox", "Add task to Inbox", (_event, cx) => this.begin(addForm(INBOX), cx), t)
            .px(3).child(glyph("plus", 12, t.muted)).child(line("Add task"))))
          .child(div().flex_1())
          .child(line("TODO.md").text_size(11).text_color(t.muted).tooltip(this.file?.path ?? project.name)))));
  }
}
