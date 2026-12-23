export const TIMEOUT = "herdr-zen.hibernate-minutes";
export const KEEP = "herdr-zen.keep-awake.";
export const SLEEP = "herdr-zen.sleeping.";
export const ACTION = "herdr-zen.power-request.";

export function sleepDelay(minutes) {
  return ([0, 15, 30, 60].includes(minutes) ? minutes : 30) * 60000;
}

export function quietChat(v, status, children) {
  const s = v.store.state;
  return status === "idle" && !children && v.store.loaded && v.conn.status === "connected"
    && !v.conn.pending.size && s.phase === "idle" && !!s.sessionFile && !s.historyPending
    && !s.dialog && !s.dialogsPending && !s.editorText && !s.handoff && !s.zenSleeping
    && !s.queue?.steering?.length && !s.queue?.followUp?.length
    && !v.composer.value && !v.composer.chips?.length && !v.editorTerm && !v.handoff
    && !v.picker && !v.replacing();
}

export function powerTick(v, cx, shown, api) {
  if (v.peekMode || v.sub || !v.store.loaded || !v.store.state.zenPower) return;
  const term = v.conn.hostTerminal();
  const addr = term?.address;
  const s = v.store.state;
  if (!addr || term.parent || v.conn.status !== "connected" || !v.myPane() || v.placeFrom !== "doc") {
    v.zenIdle = null;
    return;
  }
  const { shared, setShared, agents, terminals, notify } = api;
  const now = Date.now();
  const sleeping = !!s.zenSleeping;
  const key = v.chat;
  if (Boolean(shared(SLEEP + key)) !== sleeping) setShared(SLEEP + key, sleeping);
  const request = shared(ACTION + key);
  const action = request?.address === addr && request.until > now ? request.action : null;
  if (action) setShared(ACTION + key, null);
  const opened = shown && !v.zenShown;
  v.zenShown = shown;
  if (v.zenPowerPending) return;
  if (sleeping) {
    v.zenIdle = null;
    if (!opened && action !== "wake") return;
  } else {
    const agent = agents().find(a => a.address === addr);
    const quiet = quietChat(v, agent?.status, terminals().some(t => t.parent === addr && t.state === "live"));
    const delay = sleepDelay(shared(TIMEOUT));
    const signature = JSON.stringify([addr, agent?.since, s.sessionFile]);
    if (!quiet || shown || agent?.focused || shared(KEEP + key) || !delay) v.zenIdle = null;
    else if (v.zenIdle?.signature !== signature) v.zenIdle = { signature, since: now };
    if (action === "sleep") {
      if (!quiet) return notify({ title: "Chat isn't idle or has unsaved work." });
    } else if (!v.zenIdle || now - v.zenIdle.since < delay) return;
  }
  v.zenIdle = null;
  v.zenPowerPending = true;
  cx.spawn(async context => {
    try {
      await v.conn.req(sleeping ? "zen_wake" : "zen_sleep", { sessionFile: s.sessionFile }, { timeout: 45000 });
    } catch (e) {
      if (sleeping || action) notify({ title: sleeping ? "Could not wake chat" : "Could not hibernate chat", body: String(e) });
    } finally {
      v.zenPowerPending = false;
      if (!sleeping && !shown) v.zenShown = false;
      context.notify();
    }
  });
}
