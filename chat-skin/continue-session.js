export async function continueAsChat(address, cx) {
  const terminal = term(address || focused()?.terminal);
  const no = cantContinue(terminal);
  if (no) throw new Error(no.note ? no.why : `This terminal cannot continue as chat: ${no.why}.`);
  const pane = panes().find(item => item.terminal === terminal.address);
  if (!pane || pane.tab !== focused()?.tab || terminal.parent) {
    throw new Error("Open an idle, top-level agent in the current tab to continue here.");
  }
  const provider = agentOf(terminal);
  const result = await hc(["get", terminal.address, "--json"]);
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Could not read the terminal session.");
  const info = JSON.parse(result.stdout);
  const cwd = info.foreground?.cwd || terminal.cwd || "/";
  const cfg = await chatConfig();
  const found = await tuiSession(cfg, provider, info, cwd, terminal.labels?.["herdr-chat.session"]);
  if (!found.session || !Number.isInteger(found.pid) || found.pid <= 1) {
    throw new Error("Could not verify the terminal's saved session.");
  }
  const chat = `c-${hexId(8)}`;
  await replaceInCurrentTab(terminal.address, pane, {
    chat, provider, session: found.session, afterPid: found.pid, cwd,
    ...(found.model ? { model: found.model } : {}),
    ...(found.thinking ? { thinking: found.thinking } : {}),
  }, cx, () => !cantContinue(term(terminal.address)));

  const pid = String(found.pid);
  const stopped = WIN ? await exec("taskkill", ["/F", "/T", "/PID", pid]) : await exec("kill", ["-TERM", pid]);
  if (stopped.code !== 0 && await alive(found.pid)) {
    throw new Error("The agent could not be stopped. Its session is still running in the terminal.");
  }
  for (let i = 0; i < 50 && await alive(found.pid); i++) await cx.sleep(100);
  if (await alive(found.pid)) {
    throw new Error("The agent is still exiting. Chat is waiting for it.");
  }
  const running = await stillRuns(terminal.address, cfg, found.group, cx);
  if (running) {
    notify({ title: "Switch to Zen Chat", body: `The previous terminal is still running ${running} in the background.`, level: "info" });
  } else if (term(terminal.address)?.state === "live" && !panes().some(item => item.terminal === terminal.address)) {
    await hc(["kill", terminal.address]);
  }
}
