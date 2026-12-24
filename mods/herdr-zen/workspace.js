import { div, svg } from "gpui-kit";
import { sessionsNow } from "./sessions.js";
import { Button, h_flex, Input, InputState, ScrollHandle, v_flex } from "gpui-base";
import { closeOverlay, run, setShared, shared, spaces, terminals } from "herdr";
import { Editor, loadFolders, PROJECT_COLORS, resolveColor, SESSION_COLORS } from "./editor.js";
import { launcherIndicator } from "./launcher-indicator.js";
import {
  resumeSelection, scrollAnchor, scrollRestoreIndex, updateExpandedProjects, workspaceRowHeight,
  workspaceRows, workspaceSelection,
} from "./workspace-model.js";

import { sessionStatusLabel } from "./model.js";
const EXPANDED_PROJECTS = "herdr-zen.expanded-projects";
const WORKSPACE_RESUME = "herdr-zen.workspace-resume";
const glyph = (name, size, color) =>
  svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_shrink_0().text_color(color);

function smallButton(id, title, child, t) {
  return Button.new(id).size(27).flex_shrink_0().rounded(5).text_size(14).text_color(t.muted)
    .hover(el => el.bg(t.hover).text_color(t.foreground)).focus(el => el.bg(t.selected))
    .accessibility_label(title).tooltip(title).child(child);
}

export class WorkspaceSwitcher {
  constructor({ recent }, overlay, actions, cx) {
    this.recent = recent;
    this.overlay = overlay;
    this.actions = actions;
    this.scroll = ScrollHandle.new();
    this.focus = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Find a project, folder, or session…" });
    const sessions = sessionsNow();
    const saved = shared(WORKSPACE_RESUME);
    const { row, interrupted } = resumeSelection(this.rows(sessions, ""), sessions, saved);
    this.blocked = sessions.filter(agent => agent.status === "blocked").map(agent => [agent.address, agent.since ?? null]);
    this.selected = row?.key;
    this.resume = { row, scroll: interrupted ? null : saved?.scroll };
    this.restore = { scroll: this.resume.scroll, reveal: interrupted ? row.key : null };
    this.input.on("change", (_event, cx) => {
      this.captureBrowse();
      this.selected = null;
      this.restore = null;
      this.scroll.scroll_to_item(0);
      cx.notify();
    });
    this.input.on("submit", (event, cx) => {
      if (this.menu || this.editor) return;
      const { selection } = this.snapshot();
      if (event.secondary) this.showMenu(selection, cx);
      else this.activate(selection, cx);
    });
    this.input.focus();
    cx.timer.after(100, () => { if (!this.menu && !this.editor) this.input.focus(); });
  }

  rows(sessions, query) {
    const saved = shared(EXPANDED_PROJECTS);
    const expanded = new Set(Array.isArray(saved) ? saved : []);
    return workspaceRows(spaces(), sessions, loadFolders(), this.recent, expanded, query);
  }

  snapshot() {
    const query = this.input.value().trim();
    const rows = this.rows(sessionsNow(), query);
    return { query, rows, selection: workspaceSelection(rows, this.selected) };
  }

  captureBrowse() {
    if (!this.browseRows) return;
    const row = workspaceSelection(this.browseRows, this.selected);
    const scroll = this.restore?.scroll ?? scrollAnchor(this.browseRows, this.scroll.offset().y);
    this.resume = { row, scroll };
    this.browseRows = null;
  }

  saveResume() {
    this.captureBrowse();
    const row = this.resume.row;
    setShared(WORKSPACE_RESUME, {
      row: row ? { key: row.key, kind: row.kind, id: row.id } : null,
      scroll: this.resume.scroll ?? null, blocked: this.blocked,
    });
  }

