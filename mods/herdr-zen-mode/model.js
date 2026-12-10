import { stripReplyMetadata } from "./reply-metadata.js";

const CHAT_KEY = /^[A-Za-z0-9_-]{1,80}$/;
const isChatId = value => typeof value === "string" && CHAT_KEY.test(value);
export const terminalStatus = value => typeof value === "string" ? value : value?.state;

export function sessions(agents, terminals) {
  const agentByAddress = new Map(agents.map(agent => [agent.address, agent]));
  const live = terminals.filter(terminal => terminal.state === "live");
  const liveByAddress = new Map(live.map(terminal => [terminal.address, terminal]));
  const hosts = new Map();
  const handoffs = new Map();
  for (const terminal of live) {
    const labels = terminal.labels ?? {};
    if (isChatId(labels["herdr-chat.chat"])) hosts.set(labels["herdr-chat.chat"], terminal);
    if (isChatId(labels["herdr-chat.tui"])) handoffs.set(labels["herdr-chat.tui"], terminal);
    if (isChatId(labels["herdr-chat.zen-tui"])) handoffs.set(labels["herdr-chat.zen-tui"], terminal);
  }
  const cards = new Map();
  const parents = new Map();
  for (const terminal of live) {
    const labels = terminal.labels ?? {};
    const candidate = labels["herdr-chat.chat"] ?? labels["herdr-chat.zen-tui"] ?? labels["herdr-chat.tui"];
    const chat = isChatId(candidate) ? candidate : null;
    const host = hosts.get(chat);
    const viewer = handoffs.get(chat) ?? terminal;
    const agent = agentByAddress.get(host?.address ?? terminal.address) ?? agentByAddress.get(viewer.address);
    const source = host ?? terminal;
    const child = Boolean(source.parent) || source.labels?.["herdr-chat.role"] === "subagent";
    if (!chat && !agent && !(child && (terminalStatus(viewer.status) || viewer.program?.agent))) continue;
    const id = chat ? `chat:${chat}` : `terminal:${terminal.address}`;
    if (cards.has(id)) continue;
    if (child) parents.set(id, source.parent);
    const program = agent?.program?.name || terminal.program?.name || terminal.agent || "Agent";
    cards.set(id, {
      id, chat, host: Boolean(host), address: host?.address ?? terminal.address,
      terminal: viewer.address, handoff: viewer.address !== host?.address && Boolean(host),
      provider: host?.labels?.["herdr-chat.provider"] || null,
      terminalProvider: viewer.status?.app || viewer.app || viewer.program?.key || agent?.app || null,
      title: agent?.pane_name || (child && source.name) || (agent?.tab_name && !/^\d+$/.test(agent.tab_name) ? agent.tab_name : null)
        || agent?.title || terminal.title || terminal.name || program,
      project: agent?.space_name || "",
      tab: agent?.tab,
      space: agent?.space,
      cwd: viewer.foreground?.cwd || viewer.cwd,
      program,
      status: terminalStatus(viewer.status) ?? agent?.status ?? "idle",
    });
  }
  const byTerminal = new Map();
  for (const card of cards.values()) {
    byTerminal.set(card.address, card);
    byTerminal.set(card.terminal, card);
  }
  for (const [id, parent] of parents) {
    const child = cards.get(id);
    const visited = new Set([child.address, child.terminal]);
    let address = parent;
    while (address && !visited.has(address)) {
      const owner = byTerminal.get(address);
      if (owner) {
        (owner.subagents ??= []).push(child);
        break;
      }
      visited.add(address);
      address = liveByAddress.get(address)?.parent;
    }
  }
  return [...cards.values()].filter(card => !parents.has(card.id));
}

