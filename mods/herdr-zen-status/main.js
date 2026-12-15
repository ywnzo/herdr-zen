import { View, div, svg } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, exec, focused, home, nextCommand, notify, openOverlay, panes, props, shared, spaces, terminalRows, theme, window } from "herdr";
import { branchFor, folderLabel, gitCounts, modelFromRows, quotaChips, quotaDetails } from "./model.js";

const MOD = "herdr-zen-status";
const ROW_COUNT = 14;
const QUOTA_SNAPSHOT = "usage-bar.snapshot";
const QUOTA_PROVIDERS = "usage-bar.providers";
const icons = "mods/workspace-chrome";
const glyph = (name, size, color) => svg(`${icons}/${name}.svg`).size(size).flex_none().text_color(color);
const text = value => div().min_w(0).truncate().child(value);

function context() {
  const focus = focused();
  const space = spaces().find(space => space.id === focus?.space || (!focus && space.active));
  const pane = focus?.pane && panes().find(p => p.pane === focus.pane && p.terminal === focus.terminal && !focus.shown);
  const terminal = pane?.terminal ?? null;
  const program = pane?.app ?? pane?.program?.key;
  const address = focus?.terminal;
  const machine = focus && !focus.pane && address ? (address.includes("/") ? address.split("/")[0] : null) : space?.machine ?? null;
  const cwd = pane?.cwd ?? focus?.cwd ?? space?.folder ?? null;
  const branch = branchFor(pane?.branch, space, cwd, machine);
  const agent = program === "pi" || program === "codex" ? program : null;
  return { terminal, agent, cwd, machine, branch, folder: folderLabel(cwd, machine ? null : home()) };
}

function sampleModel({ terminal, agent }) {
  if (!terminal || !agent || checking()) return null;
  const total = terminalRows(terminal, 0, 1)?.total ?? 0;
  if (!total) return null;
  const rows = terminalRows(terminal, Math.max(0, total - ROW_COUNT), ROW_COUNT)?.rows ?? [];
  return modelFromRows(agent, rows.map(row => row.cells.map(cell => cell.text || " ").join("")));
}

function label(icon, value, color, t) {
  return h_flex().flex_initial().min_w(0).items_center().gap(5).text_color(color)
    .child(glyph(icon, 13, t.muted)).child(text(value));
}

function section(title, t) {
  return div().text_size(11.5).font_semibold().text_color(t.muted).child(title);
}

function detailLine(name, value, t, tone = t.foreground) {
  return h_flex().justify_between().items_center().gap(12).text_size(12.5)
    .child(text(name).flex_none().text_color(t.muted)).child(text(value).text_color(tone));
}

function resetLabel(value, now) {
  if (value === null) return null;
  const remaining = Math.ceil((value - now) / 60_000);
  if (remaining <= 0) return "Reset pending";
  if (remaining < 60) return `Resets in ${remaining}m`;
  const hours = Math.floor(remaining / 60);
  if (hours < 24) return `Resets in ${hours}h ${remaining % 60}m`;
  return `Resets in ${Math.floor(hours / 24)}d ${hours % 24}h`;
}

export default class ZenStatus extends View {
  init(_props, cx) {
    if (props()?.details) {
      this.detail = context();
      this.gitState = this.detail.cwd ? "loading" : "unavailable";
      if (!checking() && this.detail.cwd) this.readGit(this.detail, cx);
    } else if (!checking()) {
      cx.timer.every(1600, cx => {
        if (window()?.visible === false) return;
        const source = context();
        const old = this.model;
        this.updateModel(source);
        if (old !== this.model) cx.notify();
      });
      cx.spawn(async () => {
        for (;;) if (await nextCommand() === "details") this.openDetails();
      });
    }
  }

  openDetails(at = "pointer") {
    openOverlay({ mod: MOD, kind: "popup", at, width: 310, props: { details: true } });
  }

  updateModel(source) {
    const key = source.agent && source.terminal ? JSON.stringify([source.terminal, source.agent]) : null;
    if (key !== this.modelKey) {
      this.modelKey = key;
      this.model = null;
    }
    const next = key ? sampleModel(source) : null;
    if (next && (next.name !== this.model?.name || next.effort !== this.model?.effort)) this.model = next;
  }

