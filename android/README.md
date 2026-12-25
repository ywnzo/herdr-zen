# Herdr Zen for Android · 1.0.0-rc10

This is a native Kotlin / Jetpack Compose companion for Android 9+ (API 28).
It opens in **Demo** with local sample projects. Nothing is sent to a computer
until you connect. Demo edits are temporary.

## Connect to a computer

1. On a trusted Unix computer running Herdr Core and Herdr Desktop, open a terminal
   project. In **Projects → + → SSH setup** follow the steps and select **Install
   or update the Zen bridge on connect**. This sends the APK's bundled helpers
   over the authenticated SSH connection. Alternatively, from this checkout run:

   ```sh
   ./android/install-bridge.sh
   echo '{"op":"list"}' | python3 -I "$HOME/.local/share/herdr-zen/bridge.py"
   ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub -E sha256
   ```

   Use the same user and default Core session as the desktop. Python 3.10+ and
   `hc` must be available to non-interactive SSH (`~/.local/bin` is also checked).
   The installer copies the bridge and its Python helpers to `~/.local/share/herdr-zen`. It
   doesn't start a service, change SSH settings, or open any ports.

2. Use an existing SSH connection over your LAN or private VPN. In **Projects → +**
   enter only **Host or IP**, **User** and **Port** (default 22). Tap **Connect**.
   Zen fetches the server key without sending credentials. On first contact
   compare the displayed SHA256 value with the one from the trusted computer.
   Tap **Trust** only if they match. Nothing needs to be pasted or typed.
   A saved key applies to the host and port across usernames. Changed keys
   block login. Verify changes locally before forgetting the old profile.

3. Choose a dedicated SSH private key or use your SSH password if enabled.
   The password field becomes the key passphrase when a file is selected.
   Do not copy your everyday desktop private key onto a phone. An SSH login
   grants the account's normal privileges. Keep the device locked.
   Saved profiles contain only the host, user, port and verified fingerprint.
   By default, supply a password or key again on each new connection. Uncheck
   Remember to skip saving a new profile. To restore a remote after updates or
   app restarts, select its saved address and sign in once with **Reconnect
   automatically** checked. Repeat per remote. This replaces any biometric
   login and offline cache. Android Keystore encrypts the credential with a
   separate key usable while the device is unlocked, without biometric prompts.
   Anyone using your unlocked device can access these remotes. Zen verifies
   each saved host key and requests the project list, never replays commands.
   Disconnect all pauses startup reconnect until you tap Reconnect for each
   saved machine. Forget deletes its login. **Save login with biometrics** uses
   Android Keystore and requires a strong enrolled biometric to save or unlock
   the credential. This protects the saved login, not an already open app.
   Optionally keep the latest page (up to 250 entries) of eight recent chats
   encrypted on device. Use **Offline** next to a saved login to read them.
   Replacing a protected login resets its offline cache. **Forget** erases the
   saved details and key; disconnect separately to end active connections.
   **Status → Disconnect all** clears in-memory credentials and drafts.
   Disconnect and forget before replacing a host key.

## Use it

- Each SSH connection lists that computer's local projects, virtual folder paths
  and live terminals. Connect directly to each machine; nested SSH aliases aren't
  followed. Choose the exact terminal using the selector above the conversation.
- Use **Manage** beside a computer to create a project in an existing absolute
  directory, rename or close it, organize virtual folders, or launch a new shell,
  Pi, Codex or Claude tab. Requires the desktop app running on that host,
  `herdr-app` in the SSH PATH and the corresponding agent CLI installed.
  Closing a project can terminate its processes. Folders are synchronized via
  the versioned Zen document; they never move files.
- **Chat** renders Markdown and highlighted code with copy controls. It follows the latest conversation and can load earlier pages on Linux
  when a live Pi, Codex or Claude session is verified. Loading earlier history
  pauses transcript updates until **Return to live conversation**. Tools show
  names, not arguments. Very large individual log records may be skipped.
  When history cannot be verified, open Terminal explicitly. Chat never displays raw terminal output. Send submits immediately after checking the displayed session.
  Opening or returning to Chat scrolls to the end of the latest message.
  Hosted chats use the local chat protocol; terminal agents use `hc send`.
  Spinners mark working projects, the active chat and running tool groups.
  **Stop** interrupts the verified working session (host `abort` or `hc interrupt`)
  without sending the draft or closing the project. Update the bridge first.
  Tool groups show live counts and individual results when the provider records them.
  On phones swipe left or right between **Projects → Chat → Todo → Status**.
  Tap **⋮** to jump directly or open Files and Changes. Terminal, editors and
  Zen Mode keep their own gestures; return to Chat to resume swiping.
- For a hosted chat, **Terminal** offers interactive project terminals instead
  of the background log. This is not a handoff of the hosted agent. For a
  terminal-based session, **Terminal** attaches directly with `hc attach`. Keys go straight to the
  terminal without confirmation. Use the extra key row for control sequences.
  Attachment may resize the terminal seen on desktop. Leaving detaches but
  doesn't stop the remote process. Use Reconnect to reattach.
