#!/usr/bin/env python3
"""Build Zen Chat against the locally installed Herdr Chat 0.7 renderer."""

import argparse
import json
import re
import shutil
import sys
from pathlib import Path

MOD = "herdr-zen-chat"
SKIN = Path(__file__).resolve().parent
SWITCH = f"{MOD}-switch"
MENU = f"{MOD}-menu"
MODE = "herdr-zen-mode"


def patch(path, changes):
    source = path.read_text()
    for before, after in changes:
        if source.count(before) != 1:
            raise ValueError(f"{path.name} has an unexpected renderer; expected one occurrence of {before!r}")
        source = source.replace(before, after, 1)
    path.write_text(source)


def write_manifest(destination, manifest):
    (destination / "mod.json").write_text(json.dumps(manifest, indent=2) + "\n")


def build_switch(source, destination, license_path):
    destination.mkdir()
    upstream = (source / "main.js").read_text()
    helpers = upstream.split("const term = (addr)", 1)[1].split("/**\n * Continue as chat (research", 1)[0]
    idle_check = upstream.split("async function stillRuns(", 1)[1].split("// The floating block:", 1)[0]
    continuation = destination / "continue.js"
    continuation.write_text(
        'import { appHome, exec, focused, hc, notify, panes, readTextFile, terminals } from "herdr";\n'
        'import os from "os";\n'
        'import { hexId } from "./util.js";\n'
        'import { replaceInCurrentTab } from "./pane-document.js";\n\n'
        f"const term = (addr){helpers}"
        f"async function stillRuns({idle_check}"
        + (SKIN / "continue-session.js").read_text()
    )
    patch(continuation, [
        ("const NAMES = Object.fromEntries(CHOICES.map((c) => [c.id, c.label]));\n", ""),
        ("// knownAgents() keys → our ids, for the launcher's installed check (every agent of CHOICES).\n"
         'const KNOWN_AGENTS = { ...HERDR_AGENTS, agy: "agy", antigravity: "agy" };\n', ""),
    ])
    for name in ("hostpane.js", "connection.js", "transport.js", "platform.js", "chord.js", "util.js"):
        shutil.copyfile(source.parent / "chat" / name, destination / name)
    for name in ("pane-document.js", "pane-swap.js", "codex-session.py", "pi-session.py"):
        shutil.copyfile(SKIN / name, destination / name)
    shutil.copyfile(SKIN / "switch-commands.js", destination / "main.js")
    shutil.copyfile(SKIN / "switch-target.js", destination / "switch-target.js")
    shutil.copyfile(license_path, destination / "LICENSE")
    write_manifest(destination, {
        "place": "none",
        "palette": [{"title": "Zen: Switch chat and terminal", "command": f"{SWITCH}.toggle",
                     "words": "chat terminal continue switch"}],
    })


def build_menu(source, destination, license_path):
    destination.mkdir()
    for name in ("main.js", "menu-base.js", "mod.json"):
        shutil.copyfile(source / name, destination / name)
    shutil.copyfile(SKIN / "switch-target.js", destination / "switch-target.js")
    shutil.copyfile(license_path, destination / "LICENSE")
    patch(destination / "main.js", [
        ('["Open as chat", () => openOverlay({ mod: "chat",',
         f'["Open in Zen Chat", () => openOverlay({{ mod: "{MOD}",'),
        ('["Open as a chat tab", () => openOverlay({ mod: "chat",',
         f'["Open Zen Chat tab", () => openOverlay({{ mod: "{MOD}",'),
        ("    const tui = tuiOf(props());",
         '    const target = props()?.target?.terminal;\n'
         '    const linked = terminals().find(t => t.address === target && t.labels?.["herdr-chat.zen-tui"]);\n'
         f'    if (linked) return [["Back to Zen Chat", () => run(`{SWITCH}.return:${{target}}`)]];\n'
         '    const tui = tuiOf(props());'),
        ('["Continue as chat", null, tui.note]', '["Continue in Zen Chat", null, tui.note]'),
        ('["Continue as chat", () => run(`new-chat.continue:${tui.address}`)]',
         f'["Continue in Zen Chat", () => run(`{SWITCH}.continue:${{tui.address}}`)]'),
    ])


