# Herdr Zen

A mod suite for Herdr Desktop with three layouts.

- **Sidebar** puts sessions that need attention above a project tree with folders and drag-and-drop ordering. With multiple devices, projects and folders are grouped by device. Click a device heading to collapse or expand its entire tree. The Sidebar remembers each device separately. Click **+** beside the device name (or **Projects** when working locally), or right-click the Sidebar to create a project or folder. Right-click a folder and choose **New project** to create a terminal project inside that folder.
- **Focus** gives the terminal the full window, with a searchable Launcher and a compact tab strip.
- **Zen Mode** lets you read, reply, steer, and handle questions or approvals from a single panel with a session strip.

The suite also includes **Quiet** for notifications, **Review** for changes, **Presets** for pane layouts, and **Zen Chat**, which switches between chat and terminal in the same pane.

## Install

Set up Herdr Chat 0.7 first. The suite was tested with 0.7.0. Then run:

```sh
python3 build.py dist/herdr-zen
```

Copy the built `mods/` and `layouts/` into `~/.config/herdr-app/`. Merge the Zen sections from the built `keys.json` into your existing key bindings. Choose **Herdr Zen: Focus layout**, **Herdr Zen: Sidebar layout**, or **Zen: Mode** from the command palette.

The build uses your local Chat configuration and Herdr’s installed `sheet-tabs` and `sheet-side` mods. It builds Zen versions of the sheet tab bar and sidebar footer without modifying the stock mods. Keep `dist/` local.

**Session memory** remembers Pi, Codex and Claude Code terminal conversations by exact session ID or Pi session file, not by the most recent conversation in a folder. Right-click the Sidebar background → **Reopen agent project…** or use **Zen: Reopen agent project** after closing a project. Pick the saved project to resume each available conversation in its own tab. New projects stay blank. This restores agent tabs, not split geometry, ordinary shell history or mod panes.

Herdr Core handles crash and reboot recovery for kept terminals. If a kept terminal instead returns as a replacement shell, Zen can resume its saved conversation in a separate tab without typing into the shell. Normal exits do not trigger recovery. Zen checks about every five seconds and before its Close project action. It skips unidentifiable, already running or unavailable sessions rather than guessing. New conversations must have been saved by the agent. This requires Python 3 and a private Unix Herdr Core state directory on the owning machine (including SSH hosts). The helper reads Core 0.1.23’s internal terminal metadata, including OSC 7577 resume records, and Claude’s PID session records. Format changes may require an update. Project and tab names, folders, terminal identifiers and session references stay on that machine in `$XDG_STATE_HOME/herdr-zen/<core-session>.json` (normally `~/.local/state/herdr-zen/default.json`); Zen does not copy transcripts. To clear that history, close Zen and delete the corresponding file.

**Zen Status Bar** ships with Sidebar and Focus. It shows the current folder, Git branch, and model when the focused Codex or Pi terminal exposes it. Open **Status details** for read-only Git counts and quota readings. If Usage Bar is installed, Zen shows fresh provider quotas as compact text on the right of the bottom bar. Click a provider to open its usage details. Usage Bar’s existing collector supplies the readings; Zen does not make provider requests or read provider credentials.

**Zen Todo** opens beside the current tab from the checklist button next to Files and Changes. Click it again to close the visible Todo pane; **Zen: Todo** in the command palette always opens or focuses it. The pane reads and writes `TODO.md` at the Git worktree root (or project folder outside Git), so agents can edit the same file. If Herdr points to the wrong working folder, **Todo actions → Choose TODO.md…** pins an existing file for that project without moving or copying tasks. **Copy file path** shows exactly which file the pane uses. **Migrate to TODO.md…** appends the pane’s current file to a selected destination and switches to it after confirmation, keeping the old file unchanged. Use `## Category` for groups and `- [ ] Task` / `- [x] Task` for tasks. In Field Notes, right-click the pane or a category to **Add task**, or right-click a task to remove it. Shift+F10 opens the same menus from the keyboard. Drag a task before or after another task to reorder it, or onto a category heading to move it. **New category** is in the Todo actions menu. New tasks and categories are edited inline; Enter saves and Escape cancels. Long tasks wrap, and indented notes keep their line breaks. **Copy Markdown** copies the full file. In another project, **Import Markdown** previews the clipboard and appends it to that project’s file without replacing existing notes. **Clear all** removes tasks and categories after confirmation, keeping unrelated notes. The pane refreshes as the file changes and refuses to overwrite a newer edit. Previous local lists are only shared if you click **Import local tasks**. On a Herdr Machines connection, Todo reads and writes to the remote checkout, and an explicitly chosen file location is stored on the owning Core. Folder trees sync through the machine that owns them (open an updated Zen layout there once to publish its existing folders). This uses local Node.js, a Core supporting machine documents and remote exec, and Python 3 on Unix SSH hosts for Todo writes. Typing `ssh` in an ordinary terminal is not a Herdr Machines connection. Closing the pane leaves the file intact. In Zen Mode, the command switches to Focus to show the split.

The Sidebar, Launcher, and tabs use Zen Mode’s compact status indicators: Morphing Infinity for working, Ripple for unread finishes, and a steady marker for requests that need input.

## Shortcuts

| Action | Shortcut |
| --- | --- |
| Launcher | Ctrl+Space in Focus and Zen Mode, Ctrl+Alt+P in Sidebar |
| Switch between Focus and Sidebar | Ctrl+Shift+B |
| Enter or exit Zen Mode | Ctrl+Alt+M |
| New chat / switch chat and terminal in Focus and Zen Mode | Ctrl+Alt+C / Ctrl+Alt+Enter |
| More tabs in Focus and Zen Mode | Ctrl+Shift+M |
| Finished sessions / Review / Presets in Focus | Ctrl+Alt+I / Ctrl+Alt+R / Ctrl+Alt+U |
| Select a session in Zen Mode | Shift+1–9, then Shift+0 for the tenth |

Run `node --test *.test.mjs` to check the suite.
