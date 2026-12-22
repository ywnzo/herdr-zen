import test from "node:test";
import assert from "node:assert/strict";
import { switchError, switchTarget, canReturn, planReturn } from "./chat-skin/switch-target.js";

test("host warnings never bury the actual session error", () => {
  assert.equal(switchError(new Error("lsof: WARNING: overlay\\nherdr-chat-host: no Codex session")), "no Codex session");
});

const chatPane = { pane: "p1", mod: "herdr-zen-chat" };
const terminals = [
  { address: "t1", labels: { "herdr-chat.zen-tui": "c-test" } },
  { address: "t2", labels: { "herdr-chat.tui": "c-stock" } },
];

test("switches the focused chat pane to its terminal", () => {
  assert.deepEqual(switchTarget({ pane: "p1" }, [chatPane], terminals), { kind: "chat", pane: "p1" });
});

test("returns a linked Zen terminal to its owning chat even over a chat pane", () => {
  assert.deepEqual(switchTarget({ pane: "p1", terminal: "t1" }, [chatPane], terminals), { kind: "return", terminal: "t1" });
});

test("can continue from a regular terminal and leaves stock chat handoffs alone", () => {
  assert.deepEqual(switchTarget({ pane: "p2", terminal: "t3" }, [], terminals), { kind: "terminal", terminal: "t3" });
  assert.equal(switchTarget({ pane: "p2", terminal: "t2" }, [], terminals), null);
  assert.equal(switchTarget(null, [], terminals), null);
});

test("only ends a live linked terminal when its agent reports idle or done", () => {
  for (const status of ["idle", { state: "done" }]) assert.equal(canReturn({ state: "live", status }), true);
  for (const status of ["working", "blocked", null]) assert.equal(canReturn({ state: "live", status }), false);
  assert.equal(canReturn({ state: "dead", status: "idle" }), false);
});

test("return targets the owning chat and waits for active work", () => {
  const owner = { ...chatPane, tab: "tab" };
  const attached = { pane: "p2", tab: "tab", terminal: "t1", zoomed: true };
  const terminal = { address: "t1", state: "live", status: "working", labels: { "herdr-chat.zen-tui": "c-test", "herdr-chat.zen-owner": "p1" } };
  assert.deepEqual(planReturn(terminal, [owner, attached]), { owner, pane: attached, ready: false });
  assert.equal(planReturn({ ...terminal, status: { state: "done" } }, [owner, attached]).ready, true);
});

test("older terminals resolve only an unambiguous owner in their original tab", () => {
  const owner = { ...chatPane, tab: "tab" };
  const attached = { pane: "p2", tab: "tab", terminal: "t1" };
  const terminal = { address: "t1", state: "live", status: "idle", labels: { "herdr-chat.zen-tui": "c-test" } };
  assert.equal(planReturn(terminal, [owner, attached]).owner, owner);
  assert.equal(planReturn(terminal, [owner, { ...owner, pane: "p3" }, attached]).owner, null);
  assert.equal(planReturn({ ...terminal, labels: {} }, [owner, attached]), null);
});
