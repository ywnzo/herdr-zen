import { View, div, svg } from "gpui-kit";
import { Button, ScrollHandle, Textarea, TextView, h_flex, v_flex } from "gpui-base";
import { agents, checking, closeOverlay, focused, layout, notify, openOverlay, panes, props, run, setShared, settings, shared, spaces, terminals, theme } from "herdr";
import { alpha, icon, monoFont } from "./chat/util.js";
import { mdChunks } from "./chat/rich.js";
import { ProjectDrag } from "./drag.js";
import { cardState, compactPreview, displayPrompt, editTileLayout, fitReplySummary, focusedTileTarget, hiddenTileIds, isFinished, moveTileLayout, needsAttention, nextAttentionTile, orderedTileIds, panelTitle, modeTypography, readingInset, replyMarkdown, replyPreview, replyPreviewHeight, replySummaryHeight, selectedSession, sessions, stableSessionOrder, stepTile, tileScrollTarget, trackpadTileStep, visibleSteers, visibleTileSelection } from "./model.js";
import { openSession, Session } from "./session.js";

const CONTENT_WIDTH = 736;
const CONTENT_PADDING = 32;
const PREVIEW_INTERVAL = 1000;
const BACKGROUND_PREVIEW_INTERVAL = 12000;
const MAX_BACKGROUND_PREVIEWS = 2;
const TITLE_PROMPT_GAP = 30;
const READING_SECTION_GAP = 39;
const SUMMARY_BLOCK_GAP = 14;
const SUMMARY_TOGGLE_HEIGHT = 26;
const SESSION_TILE_WIDTH = 148;
const SESSION_TILE_GAP = 5;
const SESSION_STRIP_MAX_WIDTH = 1160;
const TILE_INDICATOR_SIZE = 14;
const HEADER_INDICATOR_SIZE = 32;
const SESSION_OPEN_WIDTH = 28;
const HEADER_EDGE_GAP = 8;
const HEADER_INDICATOR_GAP = 10;
const TITLE_MEASURE_SIZE = 32;
const TITLE_FACE = "Noto Serif";
// Some layouts deliver the shifted character with the Shift modifier folded in.
const SHIFTED_DIGITS = "!@#$%^&*()";
const TILE_SHORTCUTS = Array.from("1234567890", (digit, i) => ({
  keystroke: `shift-${digit}`, action: `zen_mode_select_${i + 1}`, context: "HerdrZenMode && !Input",
}));
const TILE_LAYOUT = "herdr-zen-mode.tile-layout";
const activeTab = () => spaces().find(space => space.active)?.tabs.find(tab => tab.active)?.id;
const STATES = {
  approval: ["Approval needed", "blocked"],
  question: ["Question", "blocked"],
  blocked: ["Needs input", "blocked"],
  working: ["Working", "working"],
  ready: ["Ready", "done"],
  terminal: ["Terminal", "muted"],
  connecting: ["Connecting", "muted"],
  unavailable: ["Unavailable", "muted"],
};

function statusLabel(session) {
  return isFinished(session.state, session.info.status) ? "Finished" : STATES[session.state][0];
}

function indicator(state, t, size = TILE_INDICATOR_SIZE) {
  const tone = t[STATES[state][1]];
  const slot = h_flex().size(size).flex_none().relative().items_center().justify_center();
  const layer = () => h_flex().absolute().inset_0().items_center().justify_center();
  if (state === "working") {
    // The native renderer animates opacity and dimensions. Blend the two silhouettes in place.
    const period = 2500;
    const circle = div().size(size * .46).rounded_full().border_1().border_color(tone)
      .loop("width", { from: size * .5, to: size * .26, period })
      .loop("opacity", { from: 1, to: 0, period });
    const infinity = svg("mods/herdr-zen-mode/icons/infinity.svg").size(size).text_color(tone)
      .loop("opacity", { from: 0, to: 1, period });
    return slot.child(layer().child(circle)).child(layer().child(infinity));
  }
  if (state === "ready") {
    const small = size * .33;
    const large = size * .92;
    const period = 2400;
    const ring = (from, to, startAlpha, endAlpha) => layer().child(div().size(from).rounded_full().border_1().border_color(tone)
      .loop("width", { from, to, period, easing: "linear" })
      .loop("height", { from, to, period, easing: "linear" })
      .loop("opacity", { from: startAlpha, to: endAlpha, period, easing: "linear" }));
    return slot.child(ring(small, large, .96, .08)).child(ring(large, small, .08, .96));
  }
  const dot = div().size(size * .48).rounded_full();
  return slot.child(state === "question" ? dot.border_1().border_color(tone) : dot.bg(tone));
}

function statusLine(session, t) {
  const label = statusLabel(session);
  return h_flex().flex_none().max_w(185).min_w(0).items_center().gap(7)
    .text_color(t.foreground).tooltip(label)
    .child(indicator(session.state, t, HEADER_INDICATOR_SIZE))
    .when(needsAttention(session.state), el => el.child(div().min_w(0).truncate().line_height(`${t.leading}px`).child(label)));
}