def build_mode(chat, destination, license_path, new_chat):
    shutil.copytree(SKIN.parent / "mods" / MODE, destination,
                    ignore=shutil.ignore_patterns("gpui-kit.d.ts", "config.json"))
    for module in ("drag.js", "indicator-assets.js", "status-indicator.js"):
        shutil.copyfile(SKIN.parent / "mods" / "herdr-zen" / module, destination / module)
    shutil.copyfile(license_path, destination / "LICENSE")
    vendor = destination / "chat"
    vendor.mkdir()
    files = ["connection.js", "store.js", "dialogs.js", "util.js", "files.js"]
    while files:
        name = files.pop()
        if (vendor / name).exists():
            continue
        code = (chat / name).read_text()
        (vendor / name).write_text(code)
        files.extend(re.findall(r'from "\./([\w-]+\.js)"', code))

    upstream = (new_chat / "main.js").read_text()
    helpers = upstream.split("async function chatConfig()", 1)[1].split("const winPid", 1)[0]
    (vendor / "native-session.js").write_text(
        'import { appHome, exec, hc, readTextFile } from "herdr";\n'
        'import os from "os";\n\n'
        'async function chatConfig()' + helpers +
        'export async function activeTranscript(address, provider) {\n'
        '  if (!/^t[0-9a-z]+$/.test(address) || !["pi", "claude", "codex"].includes(provider)) return null;\n'
        '  const result = await hc(["get", address, "--json"]);\n'
        '  if (result.code !== 0) return null;\n'
        '  const info = JSON.parse(result.stdout);\n'
        '  const cwd = info.foreground?.cwd || info.cwd;\n'
        '  if (!cwd || info.state !== "live") return null;\n'
        '  if (provider !== "codex") {\n'
        '    const cfg = await chatConfig();\n'
        '    const found = await tuiSession(cfg, provider, info, cwd, info.labels?.["herdr-chat.session"]);\n'
        '    return typeof found.session === "string" && found.session.endsWith(".jsonl") ? found.session : null;\n'
        '  }\n'
        '  // A directory match can belong to another terminal. Use only a rollout opened by this process.\n'
        '  if (os.platform() !== "linux") return null;\n'
        '  const pid = info.foreground?.pid ?? info.pid;\n'
        '  if (!Number.isInteger(pid) || pid <= 0) return null;\n'
        '  const fd = await exec("find", [`/proc/${pid}/fd`, "-maxdepth", "1", "-lname", "*/rollout-*.jsonl", "-printf", "%l\\n"]);\n'
        '  if (fd.code !== 0) return null;\n'
        '  const candidates = new Set(fd.stdout.trim().split("\\n"));\n'
        '  let transcript = null;\n'
        '  for (const path of candidates) {\n'
        '    if (!path.endsWith(".jsonl")) continue;\n'
        '    const header = await exec("head", ["-n", "1", "--", path]);\n'
        '    try {\n'
        '      const meta = JSON.parse(header.stdout);\n'
        '      if (meta.type === "session_meta" && typeof meta.payload?.source === "string") {\n'
        '        if (transcript) return null;\n'
        '        transcript = path;\n'
        '      }\n'
        '    } catch { /* No readable session header. */ }\n'
        '  }\n'
        '  return transcript;\n'
        '}\n'
    )
    patch(vendor / "transport.js", [
        ('Symbol.for("herdr-chat.links")', 'Symbol.for("herdr-zen-mode.links")'),
        ('Symbol.for("herdr-chat.builds")', 'Symbol.for("herdr-zen-mode.builds")'),
    ])
    patch(vendor / "connection.js", [
        ('    if (!entry?.port || !entry?.pid) {',
         '    if (!entry?.port || !entry?.pid || entry.chat !== this.o.chat || '
         'entry.terminal !== this.o.expectedTerminal || !registeredHost(entry) || '
         '![entry.wsPort || entry.port].every(port => Number.isInteger(port) && port > 0 && port <= 65535)) {'),
        ('    cx.timer.every(1000, () => {', '    this.deadlineTimer = cx.timer.every(1000, () => {'),
        ('    this.closed = true;\n    this.resync();',
         '    this.closed = true;\n    this.deadlineTimer?.cancel();\n    this.resync();'),
    ])
    patch(vendor / "dialogs.js", [
        ('import { v_flex, h_flex, InputState,', 'import { Button, v_flex, h_flex, InputState,'),
        ('  sync(dialog) {', '  sync(dialog, cx) {'),
        ('new QuestionsForm(dialog.questions ?? [], { onChange: this.onChange, focusComposer: this.focusComposer })',
         'new QuestionsForm(dialog.questions ?? [], { onChange: this.onChange, focusComposer: this.focusComposer, cx })'),
        ('    if (d.method === "questions") return this.frame(d, pending, t, answer, "help", "cancel").children(this.form.view(t, answer));',
         '    if (d.method === "questions") {\n'
         '      const title = d.title && !/^(?:Claude Code|Codex) has (?:a question|some questions)$/.test(d.title)\n'
         '        && !d.questions?.some(q => q.header === d.title || q.question === d.title) ? d.title : "";\n'
         '      const notes = [pending > 1 ? `${pending - 1} more waiting` : "",\n'
         '        d.timeoutAt ? `Timeout in ${Math.max(0, Math.round((d.timeoutAt - Date.now()) / 1000))}s` : ""].filter(Boolean);\n'
         '      return v_flex().w_full().gap(10)\n'
         '        .when(Boolean(title), el => el.child(div().font_semibold().child(title)))\n'
         '        .when(notes.length > 0, el => el.child(div().text_color(t.muted).child(notes.join(" · "))))\n'
         '        .children(this.form.view(t, answer));\n'
         '    }'),
        ('    const hadKeyboard = this.textDialog || this.form?.otherFocus != null;\n', ''),
        ('    if (this.textDialog) this.field.focus();\n    else if (hadKeyboard) this.focusComposer();\n', ''),
        ('h_flex().id(id).h(28).px(12)', 'Button.new(id).h_flex().tab_stop(true).h(28).px(12)'),
        ('h_flex().id(`dlg-choice-${ch.id}`).h(30)', 'Button.new(`dlg-choice-${ch.id}`).h_flex().tab_stop(true).h(30)'),
        ('h_flex().id(`dlg-opt-${i}`).min_h(30)', 'Button.new(`dlg-opt-${i}`).h_flex().tab_stop(true).min_h(30)'),
        ('const open = hasCmd && /\\n/.test(tl.detail.command) !== c.expanded.has(permId);',
         'const open = hasCmd && !c.expanded.has(permId);'),
        ('    return v_flex().gap(8).p(12).rounded(10).border_1().border_color(t.blocked).bg(t.popover)',
         '    return v_flex().gap(10)'),
        ('    return v_flex().gap(SPACE.block).p(12).rounded(14).border_1().border_color(alpha(t.blocked, 0.7)).bg(t.popover).shadow_md()',
         '    return v_flex().gap(11)'),
        ('        .child(icon(iconName, 14).text_color(t.blocked))\n', ''),
        ('        .child(div().id("dlg-cancel").cursor_pointer().text_size(11).text_color(t.dim).hover((s) => s.text_color(t.foreground))\n'
         '          .on_click((_e, cx) => (cancelLabel === "deny" ? answer("choice", this.choiceFor(d, "escape"), cx) : answer("cancel", null, cx)))\n'
         '          .child(cancelLabel === "deny" ? "Esc deny" : "Esc")));',
         '        .when(d.method !== "permission", e => e.child(Button.new("dlg-cancel").h_flex().h(28).px(6).tab_stop(true)\n'
         '          .text_size(12).text_color(t.muted).hover(s => s.text_color(t.foreground))\n'
         '          .on_click((_e, cx) => answer("cancel", null, cx)).child("Cancel"))));'),
        ('const head = tl ? h_flex().id(`dlg-head-${d.id}`).h(34).px(10).gap(8).items_center().rounded(10).border_1().border_color(t.border).bg(t.surface)',
         'const head = tl && !open ? h_flex().id(`dlg-head-${d.id}`).h(32).px(9).gap(8).items_center().rounded(6).bg(t.surface)'),
        ('max_h(200).overflow_y_scroll().px(10).py(6).rounded(8).bg(t.background)',
         'max_h(200).overflow_y_scroll().px(10).py(7).rounded(6).bg(t.surface)'),
        ('    const button = (ch, i) => {\n'
         '      const allow = ch.kind === "allow", deny = ch.kind === "deny";\n'
         '      const bg = allow ? t.solid : deny ? alpha(t.ansi1, 0.14) : t.raised;\n'
         '      const fg = allow ? t.solid_foreground : deny ? t.ansi1 : t.foreground;',
         '    const button = (ch) => {\n'
         '      const allow = ch.kind === "allow";\n'
         '      const bg = allow ? t.raised : t.background;\n'
         '      const fg = t.foreground;'),
        ('.border_1().border_color(allow ? t.solid : deny ? alpha(t.ansi1, 0.45) : t.input).bg(bg).text_color(fg)',
         '.border_1().border_color(allow ? t.input : t.border).bg(bg).text_color(fg).focus(s => s.border_color(t.accent))'),
        ('        .child(div().text_size(10.5).opacity(0.65).child(String(i + 1))).child(ch.label);',
         '        .child(ch.label);'),
        ('      .children(wrap ? [wrap] : [])\n'
         '      .child(div().text_size(11).text_color(t.dim).child(`1–${choices.length} choose · Enter ${choices.find((x) => x.kind === "allow")?.label ?? "the first"}${hasDeny ? " · Esc deny" : ""} (with the composer empty)`));',
         '      .children(wrap ? [wrap] : []);'),
    ])
    patch(vendor / "questions.js", [
        ('import { v_flex, h_flex,', 'import { Button, v_flex, h_flex,'),
        ('constructor(questions, { onChange, focusComposer }) {', 'constructor(questions, { onChange, focusComposer, cx }) {\n'
         '    this.optionFocus = questions.map(q => (q.options ?? []).map(() => cx.focus_handle()));'),
        ('    for (const f of this.others.values()) f.release();', '    for (const f of this.others.values()) f.release();\n'
         '    for (const row of this.optionFocus) for (const focus of row) focus.release();'),
        ('  digit(n) {', '  moveOption(q, qi, i, step, cx) {\n'
         '    const choices = this.optionFocus[qi];\n'
         '    const next = (i + step + choices.length) % choices.length;\n'
         '    if (!q.multiSelect) this.pick(qi, next);\n'
         '    choices[next].focus();\n'
         '    cx.notify();\n'
         '  }\n\n'
         '  digit(n) {'),
        ('h_flex().id(`dlg-q-${q.id}-${i}`).min_h(32)',
         'Button.new(`dlg-q-${q.id}-${i}`).h_flex().w_full().tab_stop(true).min_h(30)'),
        ('            .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.pick(qi, i); cx.notify(); })',
         '            .track_focus(this.optionFocus[qi][i]).key_context("HerdrZenQuestionChoice")\n'
         '            .on_action("zen_question_previous", (_e, cx) => this.moveOption(q, qi, i, -1, cx))\n'
         '            .on_action("zen_question_next", (_e, cx) => this.moveOption(q, qi, i, 1, cx))\n'
         '            .accessibility_label(`${o.label}${on ? ", selected" : ""}`)\n'
         '            .hover((s) => s.bg(on ? t.selected : t.hover)).on_click((_e, cx) => { this.pick(qi, i); cx.notify(); })'),
        ('.text_color(t.foreground).child(q.question)', '.text_color(t.foreground).font_semibold().child(q.question)'),
        ('.gap(10).items_center().rounded(10)', '.gap(10).items_center().rounded(5)'),
        ('h_flex().id("dlg-submit").h(30)', 'Button.new("dlg-submit").h_flex().tab_stop(true).h(30)'),
        ('.border_1().border_color(lit(i) ? t.accent : on ? alpha(t.accent, 0.4) : t.border).bg(on ? alpha(t.accent, 0.08) : lit(i) ? t.hover : t.background).cursor_pointer()',
         '.border_1().border_color(t.border).bg(on ? t.selected : t.background).cursor_pointer()\n'
         '            .focus(s => s.border_color(t.accent))'),
        ('              .when(Boolean(o.description), (e) => e.child(div().text_size(11.5).text_color(t.dim).child(o.description))))\n'
         '            .when(qi === this.cur.q, (e) => e.child(div().flex_none().text_size(10.5).text_color(t.dim).child(i < 9 ? String(i + 1) : "")));',
         '              .when(Boolean(o.description), (e) => e.child(div().text_size(11.5).text_color(t.dim).child(o.description))));'),
        ('.bg(ready ? t.solid : t.raised).text_color(ready ? t.solid_foreground : t.dim)',
         '.border_1().border_color(t.border).bg(t.surface).text_color(ready ? t.foreground : t.dim).disabled(!ready)'
         '.focus(s => s.border_color(t.accent))'),
        ('          .child("Submit"))\n'
         '        .child(div().text_size(11).text_color(t.dim).child(this.hint())),',
         '          .child(qs.length === 1 ? "Send answer" : "Send answers"))\n'
         '        .child(Button.new("dlg-cancel").h_flex().tab_stop(true).h(30).px(10).items_center().rounded(5)\n'
         '          .text_color(t.muted).hover(s => s.bg(t.hover)).focus(s => s.border_1().border_color(t.accent))\n'
         '          .on_click((_e, cx) => answer("cancel", null, cx)).child("Cancel")),'),
    ])
    # Give the grid's question and approval controls the same configured
    # type size as the rest of Zen Mode.
    for name in ("dialogs.js", "questions.js"):
        path = vendor / name
        code = re.sub(r"\.text_size\([\d.]+\)", ".text_size(t.size)", path.read_text())
        code = re.sub(r"\.(h|min_h)\((28|30|32|34)\)",
                      lambda m: f".{m[1]}({int(m[2]) + 8})", code)
        path.write_text(code)
    patch(vendor / "cards.js", [
        ('return h_flex().gap(8).font_family(c.mono).text_size(12.5).line_height("19px")',
         'return h_flex().gap(8).font_family(c.mono).text_size(c.size).line_height(`${c.leading}px`)'),
        ('.child(div().flex_none().text_size(12.5).text_color(t.muted).child(VERB[d.type]))',
         '.child(div().flex_none().text_size(c.size).text_color(t.muted).child(VERB[d.type]))'),
        ('`path-${it.id}`).min_w(0).truncate().font_family(c.mono).text_size(12.5)',
         '`path-${it.id}`).min_w(0).truncate().font_family(c.mono).text_size(c.size)'),
        ('return div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(12.5)',
         'return div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(c.size)'),
    ])
    patch(vendor / "rich.js", [
        ('.font_family(c.mono).text_size(12).line_height(`${LINE_H}px`)\n    .children(rows)',
         '.font_family(c.mono).text_size(c.size).line_height(`${c.leading}px`)\n    .children(rows)'),
        ('return h_flex().flex_none().h(LINE_H + 3).items_center().px(8)',
         'return h_flex().flex_none().h(c.leading + 3).items_center().px(8)'),
    ])