export function cardState(session, state, connected) {
  if (connected && !session.handoff && state?.dialog) {
    if (state.dialog.method === "permission") return "approval";
    return "question";
  }
  if (session.handoff || !session.host) {
    if (session.status === "blocked") return "blocked";
    if (session.status === "working") return "working";
    return ["idle", "done"].includes(session.status) ? "ready" : "terminal";
  }
  if (!connected || !state || ["starting", "handoff"].includes(state.phase)) return "connecting";
  if (["working", "compacting"].includes(state.phase)) return "working";
  if (["error", "exited", "conflict"].includes(state.phase)) return "unavailable";
  return ["idle", "ready", "done"].includes(state.phase) ? "ready" : "connecting";
}

export function replyTarget(session, state, connected, hasImages = false, mode = "auto") {
  const view = cardState(session, state, connected);
  if (!session.host || session.handoff) {
    if (mode === "steer") {
      const supported = ["codex", "claude", "claude-code", "claude_code"].includes(session.terminalProvider);
      return supported && view === "working" ? { kind: "terminal", address: session.terminal, mode } : null;
    }
    return view === "ready" ? { kind: "terminal", address: session.terminal } : null;
  }
  if (!connected || (hasImages && state?.capabilities?.images === false)) return null;
  if (mode === "steer") {
    return view === "working" && state.phase === "working" && state.capabilities?.steer
      ? { kind: "chat", mode: "steer" } : null;
  }
  if (view === "ready") return { kind: "chat", mode: "auto" };
  if (view === "working" && state?.capabilities?.followUp) return { kind: "chat", mode: "followUp" };
  return null;
}

export function terminalPrompt(text, paths) {
  if (!paths.length) return text;
  const attachments = ["Open and view the attached image files:", ...paths.map(path => `- ${JSON.stringify(path)}`)].join("\n");
  return text ? `${text}\n\n${attachments}` : attachments;
}

// Codex can fold a whole prompt into one row and clip the quoted path.
const FOLDED_PROMPT_ATTACHMENT = /(?:^|[ \t]+)Open and view the attached image files:[ \t]+[-•][ \t]+"(?:\/|[a-z]:\\\\)[^\n]*(?:…|\.{3}|")\s*$/i;

export function displayPrompt(text, softWrapped = false) {
  // The terminal can wrap paths across rows, so match the quoted list as a whole.
  const attachments = /(?:^|\n)[ \t]*Open and view the attached image files:(?:\s*\n[ \t]*[-•][ \t]+"(?:\/|[a-z]:\\\\)(?:\\.|[^"\\])*")+\s*$/i;
  let start = text.search(attachments);
  if (start === -1 && softWrapped) start = text.search(FOLDED_PROMPT_ATTACHMENT);
  const prompt = start === -1 ? text : text.slice(0, start).trimEnd() || "Image attachment";
  if (!softWrapped) return prompt;
  const startsListItem = /^\s*(?:[-*+]\s|\d+[.)]\s)/;
  const standalone = /^\s*(?:[#>|]|`{3,}|~{3,}|(?:-{3,}|_{3,}|\*{3,})\s*$)/;
  const lines = [];
  let fence = "";
  for (const line of prompt.split("\n")) {
    const marker = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence || marker) {
      lines.push(line);
      if (!fence) fence = marker[1];
      else if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = "";
      continue;
    }
    const previous = lines.at(-1);
    if (!previous?.trim() || !line.trim() || standalone.test(previous) || standalone.test(line) || startsListItem.test(line)) {
      lines.push(line);
    } else {
      lines[lines.length - 1] = `${previous.trimEnd()} ${line.trimStart()}`;
    }
  }
  return lines.join("\n");
}

export function draftImages(tokens, attachments) {
  const ids = [...tokens].sort((a, b) => a.range.start - b.range.start).map(span => span.token.id);
  return [...new Set(ids)].map(id => attachments.get(id)).filter(Boolean);
}

export function snapshotDraft(content, attachments, nextImage) {
  if (!content.text && !content.tokens.length) return null;
  const ids = new Set(content.tokens.map(span => span.token.id));
  return { content, attachments: [...attachments].filter(([id]) => ids.has(id)), nextImage };
}