function sessionHeading(session, t, title, program) {
  const { id } = session.info;
  const measure = session.headingMeasure?.title === title ? session.headingMeasure : null;
  const statusLabelWidth = needsAttention(session.state) ? 7 + statusLabel(session).length * t.size * .62 : 0;
  const available = Math.min(t.viewportWidth || CONTENT_WIDTH, CONTENT_WIDTH) - CONTENT_PADDING * 2
    - 2 * (SESSION_OPEN_WIDTH + HEADER_EDGE_GAP) - HEADER_INDICATOR_GAP - HEADER_INDICATOR_SIZE - statusLabelWidth;
  const widthAtBaseSize = measure?.width ?? Math.max(1, [...title].length * TITLE_MEASURE_SIZE * .54);
  const minimum = Math.min(t.heading, Math.max(20, Math.round(t.heading * .65)));
  const size = Math.max(minimum, Math.min(t.heading, Math.floor(available * TITLE_MEASURE_SIZE / widthAtBaseSize)));
  return h_flex().flex_1().min_w(0).h(Math.max(t.headingLine, HEADER_INDICATOR_SIZE))
    .relative().overflow_hidden().gap(HEADER_INDICATOR_GAP).items_center().justify_center()
    .child(div().min_w(0).whitespace_nowrap().overflow_hidden().text_ellipsis_middle()
      .font_family(TITLE_FACE).text_size(size).line_height(`${Math.ceil(size * 1.18)}px`)
      .tooltip(program ? `${title} · ${program}` : title).child(title))
    .child(statusLine(session, t))
    .when(!measure, el => el.child(h_flex().absolute().left(0).top(0).w(16384).opacity(0)
      .child(div().id(`${id}-heading-measure`).flex_none().whitespace_nowrap()
        .font_family(TITLE_FACE).text_size(TITLE_MEASURE_SIZE).child(title)
        .on_size_change(({ width }, cx) => {
          if (width <= 0 || session.headingMeasure?.title === title) return;
          session.headingMeasure = { title, width: width / t.zoom };
          cx.notify();
        }))));
}

function ghost(id, name, t, action) {
  return Button.new(id).h_flex().h(40).px(8).gap(7).items_center().rounded(6).tab_stop(true)
    .text_size(t.size).text_color(t.foreground).accessibility_label(name)
    .hover(el => el.bg(t.hover).text_color(t.foreground)).focus(el => el.bg(t.selected))
    .on_click(action);
}

function preview(session, t, terminal, state) {
  const text = session.preview();
  const readableText = value => div().min_w(0).text_size(t.size).line_height(`${t.leading}px`)
    .text_color(t.foreground).child(value);
  if (state === "blocked") {
    return text ? readableText(text).w_full()
      .font_family(monoFont()).px(12).py(10).rounded(6).bg(t.surface) : null;
  }
  const message = replyMarkdown(text, terminal && state !== "working" && !session.transcriptReply);
  if (!message) return null;
  const id = session.info.id;
  const parts = mdChunks(message);
  const short = replyPreview(parts);
  const expanded = Boolean(session.replyExpanded);
  const heights = session.summaryChunkHeights ?? [];
  const live = state === "working" || state === "connecting";
  const height = live ? replySummaryHeight(t.leading)
    : replyPreviewHeight(heights, short.parts.length, t.leading, SUMMARY_BLOCK_GAP, short.truncated);
  const fit = fitReplySummary(heights, short.parts.length, height, SUMMARY_BLOCK_GAP);
  const overflow = fit.count < short.parts.length && heights[fit.count] !== undefined;
  const markdown = v_flex().w_full().min_w(0).flex_none().gap(SUMMARY_BLOCK_GAP)
    .children((expanded ? parts : short.parts).map((part, i) => div().id(`${id}-${expanded ? "full" : "summary"}-block-${i}`)
      .w_full().min_w(0).flex_none().text_size(t.size)
      .line_height(`${t.leading + 3}px`).text_color(t.foreground)
      .when(!expanded, el => el.on_size_change(({ height: measured }, cx) => {
        const logicalHeight = measured / t.zoom;
        if (heights[i] === logicalHeight) return;
        heights[i] = logicalHeight;
        session.summaryChunkHeights = heights;
        cx.notify();
      }))
      .child(TextView.markdown(`${id}-message-${i}`, part.text).w_full().raw_html(false).selectable(true)
        .on_link_click((url, cx) => session.openLink(url, cx)))));
  const label = expanded ? "Show less" : "Show full message";
  return v_flex().id(`${id}-message`).w_full().min_w(0).flex_none()
    .child(v_flex().id(`${id}-summary`).w_full().flex_none()
      .when(!expanded, el => el.h(Math.ceil(fit.height)).overflow_hidden())
      .child(markdown))
    .when(!expanded && overflow && fit.count === 0, el => el.child(readableText(compactPreview(message)).truncate()))
    .when(expanded || short.truncated || overflow, el => el.child(h_flex().flex_none()
      .child(ghost(`${id}-message-toggle`, label, t, (_event, cx) => {
        session.replyExpanded = !expanded;
        cx.notify();
      }).h(SUMMARY_TOGGLE_HEIGHT).px(0).text_color(t.muted).child(label))));
}

function dialogPanel(session, t) {
  const { dialog, dialogsPending, cwd } = session.store.state;
  const context = {
    t, cwd, size: t.size, leading: t.leading, mono: monoFont(), codeBg: t.background, expanded: session.expanded,
    toggle: (id, cx) => {
      if (!session.expanded.delete(id)) session.expanded.add(id);
      cx.notify();
    },
    openFile: () => session.open(),
  };
  return session.dialog.view(dialog, dialogsPending, t, (kind, value, cx) => session.answer(dialog.id, kind, value, cx), context);
}