def build_sleep_host(destination, config):
    # Keep upstream and its live hosts untouched. Only new Linux Zen chats opt in.
    source = Path(config["host"]).parent.parent / "host/main.js"
    if not sys.platform.startswith("linux") or not source.is_file():
        return
    host = destination / "herdr-chat-host"
    host.mkdir()
    (host / "package.json").write_text('{"type":"module"}')
    shutil.copyfile(source, host / "main.js")
    shutil.copyfile(SKIN / "host-sleep.mjs", host / "host-sleep.mjs")
    shutil.copyfile(SKIN / "subagent-cleanup.mjs", host / "subagent-cleanup.mjs")
    patch(host / "main.js", [
        ('me.labels?.["herdr-chat.role"] !== "host"',
         '!["host", "zen-host"].includes(me.labels?.["herdr-chat.role"])'),
        ('return serve(plan.serve, { hint: plan.hint, warning });',
         'return serve(plan.serve, { hint: plan.hint, warning, zenChild: plan.provider === "pi" });'),
        ('  term.start();\n  watch2?.start();',
         '  term.start();\n  if (extra.zenChild) watchChild(chat, server, terminalId, chatId, exit);\n  watch2?.start();'),
        ('  async op(name, a) {',
         '  op(name, a) { return zenOperation(this, name, a); }\n  async awakeOp(name, a) {'),
        ('      phase: "starting",', '      phase: "starting", zenPower: true, zenSleeping: false,'),
        ('let version = "0.0.0";', f'let version = {json.dumps(config["version"])};'),
    ])
    with (host / "main.js").open("a") as out:
        out.write('\nimport { zenOperation } from "./host-sleep.mjs";\n')
        out.write('import { watchChild } from "./subagent-cleanup.mjs";\n')
    patch(destination / "connection.js", [
        # Stock Chat sweeps role=host against only its own mod's panes.
        ('"herdr-chat.role=host"', '"herdr-chat.role=zen-host"'),
        ('...hostArgv(cfg, host, Object.entries(env).map(([k, v]) => `${k}=${v}`))',
         '"/usr/bin/env", ...Object.entries(env).map(([k, v]) => `${k}=${v}`), cfg.node || "node", '
         '`${appHome()}/mods/${MOD}/herdr-chat-host/main.js`'),
    ])
    shutil.copyfile(SKIN.parent / "mods/herdr-zen/hibernate.js", destination / "hibernate.js")
    patch(destination / "main.js", [
        ('import { agents, appHome,', 'import { agents, appHome, exec,'),
        ('    if (hl && !hl.restarted && !hl.killed', '    if (hl && hl.from !== "hibernate" && !hl.restarted && !hl.killed'),
        ('    const kill = () => run("terminal.kill", { terminal: term.address });',
         '''    if (from === "hibernate") {
      this.req("shutdown", {}, cx, { timeout: 5000 }).catch(() => {
        if (this.conn.status === "connected" && this.conn.hostTerminal()?.address === term.address) {
          this.healing = this.zenUpgrade = null;
          notify({title:"Chat did not restart. Try again when idle."});
        }
      });
      return;
    }
    const kill = () => run("terminal.kill", { terminal: term.address });'''),
        ('import { Composer }', 'import { powerTick } from "./hibernate.js";\nimport { Composer }'),
        ('    if (shown) this.markSeen(me, cx);',
         '    if (shown) this.markSeen(me, cx);\n'
         '''    powerTick(this, cx, shown, { shared, setShared, agents, terminals, notify,
      async verify(chat, addr, pid, file, provider) {
        const entry = await readRegistry(chat);
        if (entry?.chat !== chat || entry.pid !== pid || entry.terminal !== addr ||
            entry.sessionFile !== file || entry.provider !== provider) return false;
        const cfg = await readConfig();
        const check = 'import {legacyReady} from "./host-sleep.mjs";process.exit(legacyReady(Number(process.argv[1]),process.argv[2],process.argv[3])?0:1)';
        const result = await exec(cfg.node || "node", ["--input-type=module", "-e", check, String(pid), provider, file],
          {cwd:appHome()+"/mods/herdr-zen-chat/herdr-chat-host",timeout:3000});
        return result.code === 0;
      }
    });'''),
        ('      case "restart":', '      case "zen-wake": return this.fire("zen_wake", {}, cx);\n      case "restart":'),
        ('    const restart = (label) =>',
         '    if (s.zenSleeping) return row(t.muted, icon("info", 13), "Session hibernating", '
         '[["zen-wake", "Wake", "zen-wake"]]);\n    const restart = (label) =>'),
    ])


