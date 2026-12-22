#!/usr/bin/env python3
"""Build the complete Zen suite into a new Herdr configuration directory."""

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parent
OPTIONAL_BARS = {"usage-bar"}
SHEET_TABS = "herdr-zen-sheet-tabs"
SHEET_FOOTER = "herdr-zen-sheet-footer"
INDICATOR_MODULES = ("indicator-assets.js", "status-indicator.js")


def build_sheet_tabs(source, destination):
    """Keep the sheet tab behavior with Zen's status marks and workspace toolbar."""
    code = (source / "main.js").read_text()
    changes = [
        ('svg(`mods/sheet-tabs/', f'svg(`mods/{SHEET_TABS}/'),
        ('mod: "sheet-tabs", kind: "popup"', f'mod: "{SHEET_TABS}", kind: "popup"'),
        ('          .when(tab.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))\n'
         '          .when(tab.status === "blocked" || tab.status === "done", el => el.child(div().size(6).rounded(3).flex_none().bg(t[tab.status])))',
         '          .accessibility_label(tabCaption(tab, lead))\n'
         '          .when(Boolean(tabStatus(tab)), el => el.child(statusIndicator(tab.status, t)))'),
        ('        .when(!squeeze && c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))\n'
         '        .when(!squeeze && (c.status === "blocked" || c.status === "done"), el => el.child(div().size(6).rounded(3).bg(t[c.status])))',
         '        .accessibility_label(tabCaption(c, lead))\n'
         '        .when(!squeeze && Boolean(tabStatus(c)), el => el.child(statusIndicator(c.status, t)))'),
        ('.tooltip(name)))', '.tooltip(tabCaption(c, lead))))\n'
         '        .when(!c.active && Boolean(tabStatus(c)), el => el.tooltip(tabCaption(c, lead)))'),
        ('    const panelWidths = (enabled.includes("files") ? 64 : 0) + (enabled.includes("changes") ? 86 : 0);\n'
         '    const iconWidths = enabled.filter(panel => panel === "files" || panel === "changes").length * 32;\n'
         '    const panelLabels = tabRoom >= 110 + panelWidths;\n'
         '    const panelIcons = panelLabels || tabRoom >= 110 + iconWidths;\n'
         '    const tabWidth = tabRoom - (panelLabels ? panelWidths : panelIcons ? iconWidths : 0);',
         '    const tools = workspaceToolSlots(enabled, tabRoom - 110, compact);\n'
         '    const tabWidth = tabRoom - tools.width;'),
        ('    const panelButton = (id, label, icon) => {\n'
         '      const on = panel && !panel.hidden && body?.active === id;\n'
         '      return h_flex().id(`panel-${id}`).h(28).px(9).gap(6).flex_none().items_center().rounded(7)\n'
         '        .accessibility_label(label).when(!panelLabels, el => el.tooltip(label))\n'
         '        .text_size(12.5).when(on, el => el.bg(t.selected)).text_color(on ? t.foreground : t.muted)\n'
         '        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)\n'
         '        .on_click((_e, cx) => this.choosePanel(space, on ? null : id, cx)).child(svg(icon).size(14)).when(panelLabels, el => el.child(label));\n'
         '    };',
         '    const display = shownPanel(panel, body);'),
        ('        .when(panelIcons && enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))\n'
         '        .when(panelIcons && enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))',
         '        .when(tools.ids.length > 0, el => el.child(workspaceTools(tools, t, display,\n'
         '          (id, _event, cx) => this.choosePanel(space, display === id ? null : id, cx))))'),
    ]
    for before, after in changes:
        if code.count(before) != 1:
            raise SystemExit(f"Unsupported sheet-tabs source: expected one match for {before.splitlines()[0]}")
        code = code.replace(before, after)
    code = ('import { statusIndicator } from "./status-indicator.js";\n'
            'import { workspaceToolSlots } from "./workspace-tool-slots.js";\n'
            'import { workspaceTools } from "./workspace-tools.js";\n' + code)
    code += ('\nconst TAB_STATUS = { working: "Working", done: "Finished", blocked: "Needs input" };\n'
             'const tabStatus = tab => TAB_STATUS[tab.status];\n'
             'const tabCaption = (tab, lead) => [label(tab, lead), tabStatus(tab)].filter(Boolean).join(" · ");\n')
    shutil.copytree(source, destination, ignore=shutil.ignore_patterns("gpui-kit.d.ts", "jsconfig.json"))
    (destination / "main.js").write_text(code)
    (destination / "mod.json").write_text(json.dumps({"place": "none", "title": "Zen sheet tabs"}) + "\n")