function prompt(session, t, exitReply) {
  const { id } = session.info;
  const canSend = Boolean(session.input.value().trim() || session.images.length) && !session.action;
  const ready = Boolean(session.target) && canSend;
  const steering = Boolean(session.steerTarget);
  const label = session.target?.mode === "followUp" ? "Queue reply" : "Send reply";
  // Keep clicks on controls, including disabled buttons, inside their hit areas.
  const control = (key, button) => div().id(`${id}-composer-control-${key}`).flex_none()
    .on_click((_event, cx) => cx.stop_propagation()).child(button);
  return v_flex().id(`${id}-composer`).w_full()
    .on_click(() => {
      if (!session.inputFocused) session.input.focus();
    })
    .key_context("HerdrZenModeReply")
    .on_action("zen_mode_send_reply", (_event, cx) => session.send(cx, session.steerTarget ? "steer" : "auto"))
    .on_action("zen_mode_steer_reply", (_event, cx) => session.send(cx, "steer"))
    .on_action("zen_mode_reply_newline", () => session.input.replace("\n"))
    .on_action("zen_mode_exit_reply", (_event, cx) => {
      cx.stop_propagation();
      exitReply();
    })
    .child(h_flex().w_full().min_w(0).items_end().gap(8).pb(3)
      .border_b_1().border_color(session.inputFocused ? t.accent : t.border)
      .child(Textarea.new(session.input).flex_1().min_w(0).px(0).py(3)
        .border_0().bg(alpha(t.background, 0)).text_color(t.foreground).text_size(t.size).line_height(`${t.leading}px`)
        .token(({ token }) => div().text_size(t.size).text_color(t.accent).child(token.text)))
      .when(steering, el => el.child(control("steer", ghost(`${id}-steer`, "Steer current turn", t, (_event, cx) => session.send(cx, "steer"))
        .size(27).px(0).flex_none().justify_center()
        .disabled(!canSend).tooltip("Steer current turn · Enter").text_color(canSend ? t.foreground : t.dim)
        .child(icon("corner-up-right", 16)))))
      .when(!steering || Boolean(session.target), el => el.child(control("send", ghost(`${id}-send`, label, t, (_event, cx) => session.send(cx))
        .size(27).px(0).flex_none().justify_center()
        .disabled(!ready).tooltip(steering ? label : `${label} · Enter · Shift+Enter for a new line`).text_color(ready ? t.foreground : t.dim)
        .child(icon(session.target?.mode === "followUp" ? "clock" : "arrow-up", 16))))));
}

function subagentPanel(session, t) {
  const root = session.info.id;
  const flatten = (children, depth = 0) => children.flatMap(child => [
    { child, depth }, ...flatten(child.subagents ?? [], depth + 1),
  ]);
  const rows = flatten(session.info.subagents);
  const expanded = Boolean(session.subagentsExpanded);
  const title = `Subagents (${rows.length})`;
  return v_flex().id(`${root}-subagents`).w_full().gap(2)
    .child(h_flex().child(ghost(`${root}-toggle-subagents`, `${expanded ? "Collapse" : "Expand"} ${title}`, t, (_event, cx) => {
      session.subagentsExpanded = !expanded;
      cx.notify();
    }).h(25).px(0).text_color(t.muted)
      .child(icon(expanded ? "chevron-down" : "chevron-right", 13)).child(title)))
    .when(expanded, el => el.children(rows.map(({ child, depth }) => {
      const state = cardState({ status: child.status });
      const label = statusLabel({ state, info: child });
      const title = panelTitle(child.title, child.project);
      return ghost(`${root}-subagent-${child.id}`, `Open ${title}, ${label}`, t, () => openSession(child))
        .h(28).w_full().min_w(0).justify_start().pl(12 + Math.min(depth, 4) * 14)
        .child(indicator(state, t))
        .child(div().min_w(0).flex_1().truncate().child(title))
        .child(div().flex_none().text_color(t.muted).child(label));
    })));
}