def build(source, destination, license_path):
    config = json.loads((source / "config.json").read_text())
    if not str(config.get("version", "")).startswith("0.7.") or not config.get("host"):
        raise ValueError("Zen Chat needs a configured installation of Herdr Chat 0.7")
    destination.mkdir()
    for path in source.iterdir():
        if path.is_file() and (path.suffix == ".js" or path.name in {
            "config.json", "keys.default.json", "keys.default.linux.json",
        }):
            shutil.copyfile(path, destination / path.name)
    shutil.copytree(source / "icons", destination / "icons")
    shutil.copyfile(license_path, destination / "LICENSE")
    for name in ("zen-picker.js", "zen-chrome.js", "switch-target.js", "notice-key.js", "chat-cache.js", "drafts.js", "history-preview.py", "preview.js"):
        shutil.copyfile(SKIN / name, destination / name)
    shutil.copyfile(SKIN.parent / "mods" / MODE / "reply-metadata.js", destination / "reply-metadata.js")

    # Each renderer sees only its own mod's panes, but Core terminals and
    # attachments are shared. Let the host's own pane watcher govern its lifetime.
    main = destination / "main.js"
    source_text = main.read_text()
    start = source_text.index("  // A host terminal that shouldn't run")
    end = source_text.index("  syncCode(cx) {", start)
    main.write_text(source_text[:start] + source_text[end:])
    patch(main, [
        ("    if (Date.now() - (this.sweptAt ?? 0) > 30000) this.sweepOrphans(cx);", ""),
        ("readConfig, readRegistry, registeredHost, runsHost", "readConfig"),
    ])
    patch(destination / "chrome.js", [
        ("function ring(pct, t) {", "export function ring(pct, t) {"),
    ])
    patch(destination / "util.js", [
        ('export const MOD = "chat";', f'export const MOD = "{MOD}";'),
    ])
    patch(destination / "main.js", [
        ('import { Composer } from "./composer.js";',
         'import { Composer } from "./composer.js";\nimport { ZenPicker } from "./zen-picker.js";'
         '\nimport { zenEmpty, zenFooter } from "./zen-chrome.js";'
         '\nimport { rememberChat, takeChat } from "./chat-cache.js";'
         '\nimport { restoreDraft, saveDraft } from "./drafts.js";'
         '\nimport { loadPreview, previewPanel } from "./preview.js";'),
        ("branchChip, emptyState, footerControls, planStrip", "branchChip, planStrip"),
        ("const COL_MAX = 800;", "const COL_MAX = 720;"),
        ("    const p = props() ?? {};\n    if (p.viewer) {",
         "    const p = props() ?? {};\n    if (p.zenParked) { this.zenParked = true; return; }\n    if (!p.chat && !p.viewer && !p.termbar && !p.peek && !p.subagent) {"
         "\n      this.zenPicker = new ZenPicker(cx);\n      return;\n    }\n    if (p.viewer) {"),
        ("if (this.viewer || this.termbar) return;", "if (this.zenParked || this.zenPicker || this.viewer || this.termbar) return;"),
        ('    this.store = new Store();',
         '    this.store = new Store();\n'
         '    const recent = !p.peek && !p.subagent && takeChat(this.chat);\n'
         '    if (recent) {\n'
         '      this.store.items = recent.items;\n'
         '      this.store.state = { ...this.store.state, ...recent.state };\n'
         '      this.store.reindex();\n'
         '    }'),
        ('    owners.delete(this.uid);',
         '    if (!this.peekMode && !this.sub) rememberChat(this.chat, this.store);\n'
         '    owners.delete(this.uid);'),
        ("  render(cx) {\n    if (this.viewer)",
         "  render(cx) {\n    if (this.zenParked) return div();\n    if (this.zenPicker) return this.zenPicker.render(theme());\n    if (this.viewer)"),
        ("    this.conn.start(cx);",
         '    if (!this.sub) try {\n'
         '      restoreDraft(localStorage, this.chat, (text, images) => this.toComposer(text, images));\n'
         '    } catch { this.flash("Could not restore the saved draft.", cx); }\n'
         "    this.conn.start(cx);\n"
         "    if (!recent && !this.sub) loadPreview(this, p, cx);"),
        ('    if (empty) {\n      // Startup notices',
         '    if (this.zenPreview && !this.store.items.length && (!this.store.loaded || s.historyPending) && !s.dialog && s.phase === "starting") {\n'
         '      return this.hud(root.child(previewPanel(this, t)).child(this.column(bottom)));\n'
         '    }\n'
         '    if (empty) {\n      // Startup notices'),
        ('    this.store.snapshot(rec);',
         '    this.store.snapshot(rec);\n'
         '      if (!this.store.state.historyPending || this.store.items.length) this.zenPreview = null;'),
        ("const footer = footerControls(this, t, { width: this.colW() - 50 });",
         "const footer = zenFooter(this, t, { width: this.colW() - 50 });"),
        ("this.column(v_flex().gap(18).child(emptyState(this, t)).child(bottom)",
         "this.column(v_flex().gap(12).child(zenEmpty(this, t)).child(bottom)"),
        ('[sendKey && `${sendKey} sends`, "Shift+Enter new line", "/ commands", "@ files", this.peekMode && "Esc closes"]',
         '[sendKey && `${sendKey} sends`, "Shift+Enter new line"]'),
        ('  command(c, cx) {\n    this.log(`command ${c}`);',
         '  switchToTerminal(cx) {\n'
         '    if (this.store.working()) return this.flash("Wait for the current run to finish.", cx);\n'
         '    const terminal = this.handoff?.terminal ?? this.store.state.handoff?.terminal;\n'
         '    if (terminal) return this.showHandoff(cx);\n'
         '    if (!this.myPane()) return this.flash("Open this chat in a tab before switching to terminal.", cx);\n'
         '    return this.shortcut("tui", cx);\n'
         '  }\n\n'
         '  command(c, cx) {\n'
         '    if (c.startsWith("zen-terminal:")) {\n'
         '      if (this.myPane()?.pane === c.slice(13)) this.switchToTerminal(cx);\n'
         '      return;\n'
         '    }\n'
         '    this.log(`command ${c}`);'),
        ('"--label", `herdr-chat.tui=${this.chat}`, "--", ...argv]);',
         '"--label", `herdr-chat.tui=${this.chat}`,\n'
         '          ...(mode === "session" ? ["--label", `herdr-chat.zen-tui=${this.chat}`] : []),\n'
         '          ...(mode === "session" && this.myPane() ? ["--label", `herdr-chat.zen-owner=${this.myPane().pane}`] : []), "--", ...argv]);'),
        ('        this.openTermDialog();\n        // The host owns the hand-off:',
         '        if (mode === "session") this.showHandoff(cx);\n'
         '        else this.openTermDialog();\n        // The host owns the hand-off:'),
        ('    if (pane) run("pane.focus", { pane: pane.pane });\n    else this.openTermDialog();',
         '    if (this.handoff?.mode === "utility") return this.openTermDialog();\n'
         '    const slot = this.myPane()?.pane;\n'
         '    if (!slot) return this.flash("Open this chat in a tab before switching to terminal.", cx);\n'
         '    const text = this.composer.value;\n'
         '    const images = this.composer.chips.map(({ path, size }) => ({ path, size }));\n'
         '    try { saveDraft(localStorage, this.chat, text, images); }\n'
         '    catch { return this.flash("Could not save your draft. Copy it before switching.", cx); }\n'
         f'    run(`{SWITCH}.show:${{slot}}:${{term}}`);'),
        ('    const pane = panes().find((p) => p.terminal === term);\n    if (this.handoff?.mode === "utility")',
         '    if (this.handoff?.mode === "utility")'),
        ('    if (me) run("pane.focus", { pane: me.pane });\n    this.refocus(cx);\n    this.debug.mark();\n  }',
         '    if (me?.pane === focused()?.pane) this.refocus(cx);\n    this.debug.mark();\n  }'),
        ('  send(cx, mode = "auto") {\n    const editing',
         '  send(cx, mode = "auto") {\n'
         '    if (!this.store.loaded && this.store.items.length) return this.flash("Chat is reconnecting.", cx);\n'
         '    if (this.store.state.phase === "handoff") return this.flash("Chat is waiting for the terminal session.", cx);\n'
         '    const editing'),
        ('  renderChat(cx) {',
         '  timelineRows() {\n'
         '    if (this.rowVersion !== this.store.version) {\n'
         '      this.cachedRows = space(buildRows(this.store.items, this.store.state));\n'
         '      this.rowVersion = this.store.version;\n'
         '    }\n'
         '    return this.cachedRows;\n'
         '  }\n\n'
         '  renderChat(cx) {'),
        ('const r = buildRows(this.store.items, this.store.state).find((x) => x.id === id);',
         'const r = this.timelineRows().find((x) => x.id === id);'),
        ('const rows = buildRows(this.store.items, s);', 'const rows = this.timelineRows();'),
        ('const rows = (this.rows = space(buildRows(this.store.items, s)));',
         'const rows = (this.rows = this.timelineRows());'),
        ('  syncCode(cx) {',
         '  scheduleCode(cx) {\n'
         '    if (this.codeScheduled) return;\n'
         '    this.codeScheduled = true;\n'
         '    cx.timer.after(40, cx => {\n'
         '      this.codeScheduled = false;\n'
         '      this.syncCode(cx);\n'
         '      cx.notify();\n'
         '    });\n'
         '  }\n\n'
         '  syncCode(cx) {'),
        ('      this.afterState(cx);\n      this.syncCode(cx);',
         '      this.afterState(cx);\n      this.scheduleCode(cx);'),
        ('if (rec.upsert?.some((it) => it.kind === "assistant" && it.blocks)) this.syncCode(cx);',
         'if (rec.upsert?.some((it) => it.kind === "assistant" && it.blocks)) this.scheduleCode(cx);'),
        ('  returnToChat(cx) {\n    const term = this.store.state.handoff?.terminal ?? this.handoff?.terminal ?? null;',
         '  returnToChat(cx) {\n    const term = this.store.state.handoff?.terminal ?? this.handoff?.terminal ?? null;\n'
         '    if (term && this.handoff?.mode !== "utility") return run(`herdr-zen-chat-switch.return:${term}`);'),
        ('    if (s.phase === "handoff") {\n      if (this.confirmClose)',
         '    if (s.phase === "handoff" && !this.confirmClose) {\n'
         '      const address = this.handoff?.terminal ?? s.handoff?.terminal;\n'
         '      const terminal = terminals().find(item => item.address === address && item.state === "live");\n'
         '      if (terminal) {\n'
         '        const status = typeof terminal.status === "string" ? terminal.status : terminal.status?.state;\n'
         '        const hint = status === "blocked" ? "The terminal needs input." : "Chat resumes when the terminal session returns.";\n'
         '        return row(t.muted, icon("terminal", 13), hint, [["handoff-show", "Terminal", "handoff:show"]]);\n'
         '      }\n'
         '      const opening = !address && Boolean(this.handoff);\n'
         '      return row(t.muted, spinner(12), opening ? "Opening terminal…" : `Resuming ${this.providerName()}…`);\n'
         '    }\n'
         '    if (s.phase === "handoff") {\n      if (this.confirmClose)'),
    ])
    patch(destination / "connection.js", [
        ('const env = { ...agent.env, ...(this.o.hostEnv ?? {}) };',
         'const env = { HERDR_CHAT_HANDOFF_POLL_MS: "500", ...agent.env, ...(this.o.hostEnv ?? {}) };'),
    ])
    patch(destination / "termbar.js", [
        ('import { closeOverlay, nextCommand, props, run, theme } from "herdr";',
         'import { closeOverlay, nextCommand, notify, props, run, terminals, theme } from "herdr";\n'
         'import { canReturn } from "./switch-target.js";'),
        ('    this.confirm = false;\n', ''),
        ('if (what === "done" || what === "quit") this.end();', 'if (what === "done") this.end();'),
        ('else if (what === "back") this.confirm = true;',
         'else if (what === "back") {\n'
         '      const terminal = terminals().find(t => t.address === p.terminal);\n'
         '      if (canReturn(terminal)) this.end();\n'
         '      else notify({ title: "Back to Zen Chat", body: "Wait for the terminal session to be idle.", level: "info" });\n'
         '    }'),
        ('    else if (what === "cancel") this.confirm = false;\n', ''),
        ('    const hint = this.confirm\n'
         '      ? `Quit ${p.agent}\'s terminal UI? What it\'s doing there stops.`\n'
         '      : session ? `${p.agent} has this session while it\'s open here. Quit it, or come back to the chat.` : `Esc and keys go to ${p.agent}. Done closes it.`;\n'
         '    const buttons = this.confirm\n'
         '      ? [btn("tb-quit", "Quit it", () => this.act("quit"), true), btn("tb-cancel", "Cancel", () => this.act("cancel"))]\n'
         '      : session',
         '    const hint = session ? "Ctrl+Alt+Enter returns to chat when the session is idle." : `Esc and keys go to ${p.agent}. Done closes it.`;\n'
         '    const buttons = session'),
        ('this.confirm ? t.blocked ?? t.muted : t.dim', 't.dim'),
        ('"Back to chat", () => this.act("back")', '"Back to Chat", () => this.act("back")'),
    ])
    patch(destination / "store.js", [
        ('import { typedText }', 'import { visibleReply } from "./reply-metadata.js";\nimport { typedText }'),
        ('this.items = rec.items ?? [];', 'this.items = (rec.items ?? []).map(visibleReply);'),
        ('for (const it of rec.upsert ?? []) {', 'for (const raw of rec.upsert ?? []) {\n      const it = visibleReply(raw);'),
        ('...items.filter((it) => !known.has(it.id)),', '...items.filter((it) => !known.has(it.id)).map(visibleReply),'),
    ])
    patch(destination / "rows.js", [
        # A failed or still-running step must not unfold the entire history.
        ('return r.items.some((x) => x.status === "error" || x.status === "declined");',
         'return false;'),
        ('return open ? r.items : r.items.filter((x) => liveSteps(x, children).length);',
         'return open ? r.items : [];'),
        ('return { text, failed, declined, running, ms:',
         'if (failed || declined) text = (failed ? "Error · " : "Declined · ") + text;\n'
         '  return { text, failed, declined, running, ms:'),
        ('    if (it.parent) continue; // nested under its agent card\n', ''),
        ('    if (it.kind === "user") {', '    if (it.parent) continue; // never split the parent run\n    if (it.kind === "user") {'),
        ("export function visible(it) {",
         'import { noticeKey } from "./notice-key.js";\n'
         '\nexport function visible(it) {'),
        ('    // An extension\'s notify that repeats an earlier one word for word (a startup\n'
         '    // warning again after a resume): the first one says it.\n'
         '    if (it.kind === "notice" && it.source === "notify") {\n'
         '      const key = `${it.level}:${it.text ?? (it.spans ?? []).map((x) => x.text).join("")}`;',
         '    // Resume replays compaction notices from history and keeps previous notices.\n'
         '    const key = noticeKey(it);\n'
         '    if (key !== null) {'),
    ])
    patch(destination / "composer.js", [
        ('.w(30).h(30).rounded(10).items_center()', '.w(30).h(30).rounded(7).items_center()'),
        ('.rounded(14).border_1().border_color(this.focused ? alpha(t.accent, 0.55) : t.input).bg(t.surface)'
         '\n      .when(this.focused, (e) => e.shadow_sm())',
         '.rounded(9).border_1().border_color(this.focused ? t.input : t.border).bg(t.surface)'),
        ('.child(h_flex().h(42).pl(8).pr(6)', '.child(h_flex().h(36).pl(8).pr(6)'),
    ])
    patch(destination / "cards.js", [
        ('import { v_flex, h_flex, TextView } from "gpui-base";',
         'import { Button, v_flex, h_flex, TextView } from "gpui-base";'),
        ('.flex_none().max_w_full().truncate().child(s.text)', '.flex_1().min_w(0).truncate().child(s.text)'),
        ('const head = h_flex().id(`grp-${r.id}`).h(30).px(6).gap(7).items_center().rounded(8).cursor_pointer()',
         'const head = Button.new(`grp-${r.id}`).h_flex().w_full().h(28).px(6).gap(7)\n'
         '    .justify_start().items_center().rounded(6).tab_stop(true)\n'
         '    .accessibility_label(`${s.text}, ${open ? "expanded" : "collapsed"}`).focus(x => x.bg(t.selected))'),
        ('const head = h_flex().id(`tool-${it.id}`).h(34).px(10).gap(8).items_center().cursor_pointer()',
         'const head = Button.new(`tool-${it.id}`).h_flex().w_full().h(28).px(6).gap(7)\n'
         '    .justify_start().items_center().rounded(6).tab_stop(true)\n'
         '    .accessibility_label(`${it.name ?? "Tool"}, ${open ? "expanded" : "collapsed"}`).focus(x => x.bg(t.selected))'),
        ('return v_flex().rounded(10).overflow_hidden().border_1()\n    .border_color(it.status',
         'return v_flex().rounded(6).overflow_hidden()\n'
         '    .when(open || it.status === "error" || it.status === "declined", e => e.border_1())\n'
         '    .border_color(it.status'),
        (".gap(6).px(b.x).py(b.y).rounded(b.r).bg(t.raised)",
         ".gap(6).px(b.x).py(b.y).rounded(8).bg(t.surface)"),
    ])
    manifest = {
        "place": "none", "title": "Zen Chat", "focusable": True,
        "overlay": {"kind": "popup", "at": "top", "offset": 46, "width": 355},
        "palette": [{"title": "Zen: New chat", "command": "mod.open", "args": {"name": MOD},
                     "words": "chat codex claude pi antigravity agent"}],
    }
    write_manifest(destination, manifest)
    build_switch(source.parent / "new-chat", destination.with_name(SWITCH), license_path)
    build_menu(source.parent / "chat-menu", destination.with_name(MENU), license_path)
    build_mode(destination, destination.with_name(MODE), license_path, source.parent / "new-chat")
    build_sleep_host(destination, config)
    # Zen Mode has a separate approval UI; patch the chat renderer only.
    patch(destination / "dialogs.js", [
        ('"enter" = the primary\n  // allow', '"enter" = the highlighted choice'),
        ('list.find((x) => x.kind === "allow") ?? list[this.sel]', 'list[this.sel]'),
        ('border_color(allow ? t.solid : deny ?', 'border_color(i === this.sel ? t.accent : allow ? t.solid : deny ?'),
        ('const bg = allow ? t.solid : deny ?', 'const bg = i === this.sel ? t.solid : deny ?'),
        ('const fg = allow ? t.solid_foreground : deny ?', 'const fg = i === this.sel ? t.solid_foreground : deny ?'),
        ('choose · Enter ${choices.find((x) => x.kind === "allow")?.label ?? "the first"}',
         'choose · ↑↓ move · Enter ${choices[this.sel]?.label ?? "select"}'),
        ('const args = tl && !tl.detail && tl.args', 'const args = tl && tl.args'),
        ('.text_color(t.dim).max_h(120).overflow_hidden().child(tl.args)',
         '.text_color(t.muted).id(`dlg-args-${d.id}`).max_h(120).overflow_y_scroll().child(tl.args)'),
    ])


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source", type=Path)
    cli.add_argument("destination", type=Path)
    cli.add_argument("--license", type=Path, default=Path.home() / ".local/share/herdr-chat/current/LICENSE")
    args = cli.parse_args()
    build(args.source, args.destination, args.license)
