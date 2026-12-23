export const TIMEOUT = "herdr-zen.hibernate-minutes";
export const KEEP = "herdr-zen.keep-awake.";
export const SLEEP = "herdr-zen.sleeping.";
export const ACTION = "herdr-zen.power-request.";

export function zenChat(term) {
  return term?.argv?.some(a => a.endsWith("/herdr-zen-chat/herdr-chat-host/main.js"))
    ? term.labels?.["herdr-chat.chat"] : null;
}

// Count actual sleepers, not requests: a busy or protected agent may stay awake.
export function projectSleepStates(sessions, terminals, shared) {
  const chats = new Map(terminals.map(t => [t.address, zenChat(t)]));
  const counts = new Map();
  for (const agent of sessions) {
    const group = counts.get(agent.space) ?? { asleep: 0, total: 0 };
    const chat = chats.get(agent.address);
    group.total++;
    if (agent.app === "zen-sleep" || (chat && agent.status === "idle" && shared(SLEEP + chat)))
      group.asleep++;
    counts.set(agent.space, group);
  }
  const states = new Map();
  for (const [id, { asleep, total }] of counts)
    if (asleep) states.set(id, {
      fraction: asleep / total,
      label: asleep === total ? "All sessions hibernating" : `${asleep} of ${total} sessions hibernating`,
    });
  return states;
}

// Core closes these children when their parent exits. Never signal them
// directly. Pin each identity so confirmation cannot cover a newer job.
export function completedChildren(address, terminals) {
  const ids = [];
  for (const t of terminals) {
    if (t.parent !== address || t.state !== "live") continue;
    if (t.status !== "done" || t.labels?.["herdr-chat.role"] !== "subagent" ||
        !t.die_with_parent || t.keep || !Number.isSafeInteger(t.created_ms) ||
        terminals.some(c => c.parent === t.address && c.state === "live")) return null;
    ids.push(`${t.address}-${t.created_ms}`);
  }
  return ids.sort().join(",");
}

// Snapshot only identities, not terminal argv or chat contents, for confirmation.
export function projectSleepPlan(space, agents, terminals, shared, confirmed) {
  const byAddress = new Map(terminals.map(t => [t.address, t]));
  const targets = [];
  for (const {space: owner, address, pane, status, app} of agents) {
    if (owner !== space || address.includes("/") || !["idle", "done"].includes(status)) continue;
    const term = byAddress.get(address);
    if (!term || term.parent || !Number.isSafeInteger(term.created_ms)) continue;
    const labels = term.labels ?? {};
    if (labels["herdr-zen.sleep"] || labels["herdr-chat.tui"] || labels["herdr-chat.zen-tui"]) continue;
    const chat = labels["herdr-chat.chat"] || null;
    let action = "terminal";
    if (chat) {
      if (shared(KEEP + chat) || shared(SLEEP + chat)) continue;
      if (zenChat(term)) action = "sleep";
      else if (term.argv?.some(a => a.endsWith("/herdr-chat-host"))) action = "upgrade";
      else continue;
    } else if (!pane || !["pi", "codex"].includes(app)) continue;
    const children = completedChildren(address, terminals);
    if (children === null || (chat && children)) continue;
    const target = {address, pane, created:term.created_ms, chat, action, children};
    if (!confirmed || confirmed.some(old => Object.keys(target).every(k => target[k] === old[k])))
      targets.push(target);
  }
  return targets;
}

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

// Only a confirmed manual request may replace a pre-Zen host. Keep this
// intent in the view, never in persisted config or across a view reload.
function upgrade(v, cx, api, addr, now) {
  const { sessionFile, provider } = v.store.state;
  const pid = v.conn.welcome?.host?.pid;
  const ready = () => {
    const agent = api.agents().find(a => a.address === addr);
    return !addr.includes("/") && v.conn.hostTerminal()?.address === addr
      && v.conn.welcome?.host?.pid === pid && Number.isInteger(pid)
      && v.store.state.sessionFile === sessionFile && v.store.state.provider === provider
      && (!v.conn.o.session || v.conn.o.session === sessionFile)
      && ["pi", "claude", "codex"].includes(provider)
      && quietChat(v, agent?.status === "done" ? "idle" : agent?.status,
        api.terminals().some(t => t.parent === addr && t.state === "live"));
  };
  if (!ready()) return api.notify({title:"Chat must be idle and saved, with no drafts or pending work."});
  v.zenPowerPending = true;
  cx.spawn(async context => {
    try {
      if (!await api.verify(v.chat, addr, pid, sessionFile, provider) || !ready())
        throw new Error("Check the saved session and stop any child jobs first.");
      v.zenUpgrade = {addr, sessionFile, provider, until:now + 60000};
      v.replaceHost(v.conn.hostTerminal(), "hibernate", context);
    } catch (e) {
      v.zenUpgrade = null;
      api.notify({title:"Could not restart chat", body:String(e)});
    } finally { v.zenPowerPending = false; context.notify(); }
  });
}

export function powerTick(v, cx, shown, api) {
  if (v.peekMode || v.sub || !v.store.loaded) return;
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
  let action = request?.address === addr && request.until > now ? request.action : null;
  if (action) {
    setShared(ACTION + key, null);
    if (request.project && (shared(KEEP + key) ||
        !agents().some(a => a.address === addr && a.space === request.project))) return;
  }
  const opened = shown && !v.zenShown;
  v.zenShown = shown;
  if (v.zenPowerPending) return;
  if (!s.zenPower) {
    if (action === "upgrade" && !v.zenUpgrade) upgrade(v, cx, api, addr, now);
    return;
  }
  const pending = v.zenUpgrade;
  if (pending) {
    if (now > pending.until || addr === pending.addr || s.phase === "error" || s.phase === "exited"
        || (s.sessionFile && s.sessionFile !== pending.sessionFile) || s.provider !== pending.provider) {
      v.zenUpgrade = null;
      return notify({title:"Check the restarted chat before hibernating."});
    }
    const status = agents().find(a => a.address === addr)?.status;
    if (!status || !s.sessionFile || s.phase === "starting" || s.historyPending || v.conn.pending.size || v.replacing()) return;
    v.zenUpgrade = null;
    action = "sleep";
  }
  if (sleeping) {
    v.zenIdle = null;
    if (!opened && action !== "wake") return;
  } else {
    const agent = agents().find(a => a.address === addr);
    const quiet = quietChat(v, action === "sleep" && agent?.status === "done" ? "idle" : agent?.status, terminals().some(t => t.parent === addr && t.state === "live"));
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