function panel(session, t) {
  const { id, title, program, project, host, handoff } = session.info;
  const displayTitle = panelTitle(title, project);
  const state = session.state;
  const native = !host || handoff;
  const needsDialog = state === "approval" || state === "question";
  const openLabel = state === "blocked" ? "Open terminal" : "Open session";
  const excerpt = needsDialog ? null : preview(session, t, native, state);
  const last = displayPrompt(session.prompt);
  const steers = session.steers;
  const steersExpanded = session.expandedSteers === steers;
  const visible = visibleSteers(steers, steersExpanded);
  const olderSteers = steers.length - 1;
  const steerLabel = steersExpanded ? "Hide earlier steers" : `Show earlier steers (${olderSteers})`;
  const header = h_flex().w_full().min_w(0).items_center().gap(HEADER_EDGE_GAP)
    .child(div().w(SESSION_OPEN_WIDTH).flex_none())
    .child(sessionHeading(session, t, displayTitle, program))
    .child(ghost(`${id}-open`, `${openLabel}: ${displayTitle}`, t, () => session.open())
      .size(SESSION_OPEN_WIDTH).px(0).justify_center().flex_none().tooltip(openLabel)
      .child(icon("chevron-right", 15).text_color(t.muted)));
  const promptHistory = v_flex().w_full().gap(4)
    .when(Boolean(last), el => el.child(div().id(`${id}-last-prompt`).w_full()
      .text_center().line_height(`${t.leading}px`).text_color(t.muted).child(last)))
    .when(olderSteers > 0, el => el.child(h_flex().child(ghost(`${id}-steer-history-toggle`, steerLabel, t, (_event, cx) => {
      session.expandedSteers = steersExpanded ? null : steers;
      cx.notify();
    }).h(25).px(0).text_color(t.muted).child(steerLabel))))
    .children(visible.rows.map(({ text }, index) => h_flex().id(`${id}-steer-history-${visible.start + index}`).gap(8).items_start()
      .child(div().flex_none().text_color(t.muted).child("Steer"))
      .child(div().flex_1().min_w(0).line_height(`${t.leading}px`).child(displayPrompt(text)))));
  const content = v_flex().w_full().min_w(0).gap(12)
    .when(Boolean(excerpt), el => el.child(excerpt))
    .when(Boolean(session.info.subagents?.length), el => el.child(subagentPanel(session, t)))
    .when(needsDialog, el => el.child(dialogPanel(session, t)))
    .when(Boolean(session.error), el => el.child(div().text_size(t.size).text_color(t.ansi1).child(session.error.slice(0, 400))))
    .when(state === "blocked", el => el.child(h_flex().gap(5).flex_wrap()
      .children([["up", "Up"], ["down", "Down"], ["enter", "Enter"], ["esc", "Esc"]].map(([key, name]) =>
        ghost(`${id}-${key}`, `Send ${name} to terminal`, t, (_event, cx) => session.terminalKey(key, cx)).child(name)))));
  const hasContent = Boolean(excerpt || session.info.subagents?.length || needsDialog || session.error || state === "blocked");
  return v_flex().id(id).w_full().min_w(0).gap(READING_SECTION_GAP)
    .child(v_flex().gap(TITLE_PROMPT_GAP).child(header)
      .when(Boolean(last || visible.rows.length), el => el.child(promptHistory)))
    .when(hasContent, el => el.child(content));
}

function sessionStrip(items, active, t, pinned, drag, strip) {
  const height = Math.max(28, t.leading + 8);
  return h_flex().id("zen-session-strip").flex_1().min_w(0).items_center().gap(SESSION_TILE_GAP)
    .on_scroll_wheel(strip.wheel).overflow_x_scroll().track_scroll(strip.scroll)
    .on_size_change((_size, cx) => strip.checkArrows(cx))
    .children(items.map((session, index) => {
      const { id, title, project } = session.info;
      const label = panelTitle(title, project);
      const selected = session === active;
      const isPinned = pinned.has(id);
      const dropSide = drag.target?.key === id ? drag.target.side : null;
      const marker = () => div().absolute().top(2).bottom(2).w(2).rounded_full().bg(t.accent);
      return h_flex().id(`zen-tile-${id}`).relative().flex_none()
        .when(index === 0, el => el.ml_auto())
        .when(index === items.length - 1, el => el.mr_auto())
        .on_mouse_down("right", (event, cx) => strip.openMenu(id, event.position, cx))
        .child(Button.new(`zen-session-${id}`).tab_stop(true).h_flex().flex_none().items_center().justify_start().gap(7)
          .w(SESSION_TILE_WIDTH).h(height).px(8).py(0).rounded(5).border_1().border_color(alpha(t.border, 0))
          .text_size(t.size).text_color(t.foreground)
          .hover(el => el.bg(t.hover))
          .focus(el => el.border_color(t.accent))
          .accessibility_label(`${label}, ${statusLabel(session)}${selected ? ", selected" : ""}${isPinned ? ", pinned" : ""}`)
          .tooltip(label)
          .key_context("HerdrZenModeTile")
          .on_action("zen_mode_tile_menu", (_event, cx) => strip.openMenu(id, "pointer", cx))
          .cursor_grab()
          .when(drag.active && drag.pending?.id === id, el => el.cursor_grabbing().opacity(0.55))
          .on_mouse_down("left", event => drag.press(id, event.position))
          .on_mouse_move((event, cx) => drag.hover(id, event, cx))
          .on_mouse_up("left", (event, cx) => drag.release(id, event, cx))
          .on_hover((hovered, cx) => { if (!hovered) drag.leave(id, cx); })
          .on_click((_event, cx) => { if (!drag.suppressClick) strip.select(id, cx); })
          .child(indicator(session.state, t))
          .child(div().flex_1().min_w(0).truncate().font_medium().line_height(`${t.leading}px`).child(label))
          .when(isPinned, el => el.child(svg("mods/workspace-chrome/pin.svg").size(12).flex_none().text_color(t.muted))))
        .when(selected, el => el.child(div().absolute().bottom(0).left(8).right(8).h(1).bg(t.accent)))
        .when(dropSide === "before", el => el.child(marker().left(0)))
        .when(dropSide === "after", el => el.child(marker().right(0)));
    }));
}