- Chat shows pending prompts above your saved draft. **Answer** opens a
  form for hosted questions, multiple selections, confirmations and text
  replies. **Review permission** shows the command before you decide.
  Pi's dangerous command requests show the full wrapped command and
  **Deny** / **Approve** in Chat. Very long commands scroll vertically.
  For Linux Pi terminals, update the bridge, then run
  `python3 android/install-pi-gate.py` from the checkout on the Pi machine.
  This opt-in installer only patches the original example permission-gate.ts.
  Use `/reload` in existing Pi terminals before the next request. While a
  prompt is open, processes running under your Unix account can respond
  via a private socket. Only enable this on a trusted account. No keys
  are sent to the shell. Already open requests need a desktop response.
  For other terminal prompts, **Answer in terminal** opens the live terminal in
  Chat with navigation keys. This works for blocked terminals and recognized
  Pi questionnaire screens. Other terminal UIs may require Terminal mode.
  Update the SSH bridge for these features. Unsupported host approvals
  still need desktop Chat.
- Direct file/image sends require a verified local Linux Herdr Chat host.
  Choose up to five files per message (5 MiB each, 20 MiB across
  drafts). Files stay in memory until Send; tap a chip to remove it. On Send,
  idle image-capable hosts receive the first image directly. Other files and
  busy or terminal agents use private paths in the same message. Old transfers are swept on a subsequent upload after
  24 hours; this isn't guaranteed deletion. Don't upload secrets.
- **Todo** adds, checks, edits, moves and deletes Markdown tasks in the configured
  project's Git root or project directory, not the terminal's current directory.
  Indented notes move or delete with a task. Desktop custom path overrides
  aren't followed. Tap the path to choose another project-relative TODO.md
  under an existing directory. Create categories and long-press to drag tasks,
  or use the task menu. The bridge checks the revision before replacing the file.
  Refresh after conflicts or timeouts. Mutations aren't retried automatically.
- **Files** creates, renames and deletes files with confirmation. It browses
  up to 500 entries per directory and edits existing UTF-8
  files up to 48 KiB (64 KiB encoded request). Hidden paths, symlinks, hard
  links and common credential filenames are blocked. Only use trusted projects;
  filename filtering is not a secret scanner. **Changes** compares working
  files with HEAD. Saves are confirmed and checked against the opened revision.
  Stage/unstage individual changes and review the entire index before committing.
  Use standalone Git repositories only. Commits don't run hooks or sign.
  Push and fast-forward pull target the same branch on origin and require
  non-interactive access. Pull requires a clean working tree.
- Lost SSH sessions reconnect up to six times with backoff and the same pinned
  key, without replaying writes. The remote terminal must still exist.
  **Status → Watch agents** starts a visible two-hour foreground service. It
  checks every 15 seconds and notifies privately on observed working-to-ready
  or idle transitions while you are away. Short runs between checks may be
  missed. Android can stop monitoring earlier; stopping the app ends it.
- **Status** shows the SSH connection, project and working agent counts,
  and shortcuts to Changes and Field Notes. Usage bars show **remaining**
  quota when the desktop publishes fresh readings. For Antigravity the bridge
  runs `agy usage --json` on the SSH computer if available, caching only the
  formatted quota labels and percentages for two minutes. Disabled windows
  are omitted. Appearance, machine
  connections, notifications, releases and disconnect are under Preferences.
- At 600 dp the projects panel fits beside chat. At 840 dp the right panel also
  opens by default and **Split terminal** attaches a second live terminal.
  Drag the dividers to resize. Fullscreen enters Zen Mode.
  Hardware keyboard: Ctrl+Alt+M toggles Zen; Ctrl+Alt+Enter switches Chat/Terminal.

## Build and check

Use JDK 17, Android SDK Platform 35 and Build Tools 35.0.0. Set ANDROID_HOME,
then run from this directory:

```sh
./gradlew testDebugUnitTest lintDebug assembleDebug
node --test *.test.mjs
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

For a locally signed, optimized APK, use:

```sh
./gradlew testDebugUnitTest lintRelease assembleRelease
./sign-apk.sh "$HOME/GoogleDrive/Herdr-Zen-1.0.0-rc10.apk"
```

The signing script creates a private key and password on first use in
`~/.local/share/herdr-zen/signing` (or set ZEN_SIGNING_HOME). Back up the
directory securely, separately from the APK. Updates require the same key.
Uninstall the old debug preview before installing a release with a different
signature. This is a sideload build, not a Play Store publication.
### In-app updates

Install RC8 once manually over an earlier release. On launch and when
resuming after an hour, Zen checks this public repository's GitHub Releases
(including Android release candidates). New builds download in the background
to private cache, including on mobile data. Turn this off in **Status → Updates
→ Automatic downloads** or tap the installed version to check now. No GitHub
login, SSH credentials or workspace data are sent with these requests.

Tap **Install** in the banner. If prompted, allow installs from Herdr Zen,
go back, tap **Install** again and confirm Android's update dialog. Finish
unsent drafts first: Android restarts the app, so you may need to reconnect.
The installed app checks the GitHub asset digest, package ID, newer build
number, version and signing certificates. Updates do not replace the remote
bridge; use **Install or update the Zen bridge on connect** if needed.

For maintainers: increment versionCode and versionName. Publish the matching
signed APK as the only APK on a GitHub Release tagged `android-<versionCode>`
(e.g. `android-11`), together with its .sha256. Use the exact name
`Herdr-Zen-<versionName>.apk`. The app looks at the latest 30 releases and
selects the highest compatible build number. Never upload signing material.

The UI is native Compose, except for the terminal renderer: xterm.js 6.0.0
and addon-fit 0.11.0 run offline in a network-blocked WebView. Their licenses
are in app/src/main/assets/terminal; vendor-terminal.sh verifies pinned archives.
The bridge tests use isolated fixtures, not your sessions.
