# Herdr Zen

A mod suite for Herdr Desktop with three layouts.

- **Sidebar** puts sessions that need attention above a project tree with folders and drag-and-drop ordering.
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

**Zen Status Bar** ships with Sidebar and Focus. It shows the current folder, Git branch, and model when the focused Codex or Pi terminal exposes it. Open **Status details** for read-only Git counts and quota readings. Quotas are optional: if Usage Bar is already installed, its existing collector supplies the readings; Zen does not make provider requests or read provider credentials.

**Zen Todo** opens beside the current tab from the checklist button next to Files and Changes, or **Zen: Todo** in the command palette. Each project has a local checklist with collapsible categories; deleting a category moves its tasks to Inbox. Click a task to edit or move it. Closing the pane leaves the list intact, and opening Todo again returns to the project’s existing pane. In Zen Mode, the command switches to Focus to show the split.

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
