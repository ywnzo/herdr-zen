async function exactCodex(info) {
  const helper = `${appHome()}/mods/herdr-zen-chat-switch/codex-session.py`;
  const result = await exec("python3", ["-I", helper, info.address, String(info.pid)], { timeout: 5000 });
  const found = result.code === 0 && result.stdout.trim() ? JSON.parse(result.stdout) : null;
  if (!found) throw new Error("Cannot verify this pane’s Codex thread. Send a message or resume a saved thread, then retry.");
  return found;
}

export async function continueAsChat(address, cx, slot) {
  const terminal = term(address || focused()?.terminal);
  const no = cantContinue(terminal);
  if (no) throw new Error(no.note ? no.why : `This terminal cannot continue as chat: ${no.why}.`);
  const pane = panes().find(item => item.terminal === terminal.address);
  if (!pane || (slot && pane.pane !== slot) || pane.tab !== focused()?.tab || terminal.parent) {
    throw new Error("Open an idle, top-level agent in the current tab to continue here.");
  }
  const provider = agentOf(terminal);
  const result = await hc(["get", terminal.address, "--json"]);
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Could not read the terminal session.");
  const info = JSON.parse(result.stdout);
  const cwd = info.foreground?.cwd || terminal.cwd || "/";
  const cfg = await chatConfig();
  const exact = provider === "codex" && os.platform() === "linux";
  const found = exact ? await exactCodex(info) : await tuiSession(cfg, provider, info, cwd, terminal.labels?.["herdr-chat.session"]);
  if (!found.session || !Number.isInteger(found.pid) || found.pid <= 1) {
    throw new Error("Could not verify the terminal's saved session.");
  }
  const chat = `c-${hexId(8)}`;
  await replaceInCurrentTab(terminal.address, pane, {
    chat, provider, session: found.session, afterPid: found.pid, cwd,
    ...(found.model ? { model: found.model } : {}),
    ...(found.thinking ? { thinking: found.thinking } : {}),
  }, cx, () => (!slot || focused()?.pane === slot) && !cantContinue(term(terminal.address)));

  if (exact) {
    const check = await exactCodex(info);
    if (check.pid !== found.pid || check.start !== found.start || check.session !== found.session || cantContinue(term(terminal.address))) {
      throw new Error("Codex changed during the switch. The terminal was left running.");
    }
  }

  const pid = String(found.pid);
  const stopped = WIN ? await exec("taskkill", ["/F", "/T", "/PID", pid]) : await exec("kill", ["-TERM", pid]);
  if (stopped.code !== 0 && await alive(found.pid)) {
    throw new Error("The agent could not be stopped. Its session is still running in the terminal.");
  }
  for (let i = 0; i < 50 && await alive(found.pid); i++) await cx.sleep(100);
  if (await alive(found.pid)) {
    throw new Error("The agent is still exiting. Chat is waiting for it.");
  }
  if (found.keepShell) {
    notify({ title: "Switch to Zen Chat", body: "The original terminal was kept running because it has other jobs.", level: "info" });
    return;
  }
  const running = await stillRuns(terminal.address, cfg, found.group, cx);
  if (running) {
    notify({ title: "Switch to Zen Chat", body: `The previous terminal is still running ${running} in the background.`, level: "info" });
  } else if (term(terminal.address)?.state === "live" && !panes().some(item => item.terminal === terminal.address)) {
    await hc(["kill", terminal.address]);
  }
}