  readGit({ cwd, machine }, cx) {
    cx.spawn(async cx => {
      try {
        const result = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false",
          "status", "--porcelain=v2", "--branch", "-z", "--untracked-files=normal"], { cwd, on: machine, timeout: 3500 });
        if (result.code === 0) this.git = gitCounts(result.stdout);
      } catch { /* Missing Git, an unavailable machine, or an inaccessible folder. */ }
      this.gitState = this.git ? "ready" : "unavailable";
      cx.notify();
    });
  }

  renderDetails(t) {
    const { branch, cwd } = this.detail;
    const now = Date.now();
    const quotas = quotaDetails(shared(QUOTA_SNAPSHOT), now);
    const counts = this.git && Object.entries({ staged: "Staged", modified: "Modified", untracked: "Untracked",
      conflicts: "Conflicts", ahead: "Ahead", behind: "Behind" })
      .filter(([key]) => this.git[key] > 0)
      .map(([key, name]) => detailLine(name, String(this.git[key]), t, key === "conflicts" ? t.blocked : t.foreground));
    const caption = this.gitState === "ready" ? "Working tree clean"
      : this.gitState === "loading" ? "Checking the working tree…" : "No Git details available";
    return v_flex().id("zen-status-details").w_full().min_h(0).max_h(460).p(12).gap(12)
      .overflow_y_scrollbar().mode("hover").bg(t.popover).text_color(t.foreground)
      .child(h_flex().justify_between().items_center().gap(10)
        .child(div().font_semibold().text_size(13).child("Status details"))
        .child(Button.new("zen-status-close").size(23).tab_stop(true).items_center().justify_center().rounded(4)
          .accessibility_label("Close status details").tooltip("Close status details")
          .hover(el => el.bg(t.hover)).focus(el => el.bg(t.selected))
          .on_click(() => closeOverlay(props().overlay)).child(glyph("x", 13, t.muted))))
      .child(v_flex().gap(4).child(section("Working tree", t))
        .when(Boolean(cwd), el => el.child(text(cwd).text_size(12).tooltip(cwd)))
        .when(Boolean(branch), el => el.child(detailLine("Branch", branch, t)))
        .when(Boolean(counts?.length), el => el.children(counts))
        .when(!counts?.length, el => el.child(div().text_size(12).text_color(t.muted).child(caption))))
      .child(v_flex().gap(6).child(section("Quotas", t))
        .when(!quotas.length, el => el.child(div().text_size(12).text_color(t.muted).child("No readings from Usage Bar")))
        .children(quotas.map(({ name, state, windows }) => v_flex().gap(3)
          .child(detailLine(name, state === "stale" ? "Reading out of date" : state === "unavailable" ? "No reading" : "", t))
          .children(windows.map(({ label, left, reset }) => {
            const countdown = resetLabel(reset, now);
            return v_flex().gap(1).child(detailLine(label, `${left}% left`, t, left <= 10 ? t.blocked : t.foreground))
              .when(Boolean(countdown), el => el.child(div().text_size(11).text_color(t.muted).child(countdown)));
          })))));
  }

  renderQuota(chip, now, t) {
    const { provider, name, label, left, reset } = chip;
    const caption = [`${name} · ${label}: ${left}% left`, resetLabel(reset, now)].filter(Boolean).join(" · ");
    return Button.new(`zen-quota-${provider}`).h_flex().h(21).px(6).gap(4).items_center().rounded(4).tab_stop(true)
      .accessibility_label(caption).tooltip(caption)
      .hover(el => el.bg(t.hover)).focus(el => el.bg(t.selected))
      .on_click(() => openOverlay({ mod: "usage-bar", props: { provider }, kind: "popup", width: 480,
        height: provider === "claude" ? 380 : 450 }))
      .child(div().child(name))
      .child(div().text_color(left <= 10 ? t.blocked : t.foreground).child(`${left}%`));
  }

  render() {
    const t = theme();
    if (this.detail) return this.renderDetails(t);
    const view = context();
    const key = view.agent && view.terminal ? JSON.stringify([view.terminal, view.agent]) : null;
    if (key !== this.modelKey) this.updateModel(view);
    const model = this.model;
    const now = Date.now();
    const quotas = quotaChips(shared(QUOTA_SNAPSHOT), shared(QUOTA_PROVIDERS), now);
    return h_flex().id(MOD).size_full().min_w(0).items_center().px(10).gap(3)
      .bg(t.popover).text_size(12).text_color(t.muted)
      .child(h_flex().flex_1().min_w(0).items_center().gap(6).overflow_hidden()
        .when(Boolean(view.folder), el => el.child(label("folder", view.folder, t.foreground, t).tooltip(view.cwd)))
        .when(Boolean(view.branch), el => el.child(Button.new("zen-status-branch").h_flex().h(20).px(7).gap(5)
          .min_w(0).flex_initial().tab_stop(true).items_center().text_size(11.5).text_color(t.foreground)
          .accessibility_label(`Copy branch: ${view.branch}`).tooltip(`${view.branch} · Click to copy`)
          .hover(chip => chip.bg(t.hover)).focus(chip => chip.bg(t.selected))
          .on_click((_event, cx) => {
            cx.write_to_clipboard(view.branch);
            notify({ title: "Copied branch", timeout: 1500 });
          })
          .child(glyph("git-branch", 11, t.accent)).child(text(view.branch).max_w(200)))))
      .when(Boolean(model), el => el.child(h_flex().id("zen-status-model").h(20).px(7).gap(5).min_w(0).flex_initial()
        .items_center().text_size(11.5).text_color(t.foreground)
        .tooltip(model.effort ? `${model.name} · ${model.effort} effort` : model.name)
        .child(svg(`mods/${MOD}/model.svg`).size(11).flex_none().text_color(t.ansi3 ?? t.accent))
        .child(text(model.name).max_w(164))
        .when(Boolean(model.effort), chip => chip.child(text(model.effort).text_color(t.muted)))))
      .child(Button.new("zen-status-open").h_flex().h(21).px(6).flex_none().items_center().rounded(4).tab_stop(true)
        .accessibility_label("Status details").tooltip("Working tree and quotas")
        .hover(el => el.bg(t.hover).text_color(t.foreground)).focus(el => el.bg(t.selected))
        .on_click(event => this.openDetails(event?.position)).child("Details"))
      .when(quotas.length > 0, el => el.child(h_flex().min_w(0).flex_initial().items_center().overflow_x_scroll()
        .children(quotas.map(chip => this.renderQuota(chip, now, t)))));
  }
}