def build_pane(source, destination):
    """Keep the native sheet header, targeting the pane that owns this copy."""
    code = (source / "main.js").read_text()
    anchor = '        .child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane })));'
    if code.count(anchor) != 1:
        raise SystemExit("Unsupported sheet-pane header")
    code = 'import { paneSwitch } from "./pane-switch.js";\n' + code.replace(
        anchor, anchor[:-1] + '\n      .child(paneSwitch(p, t));')
    (destination / "main.js").write_text(code)
    (destination / "mod.json").write_text(json.dumps({"place": "none", "title": "Zen pane"}) + "\n")
    shutil.copyfile(ROOT / "chat-skin/switch-target.js", destination / "switch-target.js")


def build_sheet_footer(source, destination):
    """Keep the stock machine and settings controls without the top rule."""
    code = (source / "main.js").read_text()
    rule = ('    // A hairline like the one over Agents: a long list ends here instead of running into the footer.\n'
            '    return h_flex().size_full().px(8).items_center().justify_between().border_t(1).border_color(t.border)')
    if code.count(rule) != 1:
        raise SystemExit("Unsupported sheet-side source: couldn't identify the footer's top rule")
    shutil.copytree(source, destination, ignore=shutil.ignore_patterns("gpui-kit.d.ts", "jsconfig.json"))
    (destination / "main.js").write_text(code.replace(rule, '    return h_flex().size_full().px(8).items_center().justify_between()'))
    (destination / "mod.json").write_text(json.dumps({"place": "none", "title": "Zen sheet footer"}) + "\n")


def filter_bars(value, missing):
    if isinstance(value, dict):
        return {key: filter_bars(child, missing) for key, child in value.items()}
    if isinstance(value, list):
        return [filter_bars(child, missing) for child in value
                if not isinstance(child, dict) or child.get("id") not in missing]
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path, help="New directory for the assembled suite")
    parser.add_argument("--herdr-home", type=Path, default=Path.home() / ".config/herdr-app",
                        help="Herdr configuration with Herdr Chat already installed")
    parser.add_argument("--chat-license", type=Path,
                        default=Path.home() / ".local/share/herdr-chat/current/LICENSE")
    args = parser.parse_args()
    destination = args.destination.expanduser().absolute()
    if destination.exists() or destination.is_symlink():
        parser.error(f"destination already exists: {destination}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    installed = args.herdr_home.expanduser() / "mods"
    missing = {bar for bar in OPTIONAL_BARS if not (installed / bar / "mod.json").is_file()}

    with TemporaryDirectory(prefix=".herdr-zen-build-", dir=destination.parent) as temp:
        stage = Path(temp) / "suite"
        mods = stage / "mods"
        mods.mkdir(parents=True)
        for source in sorted((ROOT / "mods").iterdir()):
            if source.name != "herdr-zen-mode":
                shutil.copytree(source, mods / source.name,
                                ignore=shutil.ignore_patterns("gpui-kit.d.ts", "config.json"))

        for module in ("drag.js", "core-bridge.js"):
            shutil.copyfile(mods / "herdr-zen" / module, mods / "herdr-zen-todo" / module)
        build_sheet_tabs(installed / "sheet-tabs", mods / SHEET_TABS)
        build_pane(installed / "sheet-pane", mods / "herdr-zen-pane")
        for module in ("workspace-tools.js", "workspace-tool-slots.js"):
            shutil.copyfile(mods / "herdr-zen-tabs" / module, mods / SHEET_TABS / module)
        for name in ("herdr-zen-tabs", SHEET_TABS):
            shutil.copyfile(mods / "herdr-zen" / "todo-launch.js", mods / name / "todo-launch.js")
        build_sheet_footer(installed / "sheet-side", mods / SHEET_FOOTER)
        for name in ("herdr-zen-tabs", SHEET_TABS):
            for module in INDICATOR_MODULES:
                shutil.copyfile(ROOT / "mods" / "herdr-zen" / module, mods / name / module)

        subprocess.run([sys.executable, ROOT / "chat-skin/build.py", installed / "chat",
                        mods / "herdr-zen-chat", "--license", args.chat_license.expanduser()],
                       check=True)

        layouts = stage / "layouts"
        layouts.mkdir()
        for source in sorted((ROOT / "layouts").glob("*.json")):
            layout = json.loads(source.read_text())
            (layouts / source.name).write_text(json.dumps(filter_bars(layout, missing), indent=2) + "\n")
        shutil.copyfile(ROOT / "keys.json", stage / "keys.json")
        stage.rename(destination)

    print(destination)


if __name__ == "__main__":
    main()
