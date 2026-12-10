# Herdr Zen

Herdr Zen is a suite for Herdr Desktop. It includes the Sidebar, Focus, and Zen Mode layouts, plus the Launcher, Tabs, Quiet, Review, Presets, and Chat. The same project structure and live sessions are available across the layouts.

## Focus layout

Choose **Herdr Zen: Focus layout** in the command palette for a full-width terminal. Choose **Herdr Zen: Sidebar layout** to switch back. Both layouts use the same project folders, ordering, and colors.

Open the Launcher with **Ctrl+Space** or the launcher button in the tab bar. A steady warning triangle means a session needs input, a blinking dot means work finished, and a spinner means sessions are running. Hover for session counts.

The Launcher remembers the highlighted row, scroll position, and expanded projects. When a session has newly become blocked, it highlights that session on reopen. Typing searches all projects, folders, and live sessions. Use a slash-separated path like `Gereq / review` to narrow the results. Results with the same name show their project or folder path.

| Action | Keyboard | Mouse |
| --- | --- | --- |
| Browse and open | **↑ / ↓** and **Enter** | Click a row |
| Create a project with a terminal | **Ctrl+N** | Click **New project** |
| Expand or collapse a branch | **← / →** with an empty search | Click the chevron |
| Open row actions | **Ctrl+Enter** | Right-click or click **⋯** on a row |
| Delete a project from Herdr | Choose **Delete project…** in the project’s actions and confirm | Right-click the project and choose **Delete project…** |
| Open workspace actions | **Alt+A** | Click **⋯** next to search |
| Reorder or move a project | Use **Move up**, **Move down**, or **Edit project or move to folder** in its actions | Drag the project onto a folder, beside another project, or onto **Projects** to move it to the root |
| Use editor controls | **Tab / Shift+Tab** and **Enter** | Click a control |
| Close the Launcher | **Esc** | Click **×** or outside |

**Ctrl+Alt+O** jumps to the previous live session. If you have the separate Agent Sessions mod installed and bound to **Ctrl+B**, that shortcut opens its history.

### Zen Tabs

The Focus tab strip uses fixed-width tabs, monochrome icons, and steady status dots. The active tab stays visible as space runs out. Open **More tabs** with **Ctrl+Shift+M** to reach overflow and settled tabs. Use the arrow keys to browse, **Enter** to open, or **Ctrl+Enter** for actions.

Right-click a tab to rename, settle, restore, or close it. Settled tabs keep running and come back into view when they need input.

### Quiet, Review, and Presets

- **Zen Quiet** hides all Herdr notification popups in Zen Mode. In Zen Focus, it collects finish notifications and leaves requests for input, warnings, and errors visible. Open **Zen: Finished sessions** with **Ctrl+Alt+I** in Zen Focus. Toggle **Zen Quiet** under **Settings → Look** for the current Zen layout. Sound settings live under **Settings → Alerts**.
- **Zen Review** opens the Changes panel beside the current terminal with **Ctrl+Alt+R**. Press it again to restore the previous panel.
- **Zen Presets** opens with **Ctrl+Alt+U**. Name an arrangement and select up to three live terminals from the current project. Selection order determines pane position. Open the saved arrangement side by side or stacked, then close it with **Ctrl+Alt+U** or the window's **Close** button. If a terminal has exited, edit the preset to choose a replacement.

### Zen Chat

Open **Zen: New chat** from the palette, choose **New chat…** in Launcher workspace actions, or press **Ctrl+Alt+C** in Zen Focus. The picker lists your configured agents. The chat keeps the model and send controls at hand. Open **Chat options** for thinking, permissions, and session history.

Press **Ctrl+Alt+Enter** to switch modes in the same pane and session. Use **Terminal** in the chat composer or **Back to Chat** in the tab bar. If the terminal is still working, chat opens and resumes when the run finishes. Open **Terminal** again to keep working there. Right-click an idle standalone Pi, Claude Code, or Codex terminal and choose **Continue in Zen Chat**.

Each reply groups its tool calls and reasoning under **N tools called**. Expand the row to inspect outputs. Zen Chat keeps recent messages in memory so they can be shown while a switched session reconnects.

Zen Chat uses the installed Herdr Chat 0.7 host and shares its session history. Rebuild the suite after a compatible upstream update to refresh the generated Zen Chat modules.

### Zen Mode

