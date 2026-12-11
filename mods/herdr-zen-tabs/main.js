import { View, div, svg } from "gpui-kit";
import { Button, h_flex, ScrollHandle, v_flex } from "gpui-base";
import { checking, closeOverlay, focused, layout, nextCommand, openOverlay, panes, props, run, settings, shared, spaces, terminals, theme, window } from "herdr";
import { leadPanes, partitionTabs, tabLabel, TAB_GAP, TAB_WIDTH } from "./model.js";
import { findBlock, ProjectPanels } from "./panels.js";
import { statusIndicator } from "./status-indicator.js";
import { workspaceToolSlots } from "./workspace-tool-slots.js";
import { workspaceTools } from "./workspace-tools.js";

const MOD = "herdr-zen-tabs";
const BAR_HEIGHT = 29;
const STATUS = { blocked: "Needs input", done: "Finished", working: "Working" };
const glyph = (name, size = 15) => svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_shrink_0();
const stop = (_event, cx) => cx.stop_propagation();
const close = () => closeOverlay(props().overlay);

function control(id, label, icon, action, t, size = 28, selected = false) {
  return Button.new(id).size(size).flex_shrink_0().rounded(6).tab_stop(true)
    .text_color(selected ? t.foreground : t.muted).when(selected, el => el.bg(t.selected))
    .hover(el => el.bg(t.hover).text_color(t.foreground)).focus(el => el.bg(t.selected))
    .accessibility_label(label).tooltip(label).on_mouse_down("left", stop).on_click(action).child(icon);
}

function windowControls(state, t, compact, showAll) {
  const row = h_flex().flex_shrink_0().items_center().ml(compact ? 2 : 8).gap(3);
  if (!state?.buttons) return row;
  const size = state.platform === "windows" && !compact ? 28 : 21;
  const caption = (name, title, action, icon = name) =>
    control(`zen-window-${name}`, title, svg(`mods/tabs/win-${icon}.svg`).size(14), () => run(action), t, size);
  return row.when(showAll, el => el.child(caption("min", "Minimize", "window.minimize"))
    .child(caption("max", state.maximized ? "Restore" : "Maximize", "window.maximize", state.maximized ? "restore" : "max")))
    .child(caption("close", "Close window", "window.close"));
}

function describe(tab, lead) {
  return [tabLabel(tab, lead), STATUS[tab.status], tab.zoomed && "Zoomed", tab.settled && "Settled"].filter(Boolean).join(" · ");
}

export default class ZenTabs extends View {
  init(_props, cx) {
    const options = props();
    if (options?.more || options?.context) {
      this.menu = { index: 0, focus: cx.focus_handle(), scroll: ScrollHandle.new() };
      this.menu.focus.focus();
      cx.timer.after(80, () => this.menu.focus.focus());
      return;
    }
    this.zenMode = options?.zenMode === true;
    if (!this.zenMode) this.panels = new ProjectPanels();
    this.swipe = { distance: 0, steps: 0, at: 0, last: 0 };
    if (checking()) return;
    cx.spawn(async () => {
      for (;;) {
        if (await nextCommand() === "more") this.openMore();
      }
    });
  }

