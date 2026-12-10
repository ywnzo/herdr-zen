import test from "node:test";
import assert from "node:assert/strict";
import { sessions, cardState, lastReply, answerArgs, selectedSession, stableSessionOrder, orderedTileIds, editTileLayout, moveTileLayout, readingInset, compactPreview, needsAttention, isFinished, panelTitle, modeTypography, replyMarkdown, replyLink, replyPreview, visibleReply } from "./mods/herdr-zen-mode/model.js";
import { fitReplySummary, focusedTileTarget, hiddenTileIds, nextAttentionTile, replyPreviewHeight, replySummaryHeight, stepTile, tileScrollTarget, trackpadTileStep, visibleSteers, visibleTileSelection } from "./mods/herdr-zen-mode/model.js";

test("one card represents a chat and its linked terminal", () => {
  const agent = { address: "t1", tab_name: "Work", space_name: "Project", status: "idle" };
  const host = { address: "t1", state: "live", labels: { "herdr-chat.chat": "c-test", "herdr-chat.role": "host" } };
  const tui = { address: "t2", state: "live", labels: { "herdr-chat.zen-tui": "c-test" }, status: { state: "working" } };
  const [card, stray] = sessions([agent], [host, tui, { address: "shell", state: "live" }]);
  assert.equal(card.id, "chat:c-test");
  assert.equal(card.address, "t1");
  assert.equal(card.terminal, "t2");
  assert.equal(card.status, "working");
  assert.equal(stray, undefined);
});

test("chat and terminal subagents are nested under the parent including its terminal handoff", () => {
  const agents = [{ address: "t1", tab: "parent-tab", tab_name: "Parent", status: "done" }];
  const terminals = [
    { address: "t1", state: "live", labels: { "herdr-chat.chat": "c-parent" } },
    { address: "t2", state: "live", labels: { "herdr-chat.zen-tui": "c-parent" } },
    { address: "t3", parent: "t2", state: "live", name: "Run tests", status: "working",
      labels: { "herdr-chat.chat": "c-child", "herdr-chat.role": "subagent" } },
    { address: "t4", parent: "t3", state: "live", name: "Inspect result", status: { state: "done" } },
    { address: "t5", parent: "t1", state: "live", name: "Shell without an agent" },
  ];
  const rows = sessions(agents, terminals);
  assert.deepEqual(rows.map(info => info.id), ["chat:c-parent"]);
  const [child] = rows[0].subagents;
  assert.equal(child.id, "chat:c-child");
  assert.equal(child.title, "Run tests");
  assert.equal(child.status, "working");
  assert.deepEqual(child.subagents.map(info => info.title), ["Inspect result"]);
  assert.deepEqual(focusedTileTarget("child-tab", [{ tab: "child-tab", terminal: "t3" }], [{ info: rows[0] }],
    new Set(["chat:c-parent"])), { tile: "chat:c-parent" });
});

test("questions and approvals take priority and a native blocked session keeps its controls", () => {
  const session = { status: "working", chat: "c-test", host: true };
  assert.equal(cardState(session, { phase: "working", dialog: { method: "permission" } }, true), "approval");
  assert.equal(cardState(session, { phase: "working", dialog: { method: "questions" } }, true), "question");
  assert.equal(cardState({ status: "blocked" }, null, false), "blocked");
  assert.equal(cardState({ status: "idle", host: true }, { phase: "starting" }, true), "connecting");
  assert.equal(cardState({ status: "done" }, null, false), "ready");
});

test("the working preview uses the latest assistant message across tool activity and user turns", () => {
  assert.equal(lastReply([
    { kind: "assistant", text: "A previous turn" },
    { kind: "user", text: "Go ahead" },
    { kind: "assistant", text: "I found the cause." },
    { kind: "tool", title: "Running tests", status: "running" },
    { kind: "assistant", parent: "tool", text: "Child output" },
  ]), "I found the cause.");
  assert.equal(lastReply([{ kind: "assistant", text: "Old" }, { kind: "user", text: "New" }]), "Old");
});