export default class ZenMode extends View {
  init(_props, cx) {
    this.cards = new Map();
    this.tileMenu = props()?.tileMenu;
    this.sessionPicker = props()?.sessionPicker;
    if (this.tileMenu || this.sessionPicker) {
      this.menuFocus = cx.focus_handle();
      this.menuScroll = ScrollHandle.new();
      this.menuIndex = 0;
      this.menuFocus.focus();
      if (!checking()) cx.timer.after(50, () => this.menuFocus.focus());
      return;
    }
    this.ordered = [];
    this.visibleIds = [];
    this.selectedId = null;
    this.modeFocus = cx.focus_handle();
    this.tileScroll = ScrollHandle.new();
    this.seenFinishes = new Set();
    this.visitedAttention = new Set();
    const focus = focused();
    this.lastTab = activeTab();
    this.initialTerminal = focus?.terminal || focus?.agent;
    this.previewReads = new Set();
    this.viewportHeight = 0;
    this.viewportWidth = 0;
    this.dockHeight = 0;
    this.drag = new ProjectDrag(
      (id, target, side) => {
        const layout = shared(TILE_LAYOUT) ?? {};
        return moveTileLayout(layout, this.ordered.map(session => session.info.id), id, target, side) !== layout;
      },
      (id, target, side) => {
        const layout = shared(TILE_LAYOUT) ?? {};
        const next = moveTileLayout(layout, this.ordered.map(session => session.info.id), id, target, side);
        if (next !== layout) setShared(TILE_LAYOUT, next);
      },
      null,
      (_id, event) => (event.local_position?.x ?? 0) < (event.bounds?.width ?? 160) / 2 ? "before" : "after",
    );
    if (checking()) return;
    cx.bind_keys([
      ...TILE_SHORTCUTS,
      ...TILE_SHORTCUTS.map((binding, i) => ({ ...binding, keystroke: SHIFTED_DIGITS[i] })),
      { keystroke: "ctrl-alt-j", action: "zen_mode_next_attention", context: "HerdrZenMode && !Input" },
      { keystroke: "/", action: "zen_mode_focus_reply", context: "HerdrZenMode && !Input" },
      { keystroke: "ctrl-shift-a", action: "zen_mode_add_session", context: "HerdrZenMode && !Input" },
      { keystroke: "enter", action: "zen_mode_send_reply", context: "HerdrZenModeReply > Input" },
      { keystroke: "escape", action: "zen_mode_exit_reply", context: "HerdrZenModeReply > Input" },
      { keystroke: "alt-enter", action: "zen_mode_steer_reply", context: "HerdrZenModeReply > Input" },
      { keystroke: "shift-enter", action: "zen_mode_reply_newline", context: "HerdrZenModeReply > Input" },
      { keystroke: "shift-f10", action: "zen_mode_tile_menu", context: "HerdrZenModeTile" },
      { keystroke: "up", action: "zen_question_previous", context: "HerdrZenQuestionChoice" },
      { keystroke: "down", action: "zen_question_next", context: "HerdrZenQuestionChoice" },
    ]);
    this.modeFocus.focus();
    this.refresh(cx);
    cx.timer.every(PREVIEW_INTERVAL, cx => this.refresh(cx));
  }

  refresh(cx) {
    const next = sessions(agents(), terminals());
    const signature = JSON.stringify(next);
    if (signature !== this.signature) {
      this.signature = signature;
      const ids = new Set(next.map(info => info.id));
      for (const [id, session] of this.cards) {
        if (ids.has(id)) continue;
        session.forgetSteers();
        session.close();
        this.cards.delete(id);
        this.seenFinishes.delete(id);
        this.visitedAttention.delete(id);
      }
      const current = next.map(info => {
        const previous = this.cards.get(info.id);
        if (previous?.info.address === info.address && previous.info.host === info.host) {
          previous.info = info;
          return previous;
        }
        const draft = previous?.takeDraft();
        previous?.close();
        const session = new Session(info, cx, draft);
        this.cards.set(info.id, session);
        return session;
      });
      this.ordered = stableSessionOrder(this.ordered, current);
      cx.notify();
    }
    this.syncVisibleTiles(shared(TILE_LAYOUT) ?? {});
    this.checkTileArrows(cx);
    if (this.refocusAfterVisibilityChange) {
      this.refocusAfterVisibilityChange = false;
      this.modeFocus.focus();
    }
    if (this.restoredTile) {
      const index = this.visibleIds.indexOf(this.restoredTile);
      if (index >= 0) this.tileScroll.scroll_to_item(index);
      this.restoredTile = null;
      cx.notify();
    }
    const visible = new Set(this.visibleIds);
    const tab = activeTab();
    if (tab && tab !== this.lastTab) {
      const tabPanes = panes().filter(pane => pane.tab === tab);
      const target = focusedTileTarget(tab, tabPanes, this.ordered, visible);
      if (target || tabPanes.length) this.lastTab = tab;
      if (target?.tile) this.selectTile(target.tile, this.visibleIds, cx);
      if (target?.terminal) run("terminal.peek", { terminal: target.terminal });
    }
    const active = this.cards.get(this.selectedId);
    this.refreshAttention();
    this.refreshPreview(active, PREVIEW_INTERVAL, cx);
    const pending = this.ordered.filter(session => visible.has(session.info.id) && session !== active && (!session.info.host || session.info.handoff))
      .sort((a, b) => (a.previewRequestedAt ?? 0) - (b.previewRequestedAt ?? 0));
    let remaining = MAX_BACKGROUND_PREVIEWS - [...this.previewReads].filter(session => session !== active).length;
    for (const session of pending) {
      if (remaining <= 0) break;
      if (this.refreshPreview(session, BACKGROUND_PREVIEW_INTERVAL, cx)) remaining--;
    }
  }

