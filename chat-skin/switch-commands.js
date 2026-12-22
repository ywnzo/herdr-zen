import { View, div } from "gpui-kit";
import { checking, focused, hc, nextCommand, notify, panes, run, terminals } from "herdr";
import { continueAsChat } from "./continue.js";
import { readRegistry } from "./connection.js";
import { switchError, paneSelector, planReturn, switchTarget } from "./switch-target.js";
import { hexId } from "./util.js";
import { getDoc } from "./hostpane.js";
import { editPanes, replaceInCurrentTab } from "./pane-document.js";
import { parkedChats, showChat, showTerminal } from "./pane-swap.js";

export default class extends View {
  init(_props, cx) {
    if (checking()) return;
    this.pending = new Set();
    this.parked = new Set();
    cx.timer.every(500, cx => this.finishReturns(cx));
    cx.spawn(async () => {
      try {
        for (const address of parkedChats((await getDoc()).value)) this.parked.add(address);
      } catch {
        // A later explicit switch reads the current document before changing it.
      }
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        try {
          if (command.startsWith("pane:")) await this.switchPane(command, cx);
          else if (command.startsWith("continue:")) await continueAsChat(command.slice(9), cx);
          else if (command.startsWith("return:")) await this.returnToChat(command.slice(7), cx);
          else if (command.startsWith("show:")) {
            const [pane, terminal] = command.slice(5).split(":");
            await this.showTerminal(pane, terminal, cx);
          } else if (command === "toggle") await this.toggle(cx);
        } catch (error) {
          notify({ title: "Switch to Zen Chat", body: switchError(error), level: "warning" });
        }
      }
    });
  }

  async switchPane(command, cx) {
    const [, slot, expected] = command.split(":");
    const current = () => panes().find(p => p.pane === slot && p.tab === focused()?.tab &&
      (expected === "chat" ? p.mod === "herdr-zen-chat" : p.terminal === expected));
    if (!current()) return;
    if (focused()?.pane !== slot) run("pane.focus", { pane: slot });
    for (let i = 0; i < 12 && focused()?.pane !== slot; i++) await cx.sleep(25);
    const pane = current();
    if (!pane || focused()?.pane !== slot) return;
    const target = paneSelector(pane, [pane], terminals());
    if (!target?.command) return;
    if (target.mode === "chat") run(target.command);
    else if (target.linked) await this.returnToChat(expected, cx);
    else await continueAsChat(expected, cx, slot);
  }

  async toggle(cx) {
    const target = switchTarget(focused(), panes(), terminals());
    if (target?.kind === "chat") run(`herdr-zen-chat.zen-terminal:${target.pane}`);
    else if (target?.kind === "return") await this.returnToChat(target.terminal, cx);
    else if (target?.kind === "terminal") await continueAsChat(target.terminal, cx, focused()?.pane);
    else notify({ title: "Switch chat and terminal", body: "Focus Zen Chat or a Pi, Claude Code, or Codex terminal.", level: "info" });
  }

  async showTerminal(slot, address, cx) {
    this.pending.delete(address);
    const stillFocused = () => focused()?.pane === slot;
    for (let i = 0; i < 30 && stillFocused(); i++) {
      const terminal = terminals().find(item => item.address === address);
      const chat = terminal?.labels?.["herdr-chat.zen-tui"];
      if (terminal?.state === "live" && chat) {
        const placeholder = `p${hexId(32)}`;
        const didSwap = await editPanes(doc => showTerminal(doc, slot, chat, address, placeholder), cx, stillFocused);
        if (didSwap) this.parked.add(address);
        else if (stillFocused()) throw new Error("Could not switch this pane. Try again when the layout is settled.");
        return;
      }
      await cx.sleep(100);
    }
  }

  async returnToChat(address, cx) {
    const plan = this.returnPlan(address);
    if (!plan) return;
    if (await this.restoreChat(address, cx)) {
      this.pending.add(address);
      await this.finishReturns(cx);
      return;
    }
    if (this.parked.has(address)) throw new Error("Could not restore this pane. Try again when the layout is settled.");
    const { owner, pane, ready } = plan;
    if (!pane) return;
    // Older versions could leave the terminal as the only pane in the tab.
    // Reattach the saved chat to that pane before ending the terminal.
    const chat = terminals().find(item => item.address === address)?.labels?.["herdr-chat.zen-tui"];
    const registry = /^c-[0-9a-f]{8}$/.test(chat ?? "") ? await readRegistry(chat) : null;
    if (!owner && (!registry?.sessionFile || !ready)) {
      throw new Error("Wait for the terminal to be idle and make sure its session is saved.");
    }
    const props = { chat, provider: registry?.provider, cwd: registry?.cwd, session: registry?.sessionFile };
    if (!owner) {
      const current = await hc(["get", address, "--json"]);
      if (current.code !== 0) throw new Error("The terminal could not be inspected.");
      props.afterPid = JSON.parse(current.stdout).pid;
    }
    await replaceInCurrentTab(address, pane, props, cx, () => owner || this.returnPlan(address)?.ready);
    this.pending.add(address);
    await this.finishReturns(cx);
  }

  async restoreChat(address, cx) {
    const slot = await editPanes(doc => showChat(doc, address), cx);
    if (!slot) return false;
    this.parked.delete(address);
    for (let i = 0; i < 12; i++) {
      const owner = panes().find(item => item.pane === slot && item.mod === "herdr-zen-chat");
      if (owner) {
        const focus = focused();
        const host = terminals().find(item => item.address === focus?.terminal);
        if (owner.tab === focus?.tab && (!focus.pane || host?.labels?.["herdr-chat.role"] === "host")) {
          run("pane.focus", { pane: slot });
        }
        break;
      }
      await cx.sleep(100);
    }
    return true;
  }

  returnPlan(address) {
    return planReturn(terminals().find(item => item.address === address), panes());
  }

  async finishReturns(cx) {
    if (this.checkingReturns || (!this.pending.size && !this.parked.size)) return;
    this.checkingReturns = true;
    try {
      for (const address of this.pending) {
        const plan = this.returnPlan(address);
        if (!plan) this.pending.delete(address);
        else if (!plan.pane && plan.ready) {
          this.pending.delete(address);
          const result = await hc(["kill", address]);
          if (result.code !== 0) throw new Error("The terminal could not be stopped after restoring chat.");
        }
      }
      for (const address of this.parked) {
        if (terminals().some(item => item.address === address && item.state === "live")) continue;
        const result = await hc(["get", address, "--json"]);
        const record = JSON.parse(result.stdout || result.stderr || "{}");
        if (record.state !== "finished" && record.error?.kind !== "not_found") continue;
        if (!await this.restoreChat(address, cx) && !parkedChats((await getDoc()).value).includes(address)) {
          this.parked.delete(address);
        }
      }
    } catch (error) {
      notify({ title: "Back to Chat", body: String(error?.message ?? error), level: "warning" });
    } finally {
      this.checkingReturns = false;
    }
  }

  render() {
    return div();
  }
}