function promptText(value) {
  if (typeof value !== "string") return "";
  const cleaned = value.trim();
  return /^<(?:hc|subagent_notification|environment_context|system-reminder)(?:\s|>)|^# AGENTS\.md instructions\b|^The following is the Codex agent history added since your last approval assessment\b/i.test(cleaned)
    ? "" : cleaned;
}

function terminalActivity(line) {
  const activity = /^\s*(?:[•●]\s+)?(.+?)\s+\((?:\d+[hms]\s*)+\s*•\s*esc to interrupt\)(?:\s*·.*)?\s*$/i.exec(line)?.[1];
  if (!activity) return "";
  return /approval|permission request/i.test(activity) ? "Working" : activity.trim();
}

export function codexScreenTurn(screen) {
  let lines = screen.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "").split("\n");
  // A terminal peek appends a right border and its shortcuts to the screen text.
  const peekBorder = / {2,}│(?:\s+esc close\b.*)?\s*$/i;
  if (lines.filter(line => peekBorder.test(line)).length >= 3) {
    lines = lines.map(line => line.replace(peekBorder, ""));
  }
  const input = /^\s{0,2}[›❯](?:\s+|$)(.*)$/;
  const composer = lines.findLastIndex(line => input.test(line));
  if (composer >= 0 && (/^Ask Codex to do anything\b/i.test(lines[composer].match(input)[1].trim())
    || lines.slice(composer + 1).some(line => /(?:\bGPT[-\w.]+.*\s·\s|for agents\s*·)/i.test(line)))) {
    lines.length = composer;
  }
  let prompt = "";
  let pendingPrompt = [];
  let reply = [];
  let activity = "";
  let capture = null;
  let recognized = false;
  let sawTools = false;
  const assistantRow = /^\s{0,1}[•●]\s+(.+)$/;
  const toolDetails = /^\s*(?:[+•●]\s+)?(?:Show|Hide) details\s*$/i;
  const toolSummary = /^(?:\d+ tool calls?\b|(?:Ran|Running|Called|Explored|Edited)\b)/;
  const hasToolDetails = index => {
    for (let i = index + 1; i < lines.length; i++) {
      const line = lines[i];
      if (toolDetails.test(line)) return true;
      if (input.test(line) || assistantRow.test(line) || /^\s*Worked for\b/.test(line)) return false;
    }
    return false;
  };
  const finishPrompt = () => {
    prompt = promptText(pendingPrompt.join("\n")) || prompt;
    pendingPrompt = [];
  };
  for (const [index, raw] of lines.entries()) {
    const user = raw.match(input);
    const assistant = raw.match(assistantRow);
    const folded = raw.match(/^\s*[▸⌕]\s+(.+)$/);
    if (user && user[1].trim()) {
      finishPrompt();
      pendingPrompt = [user[1].trim()];
      reply = [];
      capture = pendingPrompt;
      recognized = true;
      sawTools = false;
      if (FOLDED_PROMPT_ATTACHMENT.test(user[1])) {
        finishPrompt();
        capture = null;
      }
    } else if (toolDetails.test(raw) || (folded && toolSummary.test(folded[1]))) {
      finishPrompt();
      capture = null;
      sawTools = true;
    } else if (assistant) {
      finishPrompt();
      capture = null;
      const message = assistant[1];
      const progress = terminalActivity(message);
      if (progress) activity = progress;
      else if (/^(?:Edited|Added|Deleted)\s+.+\(\+\d+\s+[-−]\d+\)/.test(message)
        || /^Opened https?:\/\/\S+\s*$/.test(message)
        || (toolSummary.test(message) && hasToolDetails(index))) sawTools = true;
      else if (!/^::[\w-]+\{/i.test(message)) {
        reply = [message.trim()];
        capture = reply;
        recognized = true;
      }
    } else if (/^\s*(?:Worked for\b|[▸└│]|(?:GPT[-\w.]+.*\s·\s))/i.test(raw)) {
      finishPrompt();
      capture = null;
    } else if (capture) {
      capture.push(capture === reply ? raw.replace(/^ {1,2}/, "").trimEnd() : raw.trim());
    }
  }
  finishPrompt();
  const text = reply.join("\n").trim();
  return recognized || activity || sawTools ? {
    prompt, reply: text, ...(activity ? { activity } : {}), ...(sawTools && !text ? { toolsOnly: true } : {}),
  } : null;
}