  restoreScroll(cx) {
    if (!this.restore || !this.browseRows) return;
    const height = this.scroll.viewport_size().height;
    if (height <= 0) return;
    const { reveal, scroll } = this.restore;
    const index = reveal ? this.browseRows.findIndex(row => row.key === reveal)
      : scrollRestoreIndex(this.browseRows, scroll, height);
    this.restore = null;
    if (index >= 0) {
      this.scroll.scroll_to_item(index);
      cx.notify();
    }
  }

  close() {
    closeOverlay(this.overlay);
  }

  newProject() {
    this.close();
    run("space.new");
  }

  select(row, rows, cx) {
    if (!row) return;
    this.selected = row.key;
    this.restore = null;
    this.scroll.scroll_to_item(rows.indexOf(row));
    cx.notify();
  }

  disclose(row, open, cx) {
    if (row?.kind === "folder") this.actions.fold(row.id, !open);
    else if (row?.kind === "project" && typeof row.expanded === "boolean" && row.expanded !== open) {
      setShared(EXPANDED_PROJECTS, updateExpandedProjects(shared(EXPANDED_PROJECTS), row.id, open));
    }
    if (row) this.selected = row.key;
    cx.notify();
  }

  activate(row, cx) {
    if (!row || this.actions.drag.suppressClick) return;
    if (row.kind === "folder") {
      if (row.key.startsWith("search:")) {
        const tree = loadFolders();
        let parent = `folder:${row.id}`;
        const visited = new Set();
        while (parent?.startsWith("folder:") && !visited.has(parent)) {
          visited.add(parent);
          this.actions.fold(parent.slice(7), false);
          parent = Object.keys(tree.children).find(key => tree.children[key].includes(parent));
        }
        this.input.set_value("");
        const next = this.snapshot();
        this.select(next.rows.find(item => item.key === `tree:folder:${row.id}`), next.rows, cx);
        this.input.focus();
      } else {
        this.disclose(row, !row.expanded, cx);
      }
      return;
    }
    this.selected = row.key;
    this.close();
    if (row.kind === "project") run("space.select", { id: row.id });
    else run("agent.focus", { terminal: row.id });
  }

  showMenu(row, cx) {
    this.menu = row ? { kind: row.kind, id: row.id, title: row.title } : { kind: "workspace", title: "Workspace actions" };
    if (row) this.selected = row.key;
    this.captureBrowse();
    this.menuIndex = 0;
    this.focus.focus();
    cx.notify();
  }

  browse(cx) {
    this.menu = null;
    this.editor = null;
    this.input.focus();
    cx.timer.after(1, () => this.input.focus());
    cx.notify();
  }

  edit(target, cx) {
    this.menu = null;
    this.editor = new Editor(target, this.overlay, cx, context => this.browse(context));
    cx.notify();
  }

  browseKey(event, cx, view) {
    const { rows, selection, query } = view;
    const { key, modifiers } = event;
    if (key === "escape") this.close();
    else if (modifiers.control && !modifiers.shift && !modifiers.alt && key === "n") this.newProject();
    else if (modifiers.alt && key === "a") this.showMenu(null, cx);
    else if ((key === "f10" && modifiers.shift) || key === "menu" || (key === "enter" && (modifiers.control || modifiers.alt))) {
      if (selection) this.showMenu(selection, cx);
    } else if (key === "up" || key === "down") {
      this.select(workspaceSelection(rows, selection?.key, key === "up" ? -1 : 1), rows, cx);
    } else if (!query && (key === "left" || key === "right") && !modifiers.shift && !modifiers.control && !modifiers.alt) {
      if (key === "left" && selection?.expanded) this.disclose(selection, false, cx);
      else if (key === "left" && selection?.parent) this.select(rows.find(row => row.key === selection.parent), rows, cx);
      else if (key === "right" && selection?.expanded === false) this.disclose(selection, true, cx);
      else if (key === "right" && selection?.expanded) this.select(rows.find(row => row.parent === selection.key), rows, cx);
    } else if (key === "enter" && this.focus.is_focused()) this.activate(selection, cx);
    else return;
    cx.stop_propagation();
  }