  wheel(event) {
    if (event.delta_lines) {
      if (event.delta_lines.y) run(event.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const swipe = this.swipe;
    const now = Date.now();
    const y = event.delta.y;
    if (event.touch_phase === "started" || now - swipe.at > 250 || y * swipe.distance < 0) {
      Object.assign(swipe, { distance: 0, steps: 0 });
    }
    swipe.at = now;
    swipe.distance += y;
    const threshold = swipe.steps ? 60 : 20;
    if (Math.abs(swipe.distance) < threshold || now - swipe.last < 100) return;
    swipe.distance -= Math.sign(swipe.distance) * threshold;
    swipe.steps++;
    swipe.last = now;
    run(y > 0 ? "tab.prev" : "tab.next");
  }

  openMore() {
    const space = spaces().find(space => space.active);
    if (!space?.tabs.length) return;
    const { more } = partitionTabs(space.tabs, (this.stripWidth ?? TAB_WIDTH) / (this.stripWidth ? settings().zoom : 1));
    const ids = (more.length ? more : space.tabs).map(tab => tab.id);
    openOverlay({ mod: MOD, kind: "popup", at: "top", offset: 46, width: 350,
      props: { more: { space: space.id, ids } } });
  }

  tabMenu(tab, space, position) {
    openOverlay({ mod: MOD, kind: "popup", at: position ?? "top", offset: 46, width: 224,
      props: { context: { tab: tab.id, space } } });
  }

  renderMenu(t) {
    const { more, context } = props();
    const tabs = spaces().find(space => space.id === (more ?? context).space)?.tabs ?? [];
    const leads = leadPanes(panes());
    const target = context ? tabs.find(tab => tab.id === context.tab) : null;
    const rows = more ? tabs.filter(tab => more.ids.includes(tab.id)).map(tab => ({
      id: tab.id, name: tabLabel(tab, leads.get(tab.id)), tab,
      action: () => { close(); run("tab.select", { id: tab.id }); },
    })) : target ? [
      { id: "open", name: "Open tab", action: () => run("tab.select", { id: target.id }) },
      { id: "rename", name: "Rename…", action: () => run("tab.rename", { id: target.id }) },
      { id: "settle", name: target.settled ? "Restore tab" : "Settle tab",
        action: () => run(target.settled ? "tab.unsettle" : "tab.settle", { id: target.id }) },
      { id: "new", name: "New tab", action: () => run("tab.new", { space: context.space }) },
      { id: "close", name: "Close tab", action: () => run("tab.close", { id: target.id }) },
    ] : [];
    const selected = Math.min(this.menu.index, rows.length - 1);
    const choose = row => {
      if (!row) return;
      if (context) close();
      row.action();
    };
    const actions = (row, position, cx) => {
      if (!row?.tab) return;
      cx.stop_propagation();
      close();
      this.tabMenu(row.tab, more.space, position);
    };
    const list = v_flex().id("zen-tab-menu-list").max_h(340).min_h(0)
      .overflow_y_scrollbar().mode("hover").track_scroll(this.menu.scroll)
      .children(rows.map((row, i) => Button.new(`zen-tab-menu:${row.id}`).h_flex().w_full().h(32).px(8).gap(8)
        .items_center().justify_start().rounded(5).text_size(13).text_color(t.foreground)
        .when(i === selected, el => el.bg(t.selected)).hover(el => el.bg(t.hover))
        .accessibility_label(row.tab ? describe(row.tab, leads.get(row.id)) : row.name)
        .when(Boolean(row.tab), el => el.child(glyph(leads.get(row.id)?.program?.agent ? "layers" : "terminal", 14).text_color(t.muted)))
        .child(div().min_w(0).flex_1().truncate().child(row.name))
        .when(Boolean(row.tab?.settled), el => el.child(div().text_size(11.5).text_color(t.muted).child("Settled")))
        .when(Boolean(row.tab), el => el.child(statusIndicator(STATUS[row.tab.status] ? row.tab.status : null, t)))
        .on_mouse_down("right", (event, cx) => actions(row, event.position, cx))
        .on_click(() => choose(row))));
    return v_flex().id("zen-tab-menu").track_focus(this.menu.focus).w_full().min_h(0).p(7).gap(4)
      .bg(t.popover).text_color(t.foreground)
      .on_key_down((event, cx) => {
        const { key, modifiers } = event;
        if (key === "escape") close();
        else if (more && ((key === "enter" && modifiers.control) || (key === "f10" && modifiers.shift) || key === "menu")) {
          actions(rows[selected], undefined, cx);
        } else if (key === "enter") choose(rows[selected]);
        else if (rows.length && (key === "up" || key === "down")) {
          this.menu.index = (selected + (key === "up" ? -1 : 1) + rows.length) % rows.length;
          this.menu.scroll.scroll_to_item(this.menu.index);
          cx.notify();
        } else return;
        cx.stop_propagation();
      })
      .child(div().px(8).py(4).text_size(12).font_semibold().child(more ? "More tabs" : target ? tabLabel(target, leads.get(target.id)) : "Tab"))
      .child(list)
      .when(!rows.length, el => el.child(div().px(8).py(6).text_size(12).text_color(t.muted).child("No tabs available")))
      .when(Boolean(more) && rows.length > 0, el => el.child(div().px(8).py(3).text_size(11.5).text_color(t.muted)
        .child("↑ ↓ Navigate    Enter Open    Ctrl+Enter Actions")));
  }

  tab(tab, lead, space, width, t) {
    const name = tabLabel(tab, lead);
    const caption = describe(tab, lead);
    const narrow = width < 82;
    const status = STATUS[tab.status] ? tab.status : null;
    const open = Button.new(`zen-tab:${tab.id}`).h_flex().flex_1().min_w(0).h_full().gap(6).px(narrow ? 4 : 7)
      .rounded(6).tab_stop(true).items_center().justify_start().text_size(12.5)
      .text_color(tab.active ? t.foreground : t.muted).when(tab.active, el => el.font_semibold())
      .focus(el => el.border_1().border_color(t.accent))
      .accessibility_label(caption).tooltip(caption)
      .on_mouse_down("left", (event, cx) => {
        cx.stop_propagation();
        this.pressed = tab.id;
        if (event.click_count === 2) run("tab.rename", { id: tab.id });
      })
      .on_key_down((event, cx) => {
        if ((event.key === "f10" && event.modifiers.shift) || event.key === "menu") {
          cx.stop_propagation();
          this.tabMenu(tab, space.id);
        }
      })
      .on_click(() => run("tab.select", { id: tab.id }))
      .when(width >= 45, el => el.child(narrow && status ? statusIndicator(status, t)
        : glyph(lead?.program?.agent ? "layers" : "terminal", 14)))
      .child(div().min_w(0).flex_1().truncate().child(name))
      .when(!narrow, el => el.child(statusIndicator(status, t)));
    const slot = h_flex().id(`zen-tab-slot:${tab.id}`).w(width).h(BAR_HEIGHT).min_w(0).flex_shrink_0().items_center()
      .rounded(6).when(tab.active, el => el.bg(t.selected)).hover(el => el.bg(tab.active ? t.selected : t.hover))
      .on_hover((hovered, cx) => {
        if (hovered) this.hovered = tab.id;
        else if (this.hovered === tab.id) this.hovered = null;
        cx.notify();
      })
      .on_mouse_up("left", () => {
        const from = this.pressed;
        this.pressed = null;
        if (from && from !== tab.id) run("tab.move", { id: from, index: tab.index });
      })
      .on_mouse_down("right", (event, cx) => { cx.stop_propagation(); this.tabMenu(tab, space.id, event.position); })
      .child(open);
    if (!narrow) {
      slot.child(control(`zen-tab-close:${tab.id}`, "Close tab", glyph("x", 12), () => run("tab.close", { id: tab.id }), t, 21)
        .mr(3).opacity(this.hovered === tab.id ? 1 : 0).focus(el => el.opacity(1).bg(t.hover)));
    }
    return slot;
  }

  render(cx) {
    const t = theme();
    if (this.menu) return this.renderMenu(t);
    const windowState = window();
    if (this.zenMode) return h_flex().id("zen-mode-titlebar").size_full().min_w(0).items_center().justify_end().pr(8)
      .child(windowControls(windowState, t, false, true));
    const space = spaces().find(space => space.active);
    const leads = leadPanes(panes());
    const zoom = settings().zoom ?? 1;
    const root = layout();
    const strip = partitionTabs(space?.tabs ?? [], (this.stripWidth ?? TAB_WIDTH * zoom) / zoom);
    const barWidth = (this.barWidth ?? Infinity) / zoom;
    const compact = barWidth < 355;
    const buttonSize = compact ? 22 : 28;
    const enabled = shared("workspace.panels") ?? ["files", "changes"];
    const panel = findBlock(root, "panel");
    const display = panel && !panel.hidden ? findBlock(panel, "panel-body")?.active ?? null : null;
    this.panels.sync(space, panel, display, enabled, cx);
    const macPadding = windowState?.platform === "macos" && !windowState.fullscreen && windowState.titlebar === "none"
      ? Math.max(0, ((root.traffic_lights?.[0] ?? 12) + 64) / zoom - 38) : 0;
    const left = Math.max(macPadding, compact ? 2 : 5);
    const activePane = focused()?.pane;
    const activeTerminal = panes().find(pane => pane.pane === activePane)?.terminal;
    const chatTerminal = terminals().find(item => item.address === activeTerminal && item.labels?.["herdr-chat.zen-tui"]);
    const gap = compact ? 1 : 3;
    const showCaptions = barWidth >= 155;
    const windows = windowState?.buttons;
    const captionSize = windowState?.platform === "windows" && !compact ? 28 : 21;
    const captionWidth = windows ? 4 + (compact ? 2 : 8) + (showCaptions ? 3 * captionSize + 6 : captionSize) : 0;
    const chatWidth = chatTerminal ? (compact ? 28 : 106) + gap : 0;
    const toolRoom = barWidth - left - (compact ? 2 : 8) - 4 - 52 - (2 * buttonSize + 2 * gap) - captionWidth - chatWidth;
    const tools = workspaceToolSlots(enabled, toolRoom, compact);
    const toolbar = h_flex().h(BAR_HEIGHT).flex_shrink_0().items_center().gap(gap)
      .when(Boolean(chatTerminal), el => el.child(Button.new("zen-tabs-return-chat").h_flex()
        .h(buttonSize).px(7).gap(5).flex_shrink_0().items_center().rounded(6).tab_stop(true)
        .text_size(12).text_color(t.foreground).hover(button => button.bg(t.hover)).focus(button => button.bg(t.selected))
        .accessibility_label("Back to Chat").tooltip("Back to Chat · Ctrl+Alt+Enter")
        .on_mouse_down("left", stop).on_click(() => run(`herdr-zen-chat-switch.return:${chatTerminal.address}`))
        .child(glyph("chevron-left", 13)).when(!compact, button => button.child("Back to Chat"))))
      .child(control("zen-tabs-more", `More tabs (Ctrl+Shift+M)${strip.more.length ? ` · ${strip.more.length} hidden` : ""}`,
        glyph("chevron-down"), () => this.openMore(), t, buttonSize))
      .child(control("zen-tabs-new", "New tab", glyph("plus"),
        () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }), t, buttonSize));
    if (tools.ids.length) toolbar.child(workspaceTools(tools, t, display,
      (id, _event, cx) => this.panels.choose(space, display === id ? null : id, cx)));
    if (windows) toolbar.child(windowControls(windowState, t, compact, showCaptions));
    return h_flex().id("zen-tabs-bar").size_full().min_w(0).items_end().pb(3).pl(left).pr(compact ? 2 : 8).gap(4)
      .on_size_change(({ width }, cx) => {
        if (this.barWidth !== width) { this.barWidth = width; cx.notify(); }
      })
      .on_window_mouse_move(event => { if (event.pressed_button !== "left") this.pressed = null; })
      .on_window_mouse_up("left", (_event, cx) => cx.timer.after(1, () => { this.pressed = null; }))
      .on_scroll_wheel(event => this.wheel(event))
      .child(h_flex().id("zen-tabs-strip").h(BAR_HEIGHT).flex_1().min_w(0).items_center().overflow_hidden().gap(TAB_GAP)
        .on_size_change(({ width }, cx) => {
          if (this.stripWidth !== width) { this.stripWidth = width; cx.notify(); }
        })
        .children(strip.visible.map(tab => this.tab(tab, leads.get(tab.id), space, strip.width, t))))
      .child(toolbar);
  }
}
