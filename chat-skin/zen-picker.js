import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, focused, home, knownAgents, notify, props, run, spaces } from "herdr";
import { readConfig } from "./connection.js";
import { hexId, icon, MOD, PROVIDER_NAMES, tildePath } from "./util.js";

const alias = { "claude-code": "claude", antigravity: "agy" };
const close = () => closeOverlay(props().overlay);

export class ZenPicker {
  constructor(cx) {
    this.focus = cx.focus_handle();
    this.rows = [];
    this.index = 0;
    this.loading = true;
    const focus = focused();
    this.space = spaces().find(space => space.id === focus?.space);
    this.remote = this.space?.machine || (focus?.pane === null && focus?.terminal?.includes("/"));
    this.cwd = focus?.cwd || this.space?.folder;
    this.focus.focus();
    if (checking()) return;
    cx.timer.after(90, () => this.focus.focus());
    cx.spawn(async context => {
      try {
        const [config, known] = await Promise.all([readConfig(), knownAgents().catch(() => [])]);
        const installed = new Set(known.filter(agent => agent.installed).map(agent => alias[agent.key] ?? agent.key));
        if (!config.host) this.error = "Install the Herdr Chat host to start a chat.";
        else this.rows = Object.entries(PROVIDER_NAMES).filter(([id]) => config.agent(id).command || installed.has(id));
      } catch {
        this.error = "Couldn’t load the available agents.";
      } finally {
        this.loading = false;
        context.notify();
      }
    });
  }

  open(choice) {
    if (!choice || this.opening || this.remote) return;
    this.opening = true;
    const [provider, label] = choice;
    const space = this.space && spaces().find(space => space.id === this.space.id);
    if (this.space && !space) {
      notify({ title: "The project has closed", level: "warning" });
      close();
      return;
    }
    run("tab.new", {
      ...(space ? { space: space.id } : {}),
      name: label, mod: MOD,
      props: { chat: `c-${hexId(8)}`, provider, ...(this.cwd ? { cwd: this.cwd } : {}) },
    });
    close();
  }

  render(t) {
    const usable = !this.remote && !this.loading && this.rows.length;
    const message = this.remote ? "Open a local project to start a chat."
      : this.error ?? (this.loading ? "Checking available agents…" : "No chat agents are configured.");
    return v_flex().id("zen-chat-picker").track_focus(this.focus).w_full().p(12).gap(8)
      .bg(t.popover).text_color(t.foreground)
      .on_key_down((event, cx) => {
        const { key } = event;
        if (key === "escape") close();
        else if (usable && key === "enter") this.open(this.rows[this.index]);
        else if (usable && (key === "up" || key === "down")) {
          this.index = (this.index + (key === "up" ? -1 : 1) + this.rows.length) % this.rows.length;
          cx.notify();
        } else return;
        cx.stop_propagation();
      })
      .child(h_flex().items_center().justify_between().px(5)
        .child(div().text_size(15).font_semibold().child("New chat"))
        .child(Button.new("zen-chat-picker-close").size(25).rounded(5).text_color(t.muted)
          .accessibility_label("Close").hover(el => el.bg(t.hover)).child(icon("x", 14)).on_click(close)))
      .when(Boolean(this.cwd), el => el.child(div().px(5).truncate().text_size(12).text_color(t.muted).child(tildePath(this.cwd, home()))))
      .when(Boolean(usable), el => el.child(v_flex().gap(2).children(this.rows.map((choice, index) =>
        Button.new(`zen-chat-provider:${choice[0]}`).h_flex().h(34).w_full().gap(8).px(8).rounded(5)
          .justify_start().items_center().text_color(t.foreground)
          .when(index === this.index, row => row.bg(t.selected)).hover(row => row.bg(t.hover))
          .child(div().text_color(t.muted).child(icon("message", 14)))
          .child(div().flex_1().text_size(13).child(choice[1]))
          .when(index === this.index, row => row.child(div().text_size(11.5).text_color(t.muted).child("Enter")))
          .on_click(() => this.open(choice))))))
      .when(!usable, el => el.child(div().px(5).py(7).text_size(12.5).text_color(t.muted).child(message)));
  }
}