export function lastPrompt(items) {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.kind !== "user" || item.parent || item.source === "extension" || item.from) continue;
    const text = promptText(item.text);
    if (text) return text;
    if (item.images || item.imageFiles?.length) return "Image attachment";
  }
  return "";
}

export function nativePrompt(log) {
  const lines = log.trimEnd().split("\n");
  let latest = "";
  for (let i = lines.length - 1; i >= 0; i--) {
    let row;
    try { row = JSON.parse(lines[i]); } catch { continue; }
    if (row.type === "event_msg" && row.payload?.type === "user_message") {
      const text = promptText(row.payload.message);
      if (text) return text;
      if (row.payload.images?.length || row.payload.local_images?.length) return "Image attachment";
    }
    if (latest || row.isMeta || row.isSidechain || row.toolUseResult) continue;
    const message = row.type === "response_item" ? row.payload : row.message;
    if (message?.role !== "user") continue;
    const content = message.content;
    const blocks = Array.isArray(content) ? content : [];
    const text = promptText(typeof content === "string" ? content :
      blocks.filter(block => block.type === "text" || block.type === "input_text").map(block => block.text).join("\n"));
    if (text) latest = text;
    else if (blocks.some(block => ["image", "input_image"].includes(block.type))) latest = "Image attachment";
  }
  return latest;
}

export function nativeReply(log, includeUpdates = false) {
  return nativeReplyInfo(log, includeUpdates)?.text ?? "";
}