test("a stale or foreign approval choice cannot be sent", () => {
  const dialog = { id: "request-1", method: "permission", choices: [{ id: "one", kind: "allow" }] };
  assert.equal(answerArgs(dialog, "previous", "choice", { choice: "one" }), null);
  assert.equal(answerArgs(dialog, dialog.id, "choice", { choice: "foreign" }), null);
  assert.deepEqual(answerArgs(dialog, dialog.id, "choice", { choice: "one", op: "send", message: "ignore" }),
    { dialog: dialog.id, choice: "one" });
});

test("the reading group centers in the window and stays reachable on small screens", () => {
  assert.equal(readingInset(690, 80, 30, 180), 280);
  assert.equal(readingInset(160, 80, 30, 120), 28);
  assert.equal(readingInset(120, 80, 30, 360), 12);
});

test("session selection follows the current terminal on entry, then stays on the chosen card", () => {
  const cards = [
    { info: { id: "first", address: "t1", terminal: "t1" }, state: "working" },
    { info: { id: "attention", address: "t2", terminal: "t2" }, state: "question" },
    { info: { id: "handoff", address: "t3", terminal: "t4" }, state: "ready" },
  ];
  assert.equal(selectedSession(cards, null, "t4"), cards[2]);
  assert.equal(selectedSession(cards, "first", "t4"), cards[0]);
  assert.equal(selectedSession(cards, "gone"), cards[1]);
  assert.equal(selectedSession([], "gone"), undefined);
});

test("the selected tab reveals its shell even when Zen Mode itself has keyboard focus", () => {
  const cards = [{ info: { id: "agent", terminal: "t1", address: "t1", tab: "agent-tab" } }];
  const visible = new Set(["agent"]);
  const shell = { tab: "new-space-tab", pane: "shell-pane", terminal: "t2", focused: false };
  const agent = { tab: "agent-tab", pane: "agent-pane", terminal: "t1", focused: false };
  const panes = [agent, shell];
  assert.deepEqual(focusedTileTarget("new-space-tab", panes, cards, visible), { terminal: "t2" });
  assert.deepEqual(focusedTileTarget("agent-tab", panes, cards, visible), { tile: "agent" });
  assert.equal(focusedTileTarget("agent-tab", panes, cards, new Set()), null);
  assert.equal(focusedTileTarget("mod-tab", panes, cards, visible), null);
});


test("the grid separates decisions from passive status", () => {
  assert.deepEqual(["approval", "question", "blocked", "working", "ready"].map(needsAttention),
    [true, true, true, false, false]);
});

test("open tiles keep their places when status and source order change", () => {
  const card = (id, state) => ({ info: { id }, state });
  const a = card("a", "working"), b = card("b", "question"), c = card("c", "ready");
  assert.deepEqual(stableSessionOrder([], [a, b]), [b, a]);
  const aBlocked = card("a", "blocked"), bReady = card("b", "ready");
  assert.deepEqual(stableSessionOrder([b, a], [c, aBlocked, bReady]), [bReady, aBlocked, c]);
  assert.deepEqual(stableSessionOrder([b, a], [c, aBlocked]), [aBlocked, c]);
});

test("pinning and moving tiles keep explicit order within the pinned and unpinned groups", () => {
  const live = ["a", "b", "c", "d"];
  let layout = editTileLayout({}, live, "c", "pin");
  assert.deepEqual(orderedTileIds(live, layout), ["c", "a", "b", "d"]);
  layout = editTileLayout(layout, live, "d", "pin");
  layout = editTileLayout(layout, live, "d", "earlier");
  assert.deepEqual(orderedTileIds(["d", "b", "c", "a", "e"], layout), ["d", "c", "a", "b", "e"]);
  layout = editTileLayout(layout, live, "a", "later");
  assert.deepEqual(orderedTileIds(live, layout), ["d", "c", "b", "a"]);
});

test("hidden sessions stay out of navigation and reappear with their pin and position", () => {
  const live = ["a", "b", "c", "d"];
  let layout = { order: ["b", "a", "d", "c"], pinned: ["c", "b"] };
  layout = editTileLayout(layout, live, "b", "hide");
  assert.deepEqual(orderedTileIds(live, layout), ["c", "a", "d"]);
  assert.deepEqual(hiddenTileIds(live, layout), ["b"]);
  layout = editTileLayout(layout, live, "a", "later");
  assert.deepEqual(orderedTileIds(live, layout), ["c", "d", "a"]);
  layout = editTileLayout(layout, live, "b", "show");
  assert.deepEqual(orderedTileIds(live, layout), ["b", "c", "d", "a"]);
  assert.deepEqual(hiddenTileIds(live, layout), []);
});