Open **Zen: Mode** from the palette or use **Ctrl+Alt+M** in a Zen layout. The row below the selected session shows each session title next to its status indicator. Hover over a shortened title to see it in full. When the strip fills, use the arrows at its sides to browse the remaining tiles. Open a parent’s **Subagents** section to view its nested sessions. Scroll over Zen Mode to switch sessions in order. A trackpad swipe moves one tile. **Alt+scroll** scrolls the reading area. **Ctrl+Alt+J** visits sessions waiting for input, then unread finishes, without reordering the row. **Shift+1** through **Shift+9** select the first nine tiles, and **Shift+0** selects the tenth. Number shortcuts pause while you type in the reply field. Click or use Tab and Enter to switch sessions. Drag tiles to reorder them within their pinned or unpinned group. Right-click a tile or press **Shift+F10** to pin, move, or hide it from Zen Mode. Open **Add session** with **+** or **Ctrl+Shift+A** to restore a hidden tile, start a new chat, or open the terminal session picker. Zen Chat questions and approvals appear inline. Use the arrow keys to move between question choices and **Send answer** to submit. Blocked terminal sessions show their latest output and offer arrow, Enter, and Esc keys. Use **Open terminal** for the full interactive prompt. **Exit Zen Mode** or **Ctrl+Alt+M** returns to Focus.

The panel shows a compact summary that grows to fit moderately sized replies above the reply box, with the session row docked at the bottom of the window. Use **Show full message** to read a longer reply. The header shows the initial prompt and latest steer. Use **Show earlier steers** to see the rest. Press **/** to focus the reply field and **Esc** to return to session navigation. Press **Enter** to send, or to steer a working session that supports it. Use **Queue** for a supported follow-up and **Shift+Enter** for a new line. On Linux, pasted images appear as inline image markers. Delete a marker to remove its attachment from the draft. Unsent drafts and their inline images return when you reopen Zen Mode during the same Herdr run. Terminal agents get paths to the saved images with the reply.

## Sidebar layout

A sidebar for Herdr Desktop. **Needs attention** shows blocked and finished agents and clears finished work when you view it. **Projects** expands only the current project's agent list, with a filled highlight on the focused session. A running session pulses on its own row or on the project row if it is tucked away.

Right-click a folder, project, session, or empty sidebar space for its actions. The folder menu can create subfolders and delete a folder, moving its contents up one level. In the expanded sidebar, drag a project above or below another project, onto a folder, or onto the **Projects** heading to remove it from its folder. A paused drag opens a collapsed folder. Click the move notification to undo, or use **Zen: Undo project move** in the palette. Zen uses the folder tree from Herdr Folders when that mod has already created one.

Use **Zen: Launcher** (`herdr-zen.quick-switcher`) to find live agent sessions and projects. Type a title, agent, or project name, then use the arrow keys and Enter. **Zen: Previous session** (`herdr-zen.previous-session`) jumps to the last live agent session you used in the current window.

Select **Zen: Jump to an agent needing attention** in the palette to focus the next blocked or finished agent. Bind `herdr-zen.next-attention` in your layout's key section to use a shortcut. Zen uses Herdr's own spaces and status data, so it needs no background programs or network access.

## Install

Install and configure **Herdr Chat 0.7** first. The suite build was verified against Herdr Chat 0.7.0. Then build from the repository root with Python 3.

```sh
python3 build.py dist/herdr-zen
```

The build produces all nine mod folders and all three layouts under `dist/herdr-zen`. The chat-related mods use your existing local host configuration and upstream license. For a non-default configuration directory or license location, see `python3 build.py --help`. Sidebar and Focus can display the optional `session-bar` and `usage-bar` mods when those mods are installed. The build drops their layout slots if they are absent.

Copy the assembled mod folders to `~/.config/herdr-app/mods/` and the layout files to `~/.config/herdr-app/layouts/`. Merge the three `layout:herdr-zen*` sections from `dist/herdr-zen/keys.json` into your existing `keys.json`. Keep any shortcuts you have already customized. Then pick **Herdr Zen: Focus layout**, **Herdr Zen: Sidebar layout**, or **Zen: Mode** from the Herdr command palette.

The `dist/` folder is a local build. Its Zen Chat configuration can contain machine-specific values.

## Verify

```sh
node --test *.test.mjs
for mod in dist/herdr-zen/mods/*; do herdr-app check "$mod" || break; done
```