export function matchedScreenMarkdown(log, turn, includeUpdates = false) {
  const compact = text => text.replace(/\s+/g, " ").trim();
  if (!turn.prompt || !turn.reply || compact(nativePrompt(log)) !== compact(turn.prompt)) return null;
  const markdown = nativeReply(log, includeUpdates);
  const visible = replyMarkdown(markdown).replace(/\[([^\]\n]+)\]\((?:<[^>\n]*>|[^)\n]*)\)/g, "$1").replace(/\*\*|__|`/g, "");
  const rendered = compact(replyMarkdown(turn.reply, true));
  return rendered && compact(visible) === rendered ? markdown : null;
}

export function nativeReplyInfo(log, includeUpdates = false) {
  const lines = log.trimEnd().split("\n");
  const reply = [];
  let messageId;
  let key;
  for (let i = lines.length - 1; i >= 0; i--) {
    let row;
    try { row = JSON.parse(lines[i]); } catch { continue; }
    if (row.isMeta || row.isSidechain || row.toolUseResult) continue;
    const event = row.type === "event_msg" ? row.payload : null;
    if (!includeUpdates && event?.type === "user_message" &&
      (promptText(event.message) || event.images?.length || event.local_images?.length)) break;
    if (event?.type === "agent_message" && (includeUpdates || !event.phase || event.phase === "final_answer")) {
      if (reply.length) break;
      if (typeof event.message === "string" && event.message.trim()) {
        return { key: row.timestamp ?? row.uuid, text: event.message.trim() };
      }
      continue;
    }

    const message = row.type === "response_item" ? row.payload : row.message;
    const content = message?.content;
    const blocks = Array.isArray(content) ? content : [];
    if (message?.role === "user") {
      if (reply.length) break;
      if (includeUpdates) continue;
      if ((typeof content === "string" && promptText(content)) ||
        blocks.some(block => ["text", "input_text"].includes(block.type) && promptText(block.text)) ||
        blocks.some(block => ["image", "input_image"].includes(block.type))) break;
      continue;
    }
    if (message?.role !== "assistant" || (!includeUpdates && message.phase && message.phase !== "final_answer")) continue;
    const text = (typeof content === "string" ? content :
      blocks.filter(block => ["text", "output_text"].includes(block.type)).map(block => block.text).join("\n\n")).trim();
    if (!text) continue;
    if (reply.length && message.id !== messageId) break;
    key ??= message.id ?? row.uuid ?? row.timestamp;
    reply.push(text);
    if (!message.id || row.type === "response_item") break;
    messageId = message.id;
  }
  return reply.length ? { key, text: reply.reverse().join("\n\n") } : null;
}

export function lastReply(items) {
  return lastReplyInfo(items)?.text ?? "";
}

export function lastReplyInfo(items) {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.kind === "assistant" && !item.parent && item.text?.trim()) return { key: item.id, text: item.text.trim() };
  }
  return null;
}

export function visibleReply(reply, held) {
  return reply && (!held || reply.key !== held.key || reply.text !== held.text) ? reply.text : "";
}

export function answerArgs(dialog, id, kind, value, field = "") {
  if (!dialog || dialog.id !== id) return null;
  const args = { dialog: id };
  if (kind === "choice" && dialog.method === "permission") {
    const choice = dialog.choices?.find(option => option.id === value?.choice);
    if (!choice) return null;
    return { ...args, choice: choice.id, ...(choice.kind === "deny" && typeof value.message === "string" && value.message ? { message: value.message } : {}) };
  }
  if (kind === "cancel") return dialog.method === "permission" ? null : { ...args, cancelled: true };
  if (dialog.method === "confirm" && kind === "confirm" && typeof value === "boolean") return { ...args, confirmed: value };
  if (dialog.method === "select" && kind === "value" && dialog.options?.includes(value)) return { ...args, value };
  if (dialog.method === "questions" && kind === "answers" && value && typeof value === "object") {
    const questions = dialog.questions ?? [];
    const answers = questions.map(question => [question.id, value[question.id]]);
    if (answers.length && answers.every(([, answer]) => typeof answer === "string" ||
      (Array.isArray(answer) && answer.every(item => typeof item === "string")))) {
      return { ...args, answers: Object.fromEntries(answers) };
    }
  }
  if (["input", "editor"].includes(dialog.method) && kind === "submit") return { ...args, value: field };
  return null;
}

export function readingInset(viewport, dock, titlebar, content) {
  const centered = (viewport + dock - titlebar - content) / 2;
  return Math.round(Math.max(12, Math.min(centered, viewport - content - 12)));
}

function containsTerminal(info, terminal) {
  return Boolean(terminal && ([info.terminal, info.address].includes(terminal)
    || info.subagents?.some(child => containsTerminal(child, terminal))));
}

export function selectedSession(cards, selectedId, initialTerminal) {
  return cards.find(card => card.info.id === selectedId)
    ?? cards.find(card => containsTerminal(card.info, initialTerminal))
    ?? cards.find(card => needsAttention(card.state))
    ?? cards[0];
}

export function focusedTileTarget(tab, panes, cards, visible) {
  const terminals = panes.filter(pane => pane.tab === tab && pane.terminal);
  const terminal = (terminals.find(pane => pane.focused) ?? terminals[0])?.terminal;
  const matchesTerminal = ({ info }) => containsTerminal(info, terminal);
  const candidates = cards.filter(({ info }) => visible.has(info.id));
  const card = candidates.find(matchesTerminal) ?? candidates.find(({ info }) => info.tab === tab);
  if (card) return { tile: card.info.id };
  if (terminal && !cards.some(matchesTerminal)) return { terminal };
  return null;
}

export function stableSessionOrder(previous, next) {
  if (!previous.length) {
    return [...next.filter(card => needsAttention(card.state)), ...next.filter(card => !needsAttention(card.state))];
  }
  const remaining = new Map(next.map(card => [card.info.id, card]));
  const ordered = [];
  for (const { info: { id } } of previous) {
    if (!remaining.has(id)) continue;
    ordered.push(remaining.get(id));
    remaining.delete(id);
  }
  return [...ordered, ...remaining.values()];
}

export function orderedTileIds(ids, layout, includeHidden = false) {
  const live = new Set(ids);
  const pinned = new Set(layout.pinned);
  const hidden = new Set(layout.hidden);
  const ordered = [...new Set([...(layout.order ?? []), ...ids])].filter(id => live.has(id) && (includeHidden || !hidden.has(id)));
  return [...ordered.filter(id => pinned.has(id)), ...ordered.filter(id => !pinned.has(id))];
}

export function hiddenTileIds(ids, layout) {
  const hidden = new Set(layout.hidden);
  return orderedTileIds(ids, layout, true).filter(id => hidden.has(id));
}

export function visibleTileSelection(ids, previous, activeId) {
  if (ids.includes(activeId)) return activeId;
  const index = Math.max(0, Math.min(ids.length - 1, previous.indexOf(activeId)));
  return ids[index] ?? null;
}

export function stepTile(ids, activeId, step) {
  const index = ids.indexOf(activeId);
  return ids[Math.max(0, Math.min(ids.length - 1, index + step))];
}

export function tileScrollTarget(count, offset, viewport, width, gap, direction, contentWidth = count * (width + gap) - gap) {
  if (!count || viewport <= 0 || contentWidth <= viewport + 0.5) return null;
  // Use the laid-out extent to account for rounding at non-integer zoom.
  const pitch = (contentWidth + gap) / count;
  if (direction < 0) return offset <= 0.5 ? null : Math.max(0, Math.ceil((offset - 0.5) / pitch) - 1);
  if (offset + viewport >= contentWidth - 0.5) return null;
  const next = Math.floor((offset + viewport + gap + 0.5) / pitch);
  return Math.min(count - 1, Math.max(Math.floor(offset / pitch) + 1, next));
}

export function nextAttentionTile(tiles, activeId, visited) {
  const start = tiles.findIndex(tile => tile.id === activeId) + 1;
  const ahead = [...tiles.slice(start), ...tiles.slice(0, start)].filter(tile => tile.id !== activeId);
  const pending = ahead.filter(tile => needsAttention(tile.state));
  return (pending.find(tile => !visited.has(tile.id)) ?? ahead.find(tile => tile.unread) ?? pending[0])?.id;
}

export function trackpadTileStep(previous, { phase, delta, at }) {
  const fresh = !previous || phase === "started" || at - previous.at > 200;
  const locked = !fresh && previous.locked;
  if (phase === "ended" || phase === "cancelled") return { at, distance: 0, locked: true, step: 0 };
  if (locked) return { at, distance: 0, locked: true, step: 0 };
  const carried = !fresh && Math.sign(previous.distance) === Math.sign(delta) ? previous.distance : 0;
  const distance = carried + delta;
  const step = Math.abs(distance) >= 52 ? -Math.sign(distance) : 0;
  return { at, distance, locked: Boolean(step), step };
}

export function visibleSteers(steers, expanded) {
  const start = expanded ? 0 : Math.max(0, steers.length - 1);
  return { start, rows: steers.slice(start) };
}

export function moveTileLayout(layout, ids, id, target, side) {
  const pinned = new Set(layout.pinned);
  const peers = orderedTileIds(ids, layout).filter(peer => pinned.has(peer) === pinned.has(id));
  const from = peers.indexOf(id);
  const over = peers.indexOf(target);
  if (from < 0 || over < 0 || from === over) return layout;
  const after = side === "after" ? 1 : 0;
  if (from === over + after - (from < over ? 1 : 0)) return layout;
  const order = [...new Set([...(layout.order ?? []), ...ids])].filter(peer => peer !== id);
  order.splice(order.indexOf(target) + after, 0, id);
  return { ...layout, order };
}

export function editTileLayout(layout, ids, id, action) {
  const order = [...new Set([...(layout.order ?? []), ...ids])];
  const pinned = new Set(layout.pinned);
  if (!ids.includes(id)) return layout;
  if (action === "hide" || action === "show") {
    const hidden = new Set(layout.hidden);
    if (action === "hide") hidden.add(id);
    else hidden.delete(id);
    return { ...layout, order, hidden: [...hidden] };
  }
  if (action === "pin") {
    if (pinned.has(id)) pinned.delete(id);
    else pinned.add(id);
  } else {
    const peers = orderedTileIds(ids, layout).filter(peer => pinned.has(peer) === pinned.has(id));
    const neighbor = peers[peers.indexOf(id) + (action === "earlier" ? -1 : 1)];
    if (neighbor === undefined) return layout;
    const from = order.indexOf(id), to = order.indexOf(neighbor);
    [order[from], order[to]] = [order[to], order[from]];
  }
  return { ...layout, order, pinned: [...pinned] };
}

export function needsAttention(state) {
  return state === "approval" || state === "question" || state === "blocked";
}

export function isFinished(state, status) {
  return state === "ready" && status === "done";
}

export function panelTitle(title, project) {
  const normalize = value => value.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^a-z0-9]/g, "");
  const label = title.replace(/^\[\s*[!·.•-]\s*\]\s*Action Required\s*\|\s*(?=\S)/i, "");
  const suffix = label.match(/^(.*)\s+\|\s+(.+)$/);
  return suffix && project && normalize(suffix[2]) === normalize(project) ? suffix[1].trimEnd() : label;
}

export function modeTypography(config) {
  const size = typeof config.font_size === "number" && config.font_size > 0 ? config.font_size : 14;
  const face = config.ui_font || config.ui_font_family || "Noto Sans";
  return { size, leading: Math.ceil(size * 1.55), face };
}

function visibleLine(raw) {
  const line = raw.trim();
  if (/^(?:[└│]\s*)?Tip:|^[›❯]\s*(?:Ask Codex to do anything)?$|^(?:gpt-[^ ]+|claude-[^ ]+)\s+(?:low|medium|high|xhigh)\s*·|^file:\/\//i.test(line)) return "";
  if (/^\s*⚠\s*(?:Heads up|weekly limit|context window)/i.test(line)) return "";
  return line.replace(/\s*(?:← for agents|\? for shortcuts).*$/i, "").trim();
}

function excerptText(text, limit) {
  if (text.length <= limit) return text;
  const start = text.slice(0, limit - 1);
  return `${start.replace(/\s+\S*$/, "") || start}…`;
}

const REPLY_PREVIEW_LINES = 14;
const REPLY_PREVIEW_CHARS = 1250;

export function replySummaryHeight(leading) {
  return 6 * (leading + 3);
}

export function fitReplySummary(heights, length, available, gap) {
  let height = 0;
  let count = 0;
  while (count < length && heights[count] !== undefined) {
    const next = height + (count ? gap : 0) + heights[count];
    if (next > available) break;
    height = next;
    count++;
  }
  return { count, height };
}

export function replyPreviewHeight(heights, length, leading, gap, truncated) {
  const base = replySummaryHeight(leading);
  if (truncated) return base;
  const full = fitReplySummary(heights, length, 13 * (leading + 3), gap);
  return full.count === length ? Math.max(base, Math.ceil(full.height)) : base;
}

export function replyPreview(parts) {
  let chars = 0;
  let lines = 0;
  const visible = [];
  for (const part of parts) {
    chars += part.text.length;
    lines += part.text.split("\n").length;
    if (chars > REPLY_PREVIEW_CHARS || lines > REPLY_PREVIEW_LINES) {
      if (!visible.length) {
        const start = part.text.split("\n").slice(0, REPLY_PREVIEW_LINES - 1).join("\n");
        visible.push({ ...part, text: excerptText(start, REPLY_PREVIEW_CHARS) });
      }
      return { parts: visible, truncated: true };
    }
    visible.push(part);
  }
  return { parts: visible, truncated: false };
}

function followupHeading(line) {
  const heading = line.trim().replace(/^#{1,6}\s+/, "").replace(/^(?:\*\*|__)|(?:\*\*|__)$/g, "");
  return /^Suggested next prompt:?$/i.test(heading);
}

export function replyMarkdown(text, terminalFallback = false) {
  const lines = [];
  let fence = "";
  for (const raw of stripReplyMetadata(text).split("\n")) {
    if (!fence && followupHeading(raw)) break;
    const marker = /^\s*(`{3,}|~{3,})(.*)$/.exec(raw);
    if (fence || marker) {
      if (!fence) fence = marker[1];
      else if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = "";
      lines.push(raw);
      continue;
    }
    if (terminalActivity(raw)) continue;
    const standaloneLink = /^\s*`?((?:file:\/\/\/|https?:\/\/)[^\s`<>]+)`?\s*$/i.exec(raw)?.[1];
    if (standaloneLink) {
      lines.push(`[${standaloneLink}](<${standaloneLink}>)`);
      continue;
    }
    if (terminalFallback && raw.trim()) {
      const line = visibleLine(raw);
      if (!line || /^(?:[▸›•]\s*)?Worked for\b/i.test(line)) continue;
      lines.push(raw.match(/^[ \t]*/)[0] + line.replace(/^•\s+/, "- "));
      continue;
    }
    lines.push(raw.replace(/`((?:file:\/\/\/|https?:\/\/)[^\s`<>]+)`/gi, (_token, url) => `[${url}](<${url}>)`));
  }
  return lines.join("\n").trim();
}

