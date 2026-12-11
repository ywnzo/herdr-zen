import { div } from "gpui-kit";
import { Button, Input, InputState, h_flex, v_flex } from "gpui-base";
import { closeOverlay, run, shared, setShared, spaces, theme } from "herdr";
import {
  deleteFolder, emptyFolders, FOLDERS_KEY, foldersFor, moveProject, projectPosition, reorderProject, saveFolder,
} from "./folders.js";

const COLORS = [
  ["Default", null], ["Red", "ansi1"], ["Amber", "ansi3"], ["Green", "ansi2"],
  ["Teal", "ansi6"], ["Blue", "ansi4"], ["Violet", "ansi5"],
];
const TITLES = {
  newFolder: "New folder", folder: "Edit folder", session: "Edit session", project: "Edit project",
};

export const SESSION_COLORS = "herdr-zen.session-colors";
export const PROJECT_COLORS = "space.colors";
export const loadFolders = () => shared(FOLDERS_KEY) ?? emptyFolders();
export const resolveColor = (t, value) => typeof value === "string" && (/^#[0-9a-f]{6}$/i.test(value) || t[value])
  ? (t[value] ?? value) : null;

function saveColor(key, id, color) {
  const values = { ...(shared(key) ?? {}) };
  if (color) values[id] = color;
  else if (key === PROJECT_COLORS) values[id] = "dim";
  else delete values[id];
  setShared(key, values);
}

function button(id, title, action, t) {
  return Button.new(id).h(28).px(10).rounded(5).text_size(12).tab_stop(true)
    .text_color(t.foreground).hover(el => el.bg(t.hover))
    .focus(el => el.border_1().border_color(t.accent)).child(title).on_click(action);
}

export class Editor {
  constructor(target, overlay, cx, returnTo) {
    this.target = target;
    this.machine = spaces().find(space => space.active)?.machine ?? null;
    this.overlay = overlay;
    this.returnTo = returnTo;
    this.focus = cx.focus_handle();
    this.color = target.color ?? null;
    this.offset = 0;
    if (target.kind === "deleteFolder") {
      this.focus.focus();
      cx.timer.after(100, () => this.focus.focus());
      return;
    }
    this.name = InputState.new({ value: target.name ?? "", placeholder: "Name" });
    this.name.on("submit", (_event, cx) => this.save(cx));
    this.name.set_selected_range({ start: 0, end: (target.name ?? "").length });
    this.name.focus();
    cx.timer.after(100, () => this.name.focus());
  }

  finish(cx) {
    if (this.returnTo) this.returnTo(cx);
    else closeOverlay(this.overlay);
  }

  keys(panel) {
    return panel.track_focus(this.focus).on_key_down((event, cx) => {
      if (event.key === "escape") this.finish(cx);
      else if (event.key === "tab") {
        if (event.modifiers.shift) globalThis.window.focus_prev();
        else globalThis.window.focus_next();
      } else return;
      cx.stop_propagation();
    });
  }

  save(cx) {
    const { kind, id, parent } = this.target;
    if (kind === "deleteFolder") {
      const tree = loadFolders();
      const next = deleteFolder(tree, id);
      if (next !== tree) setShared(FOLDERS_KEY, next);
      this.finish(cx);
      return;
    }
    const name = this.name.value().trim();
    if (kind === "newFolder" && !name) return;
    if (kind === "newFolder" || kind === "folder") {
      const tree = loadFolders();
      const folderId = id ?? `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      if (kind === "newFolder" || tree.folders[id]) {
        const next = saveFolder(tree, folderId, {
          name: name || tree.folders[id]?.name, color: this.color,
        }, parent, this.machine);
        if (next !== tree) setShared(FOLDERS_KEY, parent ? saveFolder(next, parent, { folded: false }) : next);
      }
    } else if (kind === "session") {
      if (name !== this.target.name) run("pane.rename", { pane: id, name });
      saveColor(SESSION_COLORS, id, this.color);
    } else if (kind === "project") {
      const currentSpaces = spaces();
      const space = currentSpaces.find(space => space.id === id);
      if (space) {
        if (name !== this.target.name) run("space.rename", { id, name });
        saveColor(PROJECT_COLORS, id, this.color);
        const tree = loadFolders();
        const moved = this.destination === undefined ? tree : moveProject(tree, space, this.destination);
        const ordered = reorderProject(moved, currentSpaces, space, this.offset);
        if (ordered !== tree) setShared(FOLDERS_KEY, ordered);
      }
    }
    this.finish(cx);
  }

  render() {
    const t = theme();
    const { kind, id, parent } = this.target;
    if (kind === "deleteFolder") {
      return this.keys(v_flex().id("zen-delete-folder").w_full().p(15).gap(10).bg(t.popover).text_color(t.foreground))
        .child(div().text_size(15).font_semibold().child(`Delete “${this.target.name}”?`))
        .child(div().text_size(12).text_color(t.muted).child("Projects and subfolders move up one level."))
        .child(h_flex().justify_end().gap(6)
          .child(button("zen-delete-cancel", "Cancel", (_event, cx) => this.finish(cx), t))
          .child(button("zen-delete-confirm", "Delete folder", (_event, cx) => this.save(cx), t).text_color(t.blocked)));
    }
    const panel = this.keys(v_flex().id("zen-editor").w_full().p(15).gap(10).bg(t.popover))
      .text_size(12).text_color(t.foreground)
      .child(div().text_size(15).font_semibold().child(parent ? "New subfolder" : TITLES[kind]))
      .child(h_flex().h(32).items_center().px(8).rounded(6).border_1().border_color(t.input)
        .bg(t.background).child(Input.new(this.name).w_full().text_size(13).tab_stop(true)))
      .child(h_flex().items_center().gap(7)
        .child(div().mr(4).text_color(t.muted).child("Color"))
        .children(COLORS.map(([title, color]) => Button.new(`zen-color-${color ?? "default"}`)
          .size(22).rounded_full().border_1().border_color(this.color === color ? t.foreground : t.border)
          .bg(resolveColor(t, color) ?? t.surface).selected(this.color === color)
          .tab_stop(true).focus(el => el.border_2().border_color(t.accent))
          .accessibility_label(title).tooltip(title)
          .on_click((_e, cx) => { this.color = color; cx.notify(); }))));
    const currentSpaces = kind === "project" ? spaces() : [];
    const space = currentSpaces.find(space => space.id === id);
    if (space) {
      const tree = loadFolders();
      const choices = [[null, { name: "No folder" }], ...foldersFor(tree, space.machine)];
      const current = choices.find(([folder]) => folder && tree.children[`folder:${folder}`]?.includes(`space:${id}`))?.[0] ?? null;
      const selection = this.destination === undefined ? current : this.destination;
      const draft = this.destination === undefined ? tree : moveProject(tree, space, this.destination);
      const ordered = reorderProject(draft, currentSpaces, space, this.offset);
      const { index, count } = projectPosition(ordered, currentSpaces, space);
      panel.child(div().text_color(t.muted).child("Folder"))
        .child(v_flex().id("zen-folder-choices").max_h(112).overflow_y_scrollbar().gap(1)
          .children(choices.map(([folder, info]) => button(`zen-move-${folder ?? "root"}`, info.name,
            (_e, cx) => { this.destination = folder; this.offset = 0; cx.notify(); }, t)
            .w_full().justify_start().selected(selection === folder)
            .when(selection === folder, el => el.bg(t.selected)))))
        .child(h_flex().items_center().gap(4)
          .child(div().flex_1().text_color(t.muted).child(`Position ${index + 1} of ${count}`))
          .child(button("zen-move-up", "Move up", (_e, cx) => { this.offset--; cx.notify(); }, t)
            .when(index <= 0, el => el.text_color(t.dim))
            .disabled(index <= 0))
          .child(button("zen-move-down", "Move down", (_e, cx) => { this.offset++; cx.notify(); }, t)
            .when(index >= count - 1, el => el.text_color(t.dim))
            .disabled(index >= count - 1)));
    }
    return panel.child(h_flex().pt(3).justify_end().gap(6)
      .child(button("zen-editor-cancel", "Cancel", (_event, cx) => this.finish(cx), t))
      .child(button("zen-editor-save", kind === "newFolder" ? "Create folder" : "Save",
        (_event, cx) => this.save(cx), t).bg(t.selected)));
  }
}
