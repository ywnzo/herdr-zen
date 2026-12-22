# Herdr Zen for Android · 1.0 release candidate

This is a native Kotlin / Jetpack Compose companion for Android 9+ (API 28).
It opens in **Demo** with local sample projects. Nothing is sent to a computer
until you connect. Demo edits are temporary.

## Connect to a computer

1. On a trusted Unix computer running Herdr Core and Herdr Desktop, open a terminal
   project. From this checkout run:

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
   enter the computer's hostname or IP, SSH username, port, and **the full SHA256:…
   fingerprint** from the trusted computer. If SSH negotiates another host key,
   verify that key locally with ssh-keygen before using its fingerprint. Don't
   use a fingerprint supplied by an unverified remote endpoint.

3. Choose a dedicated SSH private key or use your SSH password if enabled.
   The password field becomes the key passphrase when a file is selected.
   Do not copy your everyday desktop private key onto a phone. An SSH login
   grants the account's normal privileges. Keep the device locked.
   Saved profiles contain only the host, user, port and verified fingerprint.
   Tap a profile to reconnect, then supply a password or key again. Uncheck
   Remember to skip saving a new profile. **Forget** removes its saved details.
   Disconnect before replacing a changed key. The app does not persist SSH
   credentials, drafts or transcripts. **Status → Disconnect all** returns to Demo.

## Use it

- Each SSH connection lists that computer's local projects, virtual folder paths
  and live terminals. Connect directly to each machine; nested SSH aliases aren't
  followed. Choose the exact terminal using the selector above the conversation.
- **Chat** follows the latest conversation and can load earlier pages on Linux
  when a live Pi, Codex or Claude session is verified. Loading earlier history
  pauses transcript updates until **Return to live conversation**. Tools show
  names, not arguments. Very large individual log records may be skipped.
  Unverified sessions show terminal output instead. Chat confirms before
  pasting with `hc send` and **pressing Enter**, which may execute commands.
- **Terminal** attaches directly with `hc attach`. Keys go straight to the
  terminal without confirmation. Use the extra key row for control sequences.
  Attachment may resize the terminal seen on desktop. Leaving detaches but
  doesn't stop the remote process. Use Reconnect to reattach. For agent
  approvals, use the agent TUI or desktop; there is no separate permission UI.
- **Todo** adds, checks, edits, moves and deletes Markdown tasks in the configured
  project's Git root or project directory, not the terminal's current directory.
  Indented notes move or delete with a task. Desktop custom path overrides
  aren't followed. The bridge checks the revision before replacing the file.
  Refresh after conflicts or timeouts. Mutations aren't retried automatically.
- **Files** browses up to 500 entries per directory and edits existing UTF-8
  files up to 48 KiB (64 KiB encoded request). Hidden paths, symlinks, hard
  links and common credential filenames are blocked. Only use trusted projects;
  filename filtering is not a secret scanner. **Changes** compares working
  files with HEAD. Saves are confirmed and checked against the opened revision.
- **Status** shows the machine, agent, branch, counts, Kiln/Paper preference
  and fresh quota readings if the desktop Usage Bar publishes them.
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
./sign-apk.sh "$HOME/Downloads/Herdr-Zen-1.0.0-rc1.apk"
```

The signing script creates a private key and password on first use in
`~/.local/share/herdr-zen/signing` (or set ZEN_SIGNING_HOME). Back up the
directory securely, separately from the APK. Updates require the same key.
Uninstall the old debug preview before installing a release with a different
signature. This is a sideload build, not a Play Store publication.

The UI is native Compose, except for the terminal renderer: xterm.js 6.0.0
and addon-fit 0.11.0 run offline in a network-blocked WebView. Their licenses
are in app/src/main/assets/terminal; vendor-terminal.sh verifies pinned archives.
The bridge tests use isolated fixtures, not your sessions.