test("hiding the active tile selects its neighbor and can leave an empty strip", () => {
  assert.equal(visibleTileSelection(["b", "c"], ["a", "b", "c"], "a"), "b");
  assert.equal(visibleTileSelection(["a", "b"], ["a", "b", "c"], "c"), "b");
  assert.equal(visibleTileSelection(["a", "c"], ["a", "b", "c"], "c"), "c");
  assert.equal(visibleTileSelection([], ["a"], "a"), null);
});

test("dropping a tile inserts it on the indicated side and keeps pinned tiles first", () => {
  const ids = ["a", "b", "c", "d", "e"];
  const saved = { order: ids, pinned: ["a", "b"] };
  assert.deepEqual(orderedTileIds(ids, moveTileLayout(saved, ids, "c", "e", "after")), ["a", "b", "d", "e", "c"]);
  assert.deepEqual(orderedTileIds(ids, moveTileLayout(saved, ids, "e", "c", "before")), ["a", "b", "e", "c", "d"]);
  assert.deepEqual(orderedTileIds(ids, moveTileLayout(saved, ids, "b", "a", "before")), ["b", "a", "c", "d", "e"]);
  assert.equal(moveTileLayout(saved, ids, "a", "c", "after"), saved);
  assert.equal(moveTileLayout(saved, ids, "c", "d", "before"), saved);
  assert.equal(moveTileLayout(saved, ids, "missing", "d", "before"), saved);
});

test("only completed sessions get the finished indicator", () => {
  assert.equal(isFinished("ready", "done"), true);
  assert.equal(isFinished("ready", "idle"), false);
  assert.equal(isFinished("question", "done"), false);
  assert.equal(isFinished("working", "done"), false);
});

test("previews omit terminal chrome and follow-up scaffolding", () => {
  assert.equal(compactPreview("• Updated the tests.\n└ Tip: press F3\n› Ask Codex to do anything\nGPT-6.2 medium · ~/work"), "Updated the tests.");
  assert.equal(compactPreview("The preview is ready.\n\n### Suggested next prompt\nTry running it again"), "The preview is ready.");
  assert.equal(compactPreview("▸ Explored files\nImplement source filtering (3m 55s • esc to interrupt)\n← for agents · ? for shortcuts", true, true),
    "Implement source filtering");
  assert.equal(compactPreview("Reviewing approval request (3m 16s • esc to interrupt)\n└ /usr/sbin/bash -lc\n\"set -e…\"\n← for agents", true, true),
    "Reviewing approval request");
});

test("the project is shown once when a session title repeats it", () => {
  assert.equal(panelTitle("Build a Zen Rust Mail Client | mailo", "mailo"), "Build a Zen Rust Mail Client");
  assert.equal(panelTitle("Review | stavebni_firma", "Stavební firma"), "Review");
  assert.equal(panelTitle("Review | checkout", "mailo"), "Review | checkout");
});

test("Zen Mode removes the terminal's action-required prefix and preserves real titles", () => {
  assert.equal(panelTitle("[!] Action Required | Audit model-hub project | new-chat", "new-chat"), "Audit model-hub project");
  assert.equal(panelTitle("[·] Action Required | Audit model-hub project | new-chat", ""), "Audit model-hub project | new-chat");
  assert.equal(panelTitle("Action required | policy checklist", ""), "Action required | policy checklist");
  assert.equal(cardState({ status: "blocked" }), "blocked");
  assert.equal(cardState({ status: "working" }), "working");
});

test("Zen Mode takes the configured size and respects a configured UI font", () => {
  assert.deepEqual(modeTypography({ font_size: 13, ui_font: "Geist", zoom: 0.9 }),
    { size: 13, leading: 21, face: "Geist" });
  assert.equal(modeTypography({ font_size: 17 }).size, 17);
  assert.equal(modeTypography({ font_size: 13 }).face, "Noto Sans");
});

