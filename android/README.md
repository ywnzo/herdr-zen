# Herdr Zen for Android · preview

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
   The installer copies four Python files to `~/.local/share/herdr-zen`. It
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
   The app doesn't save credentials or workspace data to disk; reconnect after
   process exit. **Status → Disconnect all** returns to Demo.

## Use it

- Each SSH connection lists that computer's local projects, virtual folder paths
  and live terminals. Connect directly to each machine; nested SSH aliases aren't
  followed. Choose the exact terminal using the selector above the conversation.
- Chat shows up to six recent text messages for verified Linux Pi/Codex sessions
  when available. Otherwise it labels and wraps the terminal output. Terminal
  shows a scrollable monospace snapshot, not an interactive PTY. Both send via
  `hc send` after confirmation, which **presses Enter** and may execute commands.
  Switching views doesn't stop the desktop agent. Refresh runs while foregrounded.
- Todo adds and checks off tasks in the configured project's Git root or project
  directory, **not** the terminal's current directory. It doesn't follow custom
  desktop file overrides. The bridge checks the displayed revision under a lock
  and rechecks before replacing the file. Refresh after conflicts or timeouts;
  sends aren't retried automatically.
- Files and Changes list paths (up to 500); Status shows the selected machine,
  terminal, branch, counts and Kiln/Paper switch. No provider quotas, file editor,
  task drag/drop, agent permission dialogs or simultaneous live split sessions yet.
- At 600 dp the projects panel fits beside chat. At 840 dp the right panel also
  opens by default. Drag the dividers to resize. Fullscreen enters Zen Mode.
  Hardware keyboard: Ctrl+Alt+M toggles Zen; Ctrl+Alt+Enter switches Chat/Terminal.

## Build and check

Use JDK 17, Android SDK Platform 35 and Build Tools 35.0.0. Set ANDROID_HOME,
then run from this directory:

```sh
./gradlew testDebugUnitTest lintDebug assembleDebug
node --test bridge.test.mjs
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

The debug APK is for development and sideload testing, not Play distribution.
The bridge tests use isolated fixtures, not your sessions.