  renderMenu(t) {
    const items = this.actions.menu(this.menu, {
      edit: (target, cx) => this.edit(target, cx),
      close: () => this.close(),
      browse: cx => this.browse(cx),
    });
    const button = (text, index) => Button.new(`zen-workspace-action-${index}`).h_flex().h(31).w_full().px(9)
      .justify_start().rounded(5).text_size(13).text_color(t.foreground)
      .when(index === this.menuIndex, el => el.bg(t.selected)).hover(el => el.bg(t.hover))
      .child(text)
      .on_click((_event, cx) => items[index][1](cx));
    return v_flex().id("zen-workspace-actions").track_focus(this.focus).w_full().p(10).gap(3)
      .bg(t.popover).text_color(t.foreground)
      .on_key_down((event, cx) => {
        const { key } = event;
        if (key === "left") this.browse(cx);
        else if (key === "enter") items[this.menuIndex]?.[1](cx);
        else if (items.length && (key === "up" || key === "down")) {
          this.menuIndex = (this.menuIndex + (key === "up" ? -1 : 1) + items.length) % items.length;
          cx.notify();
        } else return;
        cx.stop_propagation();
      })
      .child(h_flex().items_center().gap(6).pb(4)
        .child(smallButton("zen-workspace-back", "Back to launcher", glyph("chevron-left", 14, t.muted), t)
          .on_click((_event, cx) => this.browse(cx)))
        .child(div().min_w(0).truncate().text_size(13).font_semibold().child(this.menu.title)))
      .children(items.map(([text], index) => button(text, index)))
      .when(!items.length, el => el.child(div().px(9).py(7).text_color(t.muted).child("This item is no longer available.")));
  }

  row(row, selected, t) {
    const { kind, id } = row;
    if (kind === "section") {
      const heading = div().h(workspaceRowHeight(row)).flex_shrink_0().px(8).flex().items_center().font_semibold().text_size(11.5)
        .text_color(t.muted).child(row.title);
      return row.dropKey ? this.actions.dropRow(heading, row.dropKey, t) : heading;
    }
    const status = sessionStatusLabel(row.status, row.kind === "session" && row.status === "blocked" ? terminals().find(t => t.address === row.id)?.status : null);
    const color = resolveColor(t, kind === "folder" ? row.color : kind === "project"
      ? shared(PROJECT_COLORS)?.[id] : shared(SESSION_COLORS)?.[row.pane]);
    const disclosure = typeof row.expanded === "boolean" && row.key.startsWith("tree:");
    const label = [row.title, row.breadcrumb ?? row.detail, status, row.alsoFinished && "Finished work"].filter(Boolean).join(" · ");
    const title = div().min_w(0).truncate().text_size(13).child(row.title);
    const open = Button.new(`zen-workspace-open:${row.key}`).h_flex().flex_1().min_w(0).h_full().gap(8)
      .justify_start().items_center().text_color(color ?? t.foreground).accessibility_label(label)
      .when(kind !== "session", el => el.child(glyph(kind === "folder" ? "folder" : "layers", 15, color ?? t.muted)))
      .when(Boolean(row.breadcrumb), el => el.tooltip(label).child(v_flex().flex_1().min_w(0).items_start()
        .child(title.w_full())
        .child(div().w_full().truncate().text_size(11.5).text_color(t.muted).child(row.breadcrumb))))
      .when(!row.breadcrumb, el => el.child(title))
      .when(!row.breadcrumb && Boolean(row.detail) && !row.key.startsWith("tree:"), el => el.child(div().min_w(0).truncate()
        .text_size(11.5).text_color(t.muted).child(row.detail)))
      .on_click((_event, cx) => this.activate(row, cx));
    const line = h_flex().id(`zen-workspace:${row.key}`).w_full().h(workspaceRowHeight(row)).flex_shrink_0().items_center().rounded(5)
      .pl(8 + 14 * Math.min(row.depth, 6)).pr(3).gap(3)
      .when(selected, el => el.bg(t.selected))
      .hover(el => el.bg(selected ? t.selected : t.hover))
      .on_mouse_down("right", (_event, cx) => { cx.stop_propagation(); this.showMenu(row, cx); })
      .child(open);
    if (status) line.child(launcherIndicator(t, row.status, { alsoFinished: row.alsoFinished }));
    line.child(smallButton(`zen-workspace-actions:${row.key}`, `Actions for ${row.title}`, div().child("⋯"), t)
      .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
      .on_click((_event, cx) => this.showMenu(row, cx)));
    if (disclosure) {
      line.child(smallButton(`zen-workspace-disclose:${row.key}`,
        `${row.expanded ? "Collapse" : "Expand"} ${row.title}`,
        glyph(row.expanded ? "chevron-down" : "chevron-right", 12, t.muted), t)
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
        .on_click((_event, cx) => this.disclose(row, !row.expanded, cx)));
    }
    return row.dropKey ? this.actions.dropRow(line, row.dropKey, t, kind === "project" ? id : null) : line;
  }