test("replies preserve Markdown, paragraph breaks, and longer messages", () => {
  const text = "## Result\n\n- **Fixed** the header\n- Checked the mobile view\n\n" + "A longer readable paragraph. ".repeat(20).trim();
  assert.equal(replyMarkdown(text + "\n\n### Suggested next prompt\nTry sharing it."), text);
  const code = "Example:\n\n```md\n### Suggested next prompt\n```";
  assert.equal(replyMarkdown(code), code);
  assert.equal(replyMarkdown("Tests finished.\n▸ Worked for 1m 23s · 7:13 PM\n⚠ Heads up, you have less than 25% of your weekly limit left.\n› Ask Codex to do anything", true),
    "Tests finished.");
});

test("reply previews hide citation footers, including a footer still streaming", () => {
  const footer = "<oai-mem-citation>\n<citation_entries>\nMEMORY.md:1-1\n</citation_entries>\n</oai-mem-citation>";
  assert.equal(replyMarkdown("Done.\n\n" + footer), "Done.");
  assert.equal(compactPreview("Working.\n\n<oai-mem-citation>\n<citation_entries>"), "Working.");
  const sample = "```xml\n" + footer + "\n```";
  assert.equal(replyMarkdown(sample), sample);
});

test("reply links keep standalone file URLs clickable and resolve file references in the session", () => {
  const uri = "file:///home/user/Mock%20up.html#focus";
  assert.equal(replyMarkdown("`" + uri + "`", true), `[${uri}](<${uri}>)`);
  assert.deepEqual(replyLink(uri, "/tmp"), { url: uri, path: "/home/user/Mock up.html" });
  assert.deepEqual(replyLink("src/main.js:12", "/project"), { path: "/project/src/main.js", line: 12 });
  assert.deepEqual(replyLink("https://example.test/guide", null), { web: "https://example.test/guide" });
  assert.equal(replyLink("javascript:alert(0)", "/project"), null);
  assert.equal(replyLink("file://remote/secret", "/project"), null);
});

test("after a send the previous message stays hidden until new assistant content arrives", () => {
  const before = { key: "before", text: "Same text" };
  assert.equal(visibleReply(before, before), "");
  assert.equal(visibleReply({ key: "after", text: before.text }, before), before.text);
  assert.equal(visibleReply({ ...before, text: "Continuing update" }, before), "Continuing update");
  assert.equal(visibleReply(before, null), before.text);
});

test("the collapsed reply keeps whole Markdown chunks when they fit", () => {
  const first = { text: "[Open docs](https://example.test/guide)" };
  const second = { text: "One long paragraph. ".repeat(90).trim() };
  assert.deepEqual(replyPreview([first]), { parts: [first], truncated: false });
  assert.deepEqual(replyPreview([first, second]), { parts: [first], truncated: true });
  const clipped = replyPreview([second]);
  assert.equal(clipped.truncated, true);
  assert(clipped.parts[0].text.endsWith("…"));
});

test("a medium reply with four list items can fit without expanding", () => {
  const intro = { text: "It would be easier to pick up where you left off when jumping between agents." };
  const list = { text: [
    "1. Remember your place in each reply. If you expand a reply, scroll halfway down and switch tiles, return to that same spot later.",
    "2. Keep drafts when leaving Zen Mode. Restore your unsent text and pasted images when you return from a terminal or another layout.",
    "3. Toggle to the previous tile. Flip between sessions when comparing work from two agents.",
    "4. Open conversation history on demand. Show the last few prompt-and-reply pairs in a temporary view.",
  ].join("\n") };
  const close = { text: "I would start with the first two. Both make switching between sessions easier." };
  assert.equal(replyPreview([intro, list, close]).truncated, false);
  assert.equal(replyPreviewHeight([25, 200, 25], 3, 22, 12, false), 274);
  assert.equal(replyPreviewHeight([25, 25], 2, 22, 12, false), 150);
  assert.equal(replyPreviewHeight([25, 200, 25], 3, 22, 12, true), 150);
});