export function replyLink(raw, cwd) {
  if (typeof raw !== "string" || /[\x00-\x1f\x7f]/.test(raw)) return null;
  if (/^https?:\/\/[^\s/]+/i.test(raw)) return { web: raw };
  const file = /^file:\/\/(?:localhost)?(\/[^?#]*)/i.exec(raw);
  try {
    if (file) {
      const path = decodeURIComponent(file[1]);
      return /^\/{2}|[\x00-\x1f\x7f]/.test(path) ? null : { url: raw, path };
    }
    if (/^[a-z][\w+.-]*:/i.test(raw) && !/^[a-z]:[\\/]/i.test(raw) && !/^[^:]+:\d+(?::\d+)?$/.test(raw)) return null;
    if (/^(?:[\\/]{2}|#)/.test(raw)) return null;
    const pathWithLine = /^(.+?):(\d+)(?::\d+)?$/.exec(raw);
    const path = decodeURIComponent(pathWithLine?.[1] ?? raw);
    if (!path || /[\x00-\x1f\x7f]/.test(path) || /^[\\/]{2}/.test(path)) return null;
    const absolute = /^(?:\/|[a-z]:[\\/])/i.test(path);
    if (!absolute && (!cwd || !/[/.]/.test(path))) return null;
    return { path: absolute ? path : `${cwd}/${path}`, ...(pathWithLine ? { line: Number(pathWithLine[2]) } : {}) };
  } catch {
    return null;
  }
}

export function compactPreview(text, native = false, working = false) {
  const lines = [];
  let activity = "";
  for (const raw of stripReplyMetadata(text).split("\n")) {
    if (followupHeading(raw)) break;
    const line = visibleLine(raw);
    if (!line) continue;
    const status = native && working && line.match(/^(.*?)\s*\([^)]*esc to interrupt[^)]*\)$/i);
    if (status) {
      activity = status[1].replace(/^[▸•]\s*/, "").trim();
      continue;
    }
    if (line) lines.push(line.replace(/^(?:#{1,6}\s+|[-*•]\s+)/, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1"));
  }
  const excerpt = activity || (native ? lines.slice(-3) : lines.slice(0, 3)).join(" ");
  return excerptText(excerpt, 230);
}