  refreshPreview(session, interval, cx) {
    if (!session || (session.info.host && !session.info.handoff) || this.previewReads.has(session)) return false;
    const now = Date.now();
    if (now - (session.previewRequestedAt ?? 0) < interval) return false;
    session.previewRequestedAt = now;
    this.previewReads.add(session);
    cx.spawn(async cx => {
      try {
        await session.readTerminal(cx).catch(() => {});
      } finally {
        this.previewReads.delete(session);
      }
    });
    return true;
  }

  close() {
    this.menuFocus?.release();
    this.menuScroll?.release();
    this.modeFocus?.release();
    this.tileScroll?.release();
    for (const session of this.cards.values()) session.close({ keepDraft: true });
    this.cards.clear();
  }

  syncVisibleTiles(tileLayout) {
    const ids = orderedTileIds(this.ordered.map(session => session.info.id), tileLayout);
    const hidden = tileLayout.hidden ?? [];
    const restored = this.hiddenIds?.find(id => ids.includes(id));
    if (this.hiddenIds && (this.hiddenIds.length !== hidden.length || this.hiddenIds.some(id => !hidden.includes(id)))) {
      this.refocusAfterVisibilityChange = true;
    }
    this.hiddenIds = hidden;
    if (restored) this.restoredTile = restored;
    const initial = restored ?? this.selectedId ?? selectedSession(ids.map(id => this.cards.get(id)), null, this.initialTerminal)?.info.id;
    this.selectedId = visibleTileSelection(ids, this.visibleIds, initial);
    this.visibleIds = ids;
  }

  selectTile(id, ids, cx) {
    if (!id || id === this.selectedId || !this.cards.has(id)) return;
    this.selectedId = id;
    this.refreshAttention();
    this.tileScroll.scroll_to_item(ids.indexOf(id));
    this.checkTileArrows(cx);
    cx.notify();
    this.refreshPreview(this.cards.get(id), PREVIEW_INTERVAL, cx);
  }

  tileArrowTarget(direction) {
    return tileScrollTarget(this.visibleIds.length, this.tileScroll.offset().x, this.tileScroll.viewport_size().width,
      SESSION_TILE_WIDTH, SESSION_TILE_GAP, direction, this.tileScroll.content_size().width);
  }

  checkTileArrows(cx) {
    if (this.tileArrowCheck) return;
    this.tileArrowCheck = true;
    cx.timer.after(24, cx => {
      this.tileArrowCheck = false;
      const left = this.tileArrowTarget(-1) !== null;
      const right = this.tileArrowTarget(1) !== null;
      if (left === this.tileArrows?.left && right === this.tileArrows?.right) return;
      this.tileArrows = { left, right };
      cx.notify();
    });
  }

  scrollArrow(direction, t) {
    const side = direction < 0 ? "left" : "right";
    const label = `Scroll sessions ${side}`;
    const enabled = this.tileArrows?.[side] !== false;
    return ghost(`zen-scroll-${side}`, label, t, (_event, cx) => {
      const target = this.tileArrowTarget(direction);
      if (target === null) return;
      this.tileScroll.scroll_to_item(target);
      this.checkTileArrows(cx);
      cx.notify();
    }).size(28).px(0).justify_center().flex_none().disabled(!enabled).tooltip(label)
      .child(svg(`mods/workspace-chrome/chevron-${side}.svg`).size(15).text_color(enabled ? t.foreground : t.dim));
  }

  refreshAttention() {
    for (const id of this.seenFinishes) {
      const session = this.cards.get(id);
      if (!session || !isFinished(session.state, session.info.status)) this.seenFinishes.delete(id);
    }
    for (const id of this.visitedAttention) {
      if (!needsAttention(this.cards.get(id)?.state)) this.visitedAttention.delete(id);
    }
    const active = this.cards.get(this.selectedId);
    if (active && isFinished(active.state, active.info.status)) this.seenFinishes.add(this.selectedId);
  }

  jumpToAttention(ids, cx) {
    this.refreshAttention();
    const tiles = ids.map(id => {
      const session = this.cards.get(id);
      return { id, state: session.state, unread: isFinished(session.state, session.info.status) && !this.seenFinishes.has(id) };
    });
    if (needsAttention(this.cards.get(this.selectedId)?.state)) this.visitedAttention.add(this.selectedId);
    const id = nextAttentionTile(tiles, this.selectedId, this.visitedAttention);
    if (!id) {
      notify({ title: "No other sessions need attention", timeout: 1600 });
      return;
    }
    if (needsAttention(this.cards.get(id).state)) {
      if (this.visitedAttention.has(id)) this.visitedAttention.clear();
      this.visitedAttention.add(id);
    }
    this.modeFocus.focus();
    this.selectTile(id, ids, cx);
  }

  wheelTile(event, ids, cx) {
    const lines = event.delta_lines?.y ? event.delta_lines : null;
    const delta = lines ?? event.delta;
    const phase = event.touch_phase;
    const boundary = phase === "started" || phase === "ended" || phase === "cancelled";
    if (event.modifiers.alt || event.modifiers.control || event.modifiers.platform || !ids.length
      || Math.abs(delta.x) > Math.abs(delta.y) || (!boundary && !delta.y)) return;
    cx.stop_propagation();
    if (this.drag.pending) return;
    let step = -Math.sign(delta.y);
    if (!lines) {
      this.trackpad = trackpadTileStep(this.trackpad, { phase, delta: delta.y, at: Date.now() });
      step = this.trackpad.step;
    }
    if (!step) return;
    const id = stepTile(ids, this.selectedId, step);
    if (id !== this.selectedId) this.modeFocus.focus();
    this.selectTile(id, ids, cx);
  }