test("the summary reserves its full line budget even for a short reply", () => {
  const { leading } = modeTypography({ font_size: 14 });
  assert.equal(replySummaryHeight(leading), 6 * (leading + 3));
  assert.equal(replySummaryHeight(30), 198);
});

test("the summary fits complete rendered blocks, including the space between them", () => {
  assert.deepEqual(fitReplySummary([46, 22, 22, 38], 4, 150, 12), { count: 3, height: 114 });
  assert.deepEqual(fitReplySummary([46, 22, 22], 3, 114, 12), { count: 3, height: 114 });
  assert.deepEqual(fitReplySummary([46, undefined, 22], 3, 150, 12), { count: 1, height: 46 });
  assert.deepEqual(fitReplySummary([151], 1, 150, 12), { count: 0, height: 0 });
});

test("wheel navigation follows the displayed order and stops at either end", () => {
  const ids = orderedTileIds(["a", "b", "c"], { pinned: ["c"], order: ["b", "a", "c"] });
  assert.deepEqual(ids, ["c", "b", "a"]);
  assert.equal(stepTile(ids, "c", 1), "b");
  assert.equal(stepTile(ids, "b", -1), "c");
  assert.equal(stepTile(ids, "a", 1), "a");
  assert.equal(stepTile(ids, "c", -1), "c");
  assert.equal(stepTile([], null, 1), undefined);
});

test("tile scroll arrows reveal the next clipped tile and stop at either edge", () => {
  const target = (offset, viewport, step, count = 6) => tileScrollTarget(count, offset, viewport, 148, 5, step);
  assert.equal(target(0, 480, -1), null);
  assert.equal(target(0, 480, 1), 3);
  assert.equal(target(127, 480, -1), 0);
  assert.equal(target(127, 480, 1), 4);
  assert.equal(target(433, 480, 1), null);
  assert.equal(target(0, 90, 1), 1);
  assert.equal(target(0, 480, 1, 3), null);
  assert.equal(tileScrollTarget(10, 32.22, 876.67, 148, 5, 1, 1517.78), 6);
});

test("attention jumps visit pending input before unread finishes and keep the tile order", () => {
  const tiles = [
    { id: "current", state: "working" },
    { id: "finished", state: "ready", unread: true },
    { id: "approve", state: "approval" },
    { id: "question", state: "question" },
  ];
  assert.equal(nextAttentionTile(tiles, "current", new Set()), "approve");
  assert.equal(nextAttentionTile(tiles, "approve", new Set(["approve"])), "question");
  assert.equal(nextAttentionTile(tiles, "question", new Set(["approve", "question"])), "finished");
  tiles[1].unread = false;
  assert.equal(nextAttentionTile(tiles, "finished", new Set(["approve", "question"])), "approve");
  assert.deepEqual(tiles.map(tile => tile.id), ["current", "finished", "approve", "question"]);
});

test("a trackpad swipe moves one tile and its momentum does not move more", () => {
  const first = trackpadTileStep(null, { phase: "started", delta: -10, at: 0 });
  const moved = trackpadTileStep(first, { phase: "moved", delta: -50, at: 12 });
  const ended = trackpadTileStep(moved, { phase: "ended", delta: 0, at: 70 });
  const momentum = trackpadTileStep(ended, { phase: "moved", delta: -90, at: 160 });
  assert.equal(first.step, 0);
  assert.equal(moved.step, 1);
  assert.equal(momentum.step, 0);
  const restart = trackpadTileStep(momentum, { phase: "started", delta: 0, at: 230 });
  assert.equal(trackpadTileStep(restart, { phase: "moved", delta: 55, at: 250 }).step, -1);
  assert.equal(trackpadTileStep(momentum, { phase: "moved", delta: 55, at: 450 }).step, -1);
});

test("folded steers keep only the latest steer and expose the earlier count", () => {
  const steers = [{ text: "First" }, { text: "Second" }, { text: "Latest" }];
  assert.deepEqual(visibleSteers(steers, false), { start: 2, rows: [steers[2]] });
  assert.deepEqual(visibleSteers(steers, true), { start: 0, rows: steers });
  assert.deepEqual(visibleSteers([], false), { start: 0, rows: [] });
});