  render(t) {
    if (this.editor) return this.editor.render();
    if (this.menu) return this.renderMenu(t);
    const view = this.snapshot();
    const { rows, selection } = view;
    this.browseRows = view.query ? null : rows;
    return v_flex().id("zen-workspace").track_focus(this.focus).size_full().min_h(0)
      .p(9).gap(6).bg(t.popover).text_color(t.foreground)
      .on_key_down((event, cx) => this.browseKey(event, cx, view))
      .on_window_mouse_move((event, cx) => this.actions.drag.track(event, cx))
      .on_window_mouse_up("left", (_event, cx) => this.actions.drag.clearAfterRelease(cx))
      .child(h_flex().h(36).flex_shrink_0().gap(5).items_center()
        .child(h_flex().h_full().flex_1().min_w(0).items_center().px(9).gap(8).rounded(6)
          .border_1().border_color(t.accent).bg(t.background)
          .child(glyph("search", 15, t.muted))
          .child(Input.new(this.input).flex_1().h_full().text_size(13).text_color(t.foreground)))
        .child(Button.new("zen-workspace-new-project").h_flex().h(29).px(8).gap(5).flex_shrink_0().rounded(5)
          .items_center().text_color(t.muted).text_size(12.5).tab_stop(true)
          .hover(el => el.bg(t.hover).text_color(t.foreground)).focus(el => el.bg(t.selected))
          .accessibility_label("New project").tooltip("New project (Ctrl+N)")
          .child(glyph("plus", 14, t.muted)).child("New project").on_click(() => this.newProject()))
        .child(smallButton("zen-workspace-options", "Workspace actions (Alt+A)", div().child("⋯"), t)
          .on_click((_event, cx) => this.showMenu(null, cx)))
        .child(smallButton("zen-workspace-close", "Close launcher", glyph("x", 14, t.muted), t)
          .on_click(() => this.close())))
      .child(v_flex().id("zen-workspace-list").flex_1().min_h(0).overflow_y_scrollbar().mode("hover")
        .on_size_change((_size, cx) => {
          if (this.restore) cx.timer.after(1, context => this.restoreScroll(context));
        })
        .track_scroll(this.scroll).children(rows.map(row => this.row(row, row.key === selection?.key, t)))
        .when(!selection, list => list.child(div().p(8).text_size(13).text_color(t.muted)
          .child(view.query ? "No matching projects, folders, or sessions" : "No open projects or sessions"))))
      .child(h_flex().h(23).flex_shrink_0().items_center().px(8).text_size(11.5).text_color(t.muted)
        .child(view.query ? "↑ ↓ Navigate    Enter Open    Ctrl+Enter Actions" :
          "↑ ↓ Navigate    ← → Browse tree    Enter Open    Ctrl+Enter Actions"));
  }
}
