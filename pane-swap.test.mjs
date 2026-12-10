import test from "node:test";
import assert from "node:assert/strict";
import { showTerminal, showChat, parkedChats, replaceTerminalWithChat } from "./chat-skin/pane-swap.js";

const chat = { mod: "herdr-zen-chat", props: { chat: "c1", cwd: "/project" } };
function layout() {
  return { spaces: [{ tabs: [{ id: "tab", root: { children: [
    { type: "block", id: "p1", size: { px: 420 }, content: chat },
    { type: "block", id: "p2", content: { terminal: "shell" } },
  ] } }] }] };
}

test("replaces the chat's exact visible pane and restores the original split", () => {
  const d = layout();
  const panes = d.spaces[0].tabs[0].root.children;
  assert.equal(showTerminal(d, "p1", "c1", "t1", "placeholder"), true);
  assert.deepEqual(panes.filter(p => !p.hidden), [
    { type: "block", id: "p1", size: { px: 420 }, content: { terminal: "t1" } },
    { type: "block", id: "p2", content: { terminal: "shell" } },
  ]);
  assert.deepEqual(parkedChats(d), ["t1"]);
  assert.equal(showChat(d, "t1"), "p1");
  assert.deepEqual(d, layout());
});

test("does not overwrite a changed slot or a terminal already displayed elsewhere", () => {
  const d = layout();
  assert.equal(showTerminal(d, "p1", "other", "t1", "placeholder"), false);
  assert.equal(showTerminal(d, "p1", "c1", "shell", "placeholder"), false);
  assert.equal(showChat(d, "shell"), null);
  assert.deepEqual(d, layout());
});

test("restores the same slot if Herdr removes the exited terminal pane", () => {
  const d = layout();
  const panes = d.spaces[0].tabs[0].root.children;
  assert.equal(showTerminal(d, "p1", "c1", "t1", "placeholder"), true);
  panes.shift();
  assert.equal(showChat(d, "t1"), "p1");
  assert.deepEqual(d, layout());
});

test("returning from a legacy terminal keeps a sole-pane tab and its original pane ID", () => {
  const d = layout();
  const tab = d.spaces[0].tabs[0];
  tab.root.children = [{ id: "p1", type: "block", content: { terminal: "old" } }];
  assert.equal(replaceTerminalWithChat(d, "tab", "p1", "old", chat), "p1");
  assert.deepEqual(d.spaces[0].tabs, [tab]);
  assert.deepEqual(tab.root.children, [{ id: "p1", type: "block", content: chat }]);
});

test("reuses the chat beside a legacy terminal without changing the tab", () => {
  const d = layout();
  assert.equal(replaceTerminalWithChat(d, "tab", "p2", "shell", chat), "p1");
  assert.deepEqual(d.spaces[0].tabs[0].root.children, [
    { type: "block", id: "p1", size: { px: 420 }, content: chat },
  ]);
});

test("rejects stale targets and does not open a second copy in another tab", () => {
  const d = layout();
  d.spaces[0].tabs.push({ id: "other", root: { children: [
    { id: "p3", type: "block", content: { terminal: "other-tui" } },
  ] } });
  const original = JSON.stringify(d);
  assert.equal(replaceTerminalWithChat(d, "tab", "p2", "another-terminal", chat), null);
  assert.equal(replaceTerminalWithChat(d, "other", "p3", "other-tui", chat), null);
  assert.equal(JSON.stringify(d), original);
});