  renderTileMenu(t) {
    const { id, ids } = this.tileMenu;
    const layout = shared(TILE_LAYOUT) ?? {};
    const pinned = new Set(layout.pinned);
    const peers = orderedTileIds(ids, layout).filter(peer => pinned.has(peer) === pinned.has(id));
    const index = peers.indexOf(id);
    const actions = [[pinned.has(id) ? "Unpin tile" : "Pin tile", "pin"]];
    if (index > 0) actions.push(["Move earlier", "earlier"]);
    if (index >= 0 && index < peers.length - 1) actions.push(["Move later", "later"]);
    actions.push(["Hide from Zen Mode", "hide"]);
    const items = actions.map(([label, action]) => ({ id: action, label, apply: () => {
      setShared(TILE_LAYOUT, editTileLayout(shared(TILE_LAYOUT) ?? {}, ids, id, action));
      closeOverlay(props().overlay);
    } }));
    return this.renderMenu("zen-tile-menu", items, t);
  }

  openSessionPicker(position) {
    openOverlay({ mod: "herdr-zen-mode", kind: "popup", at: position ?? "pointer", width: 325, props: { sessionPicker: true } });
  }

  renderSessionPicker(t) {
    const live = sessions(agents(), terminals());
    const byId = new Map(live.map(info => [info.id, info]));
    const ids = [...byId.keys()];
    const tileLayout = shared(TILE_LAYOUT) ?? {};
    const hidden = hiddenTileIds(ids, tileLayout);
    const items = hidden.map(id => {
      const info = byId.get(id);
      const title = panelTitle(info.title, info.project);
      const label = info.project ? `${title} · ${info.project}` : title;
      return {
        id, label, description: `Restore ${label}`, glyph: "plus",
        apply: () => {
          setShared(TILE_LAYOUT, editTileLayout(shared(TILE_LAYOUT) ?? {}, ids, id, "show"));
          closeOverlay(props().overlay);
        },
      };
    });
    items.push({ id: "new", label: "New session…", glyph: "plus", apply: () => {
      closeOverlay(props().overlay);
      run("mod.open", { name: "herdr-zen-chat" });
    } });
    items.push({ id: "terminal", label: "New terminal session…", glyph: "terminal", apply: () => {
      closeOverlay(props().overlay);
      openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 });
    } });
    items.push({ id: "space", label: "New space", glyph: "plus", apply: () => {
      closeOverlay(props().overlay);
      run("space.new");
    } });
    return this.renderMenu("zen-session-picker", items, t, hidden.length ? "Hidden sessions" : "");
  }

  renderMenu(id, items, t, heading = "") {
    this.menuIndex = Math.min(this.menuIndex, items.length - 1);
    return v_flex().id(id).track_focus(this.menuFocus).w_full().p(4).bg(t.popover)
      .on_key_down((event, cx) => {
        if (event.key === "enter") { cx.stop_propagation(); items[this.menuIndex]?.apply(); return; }
        const step = event.key === "up" ? -1 : event.key === "down" ? 1 : 0;
        if (!step) return;
        this.menuIndex = (this.menuIndex + step + items.length) % items.length;
        this.menuScroll.scroll_to_item(this.menuIndex);
        cx.stop_propagation();
        cx.notify();
      })
      .when(Boolean(heading), el => el.child(div().px(8).pt(4).pb(3).text_color(t.muted).child(heading)))
      .child(v_flex().id(`${id}-rows`).w_full().max_h(332).min_h(0).gap(2)
        .overflow_y_scrollbar().mode("hover").track_scroll(this.menuScroll)
        .children(items.map(({ id: itemId, label, description = label, glyph, apply }, position) => ghost(`${id}-${itemId}`, description, t, apply)
          .w_full().h(32).flex_none().min_w(0).justify_start().tooltip(description)
          .when(position === this.menuIndex, el => el.bg(t.selected))
          .when(Boolean(glyph), el => el.child(icon(glyph, 14).flex_none().text_color(t.muted)))
          .child(div().min_w(0).truncate().child(label)))));
  }

  render() {
    const palette = theme();
    const config = settings();
    const type = modeTypography(config);
    const zoom = config.zoom || 1;
    const heading = Math.round(Math.min(type.size * 3.8,
      Math.max(type.size * 2.4, type.size * 1.2 + this.viewportWidth * .025)));
    const t = { ...palette, ...type, zoom, heading, headingLine: Math.ceil(heading * 1.18), viewportWidth: this.viewportWidth };
    if (this.tileMenu) return this.renderTileMenu(t);
    if (this.sessionPicker) return this.renderSessionPicker(t);
    const tileLayout = shared(TILE_LAYOUT) ?? {};
    this.syncVisibleTiles(tileLayout);
    const ids = this.visibleIds;
    const hiddenCount = this.ordered.length - ids.length;
    const addHint = hiddenCount ? `Add session · ${hiddenCount} hidden · Ctrl+Shift+A` : "Add session · Ctrl+Shift+A";
    const active = this.cards.get(this.selectedId);
    const openPicker = (event, cx) => {
      cx.stop_propagation();
      this.openSessionPicker(event.position);
    };
    const wheel = (event, cx) => this.wheelTile(event, ids, cx);
    const composer = active && ["ready", "working", "connecting"].includes(active.state);
    const titlebarHeight = layout()?.children?.find(block => block.id === "zen-tab-bar")?.size?.px ?? 0;
    // Center the usual one-line composer and short reply once, independent of streamed content.
    const baselineHeight = active ? TITLE_PROMPT_GAP + READING_SECTION_GAP
      + Math.max(SESSION_OPEN_WIDTH, t.headingLine) + t.leading * 6
      + (composer ? READING_SECTION_GAP + Math.max(27, t.leading + 6) : 0) : 80;
    const inset = readingInset(this.viewportHeight, active ? this.dockHeight : 0, titlebarHeight, baselineHeight);
    const body = v_flex().w_full().max_w(CONTENT_WIDTH).px(CONTENT_PADDING).pt(inset).pb(12).gap(READING_SECTION_GAP).flex_none();
    let dock = null;
    if (active) {
      const tiles = ids.map(id => this.cards.get(id));
      const rowWidth = tiles.length * (SESSION_TILE_WIDTH + SESSION_TILE_GAP) - SESSION_TILE_GAP;
      const overflow = rowWidth > (this.tileDockWidth ?? SESSION_STRIP_MAX_WIDTH) - 2 * CONTENT_PADDING + 0.5;
      body.child(panel(active, t).flex_none())
        .when(composer, el => el.child(prompt(active, t, () => this.modeFocus.focus()).flex_none()));
      dock = v_flex().id("zen-tile-dock").relative().w_full().max_w(SESSION_STRIP_MAX_WIDTH).px(CONTENT_PADDING).pt(4).pb(6)
        .on_size_change(({ width, height }, cx) => {
          const logicalHeight = Math.round(height / zoom);
          const logicalWidth = Math.round(width / zoom);
          if (logicalHeight === this.dockHeight && logicalWidth === this.tileDockWidth) return;
          this.dockHeight = logicalHeight;
          this.tileDockWidth = logicalWidth;
          cx.notify();
        })
        .child(h_flex().w_full().min_w(0).items_center().gap(SESSION_TILE_GAP)
          .when(overflow, el => el.child(this.scrollArrow(-1, t)))
          .child(sessionStrip(tiles, active, t, new Set(tileLayout.pinned), this.drag, {
            wheel: (event, cx) => {
              if (Math.abs(event.delta.x) > Math.abs(event.delta.y)) this.checkTileArrows(cx);
              wheel(event, cx);
            },
            scroll: this.tileScroll,
            checkArrows: cx => this.checkTileArrows(cx),
            select: (id, cx) => this.selectTile(id, ids, cx),
            openMenu: (id, point, cx) => {
              cx.stop_propagation();
              openOverlay({ mod: "herdr-zen-mode", kind: "popup", at: point ?? "pointer", width: 208, props: { tileMenu: { id, ids: this.ordered.map(session => session.info.id) } } });
            },
          }))
          .when(overflow, el => el.child(this.scrollArrow(1, t))))
        .child(ghost("zen-add-session", "Add session", t, openPicker).absolute().right(0).top(4)
          .size(28).px(0).justify_center().tooltip(addHint).child(icon("plus", 15)));
    } else {
      body.items_center()
        .child(div().text_color(t.muted).child(this.ordered.length ? "All sessions are hidden." : "No live agent sessions."))
        .child(ghost("zen-add-session", "Add session", t, openPicker).h(32).tooltip("Ctrl+Shift+A")
          .child(icon("plus", 14)).child("Add session"));
    }
    return v_flex().id("zen-mode").size_full().min_h(0).bg(t.background).font_family(type.face)
      .track_focus(this.modeFocus)
      .when(!active?.inputFocused, el => el.key_context("HerdrZenMode"))
      .on_action("zen_mode_next_attention", (_event, cx) => this.jumpToAttention(ids, cx))
      .on_action("zen_mode_focus_reply", () => { if (composer) active.input.focus(); })
      .on_action("zen_mode_add_session", (_event, cx) => { cx.stop_propagation(); this.openSessionPicker(); })
      .when(ids.length > 0, el => {
        TILE_SHORTCUTS.forEach(({ action }, index) => {
          el.on_action(action, (_event, cx) => this.selectTile(ids[index], ids, cx));
        });
        return el;
      })
      .on_scroll_wheel(wheel)
      .on_window_mouse_move((event, cx) => this.drag.track(event, cx))
      .on_window_mouse_up("left", (_event, cx) => this.drag.clearAfterRelease(cx))
      .text_size(type.size).line_height(`${type.leading}px`).text_color(t.foreground)
      .child(v_flex().id("zen-reading-viewport").flex_1().min_h(0).min_w(0).overflow_y_scrollbar().mode("hover")
        .on_scroll_wheel(wheel)
        .on_size_change(({ height, width }, cx) => {
          const logicalHeight = Math.round(height / zoom);
          const logicalWidth = Math.round(width / zoom);
          if (logicalHeight === this.viewportHeight && logicalWidth === this.viewportWidth) return;
          this.viewportHeight = logicalHeight;
          this.viewportWidth = logicalWidth;
          cx.notify();
        })
        .child(v_flex().id("zen-reading-content").w_full().min_h(this.viewportHeight).items_center().flex_none()
          .on_scroll_wheel(wheel).child(body)))
      .when(Boolean(dock), el => el.child(v_flex().w_full().flex_none().items_center().child(dock)));
  }
}
