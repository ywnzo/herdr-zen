# Herdr Zen

A mod suite for Herdr Desktop with three layouts.

- **Sidebar** lists blocked, newly finished, and working sessions (in that order) above a project tree with folders and drag-and-drop ordering. With multiple devices, projects and folders are grouped by device. Click a device heading to collapse or expand its entire tree. The Sidebar remembers each device separately. Click **+** beside the device name (or **Projects** when working locally), or right-click the Sidebar to create a project or folder. Right-click a folder and choose **New project** to create a terminal project inside that folder.
- **Focus** gives the terminal the full window, with a searchable Launcher and a compact tab strip.
- **Zen Mode** lets you read, reply, steer, and handle questions or approvals from a single panel with a session strip.

In Sidebar and Focus, use the button in each pane’s header to switch that pane without changing tabs. Its icon shows the destination: Chat or Terminal. In Chat, choose the thinking level beside the model when supported. Consecutive tool calls fold into separate blocks between messages. Expand a block to see the calls in order, then expand a call for details. An ordinary local Pi, Claude Code or Codex terminal must be idle with a saved session. Shells and SSH terminals do not offer this switch. On Linux, Codex switching requires the exact saved thread ID from the foreground process’s current Core resume record. Zen never chooses a Codex thread by folder or modification time on Linux.

Zen Chat saves unsent text and attachment paths locally when switching to Terminal and restores them on return. In permission prompts, ↑/↓ moves the highlight, Enter confirms the highlighted choice, and Esc denies or cancels. Scroll the tool arguments to inspect the full request.

The suite also includes **Quiet** for notifications, **Review** for changes, **Presets** for pane layouts, and **Zen Chat**, which switches between chat and terminal in the same pane.

For phones and tablets, see the [native Android companion](android/README.md). It connects over SSH and does not replace the desktop layouts.

## Install

Set up Herdr Chat 0.7 first. The suite was tested with 0.7.0. Then run:

```sh
python3 build.py dist/herdr-zen
```

Copy the built `mods/` and `layouts/` into `~/.config/herdr-app/`. Merge the Zen sections from the built `keys.json` into your existing key bindings. Choose **Herdr Zen: Focus layout**, **Herdr Zen: Sidebar layout**, or **Zen: Mode** from the command palette.

The build uses your local Chat configuration and Herdr’s installed `sheet-tabs` and `sheet-side` mods. It builds Zen versions of the sheet tab bar and sidebar footer without modifying the stock mods. Keep `dist/` local.

**Hibernate a project** (local Linux): right-click the project → **Hibernate project…**. Confirm to request sleep for eligible idle sessions across all tabs, including hidden idle rows. Busy sessions, subagents, shells, and chats marked **Keep awake** stay running. Each session is checked independently. Older chats restart once; unsent terminal input is lost. The project stays open. A moon alone means all agent sessions are hibernating. A partial ring around the moon shows the proportion asleep; hover for the exact count. Return to each chat or terminal to wake it.

**Terminal hibernation** (local Linux Pi and Codex): right-click an idle or finished session → **Hibernate…** → **Hibernate in Terminal**. This stops the agent, replaces its terminal in the same pane with a lightweight waiting terminal, and resumes the verified conversation on refocus, **Wake session**, or Enter. It never switches to Chat. Save input first: drafts, scrollback, shell and process state are not restored. Requires a live Core resume record and matching local JSONL file. Linked terminals, independent subagent actions, other shell jobs and unsupported sessions are excluded. If the terminal has completed Chat subagents tied to its lifetime, the confirmation warns that they will close and won’t reopen. Active or blocked children prevent parent hibernation. Terminal hibernation is manual only.

**Session hibernation** (Linux, new Zen Chat hosts): automatic hibernation is off by default. If enabled, after the selected idle period in a background tab Zen stops the agent subprocess, not the Chat host or pane. Opening the tab wakes the saved conversation. A moon marks sleeping session rows. Right-click a session for **Hibernate now** or **Keep awake**, or the Sidebar background for **Hibernate** (15, 30, 60 minutes or Never). The timer starts over after a view reload. Manual sleep can include the visible chat; use **Wake** to resume without leaving the tab.

Zen requires a registered Pi, Claude or Codex JSONL session, a quiet host, no drafts, pending requests, queues or dialogs, and no unknown child processes. Automatic sleep skips raw terminals, subagents, remote terminals and older hosts. For a local Zen Chat still running the older stock host, choose **Hibernate… → Restart and hibernate** once. Zen checks the registered session and restarts only that chat. Avoid sending messages from other clients during restart; older hosts cannot lock out concurrent sends. Some provider helpers can prevent sleep. The generated host uses the installed Herdr Chat 0.7 bundle; rebuild Zen after updating Chat. On wake, Zen checks the saved file and runs the normal session conflict checks. This restores conversation history, not in-memory agent or extension state. Wake sleeping chats on desktop before using them on Android.

**Session memory** records exact Pi, Codex and Claude Code terminal references, plus standalone local Chat panes with a registered session file. It never picks a conversation by folder. Right-click the Sidebar background → **Reopen agent project…** to reopen a closed project. **Zen: Earlier session snapshots** offers up to five previous sets of session references per project. These are not transcript backups or a way to undo messages.

Zen restores tab order, the active tab and horizontal/vertical splits for available conversations, fresh shells and Zen Todo panes. It does not replay shell commands, restore exact pane sizes or arbitrary mods, or restart parent-managed subagents. Split terminals inherit their starting directory from Herdr. A project needs at least one available agent conversation to reopen.

Hover a Sidebar device heading (or **Projects**) to check session saving. Zen checks about every two seconds, also watches terminal and Pi session changes, and verifies a fresh snapshot before its **Close project** action. A failed or incomplete save keeps the project open. Other close commands bypass this safeguard. Herdr Core handles reboot recovery first. If a kept terminal returns as a replacement shell for at least 15 seconds, Zen can resume in a new tab. It waits for locked files, skips busy sessions and backs off for a minute between launch attempts. Ordinary exits do not trigger recovery. The agent must have saved the conversation. This requires Python 3 and a private Unix Herdr Core state directory on the owning machine (including SSH hosts). The helper reads Core 0.1.23’s internal terminal metadata, including OSC 7577 resume records, and Claude’s PID session records. Format changes may require an update. Project and tab names, folders, terminal identifiers and session references stay on that machine in `$XDG_STATE_HOME/herdr-zen/<core-session>.json` (normally `~/.local/state/herdr-zen/default.json`); Zen does not copy transcripts. To clear that history, close Zen and delete the corresponding file.

**Zen Status Bar** ships with Sidebar and Focus. It shows the current folder, Git branch, and model when the focused Codex or Pi terminal exposes it. Open **Status details** for read-only Git counts and quota readings. If Usage Bar is installed, Zen shows fresh provider quotas as compact text on the right of the bottom bar. Click a provider to open its usage details. Usage Bar’s existing collector supplies the readings; Zen does not make provider requests or read provider credentials.

**Zen Todo** opens beside the current tab from the checklist button next to Files and Changes. Click it again to close the visible Todo pane; **Zen: Todo** in the command palette always opens or focuses it. The pane reads and writes `TODO.md` at the Git worktree root (or project folder outside Git), so agents can edit the same file. If Herdr points to the wrong working folder, **Todo actions → Choose TODO.md…** pins an existing file for that project without moving or copying tasks. **Copy file path** shows exactly which file the pane uses. **Migrate to TODO.md…** appends the pane’s current file to a selected destination and switches to it after confirmation, keeping the old file unchanged. Use `## Category` for groups and `- [ ] Task` / `- [x] Task` for tasks. In Field Notes, right-click the pane or a category to **Add task**, or right-click a task to remove it. Shift+F10 opens the same menus from the keyboard. Drag a task before or after another task to reorder it, or onto a category heading to move it. **New category** is in the Todo actions menu. New tasks and categories are edited inline; Enter saves and Escape cancels. Long tasks wrap, and indented notes keep their line breaks. **Copy Markdown** copies the full file. In another project, **Import Markdown** previews the clipboard and appends it to that project’s file without replacing existing notes. **Clear all** removes tasks and categories after confirmation, keeping unrelated notes. The pane refreshes as the file changes and refuses to overwrite a newer edit. Previous local lists are only shared if you click **Import local tasks**. On a Herdr Machines connection, Todo reads and writes to the remote checkout, and an explicitly chosen file location is stored on the owning Core. Folder trees sync through the machine that owns them (open an updated Zen layout there once to publish its existing folders). This uses local Node.js, a Core supporting machine documents and remote exec, and Python 3 on Unix SSH hosts for Todo writes. Typing `ssh` in an ordinary terminal is not a Herdr Machines connection. Closing the pane leaves the file intact. In Zen Mode, the command switches to Focus to show the split.

The Sidebar, Launcher, and tabs use Zen Mode’s compact status indicators: Morphing Infinity for working, Ripple for unread finishes, and a steady marker for requests that need input.

### Automatic cleanup for local Pi subagents (Linux)

To opt in, edit only the command in `~/.config/herdr-core/templates/pi-chat.md`. Keep your existing environment assignments and replace the quoted `herdr-chat-subagent` executable with `node "$HOME/.config/herdr-app/mods/herdr-zen-chat/herdr-chat-host/main.js" run`, retaining `--provider pi`. Use the Node binary from Chat's config. Restore the original command before uninstalling Zen.

New `pi-chat` children check themselves every 30 seconds. Five minutes after Core marks the finished turn seen, an idle child exits if it has a saved conversation, no connected client or pane, no pending input or work, and no active dependents. It must still be tied to its live parent. Kept terminals, unread results, errors and main sessions are excluded. The transcript stays on disk, but the exited child can no longer accept follow-ups. This is separate from project hibernation. Already running stock hosts are not modified.

## Shortcuts

| Action | Shortcut |
| --- | --- |
| Launcher | Ctrl+Space in Focus and Zen Mode, Ctrl+Alt+P in Sidebar |
| Switch between Focus and Sidebar | Ctrl+Shift+B |
| Enter or exit Zen Mode | Ctrl+Alt+M |
| Switch chat and terminal in any Zen layout | Ctrl+Alt+Enter |
| New chat in Focus and Zen Mode | Ctrl+Alt+C |
| More tabs in Focus and Zen Mode | Ctrl+Shift+M |
| Finished sessions / Review / Presets in Focus | Ctrl+Alt+I / Ctrl+Alt+R / Ctrl+Alt+U |
| Select a session in Zen Mode | Shift+1–9, then Shift+0 for the tenth |

Run `node --test *.test.mjs` to check the suite.
