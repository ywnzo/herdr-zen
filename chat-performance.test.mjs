import test from "node:test";
import assert from "node:assert/strict";
import { workLabel } from "./chat-skin/tool-summary.js";
import { rememberChat, takeChat } from "./chat-skin/chat-cache.js";

test("the summary counts calls, including nested calls, without counting reasoning", () => {
  const agent = { id: "agent", kind: "tool" };
  const thinking = { id: "reasoning", kind: "thinking" };
  assert.equal(workLabel([agent, thinking], new Map([[agent.id, [{ id: "child", kind: "tool" }]]])), "2 tools called");
  assert.equal(workLabel([agent], new Map()), "1 tool called");
  assert.equal(workLabel([thinking], new Map()), "0 tools called");
});

test("return paints recent history without reviving pending dialogs or claiming to be connected", () => {
  const items = Array.from({ length: 300 }, (_, id) => ({ id, kind: "user", text: "fixture" }));
  const state = { phase: "working", dialog: { id: "old" }, historyPending: false, editorText: "old draft", model: { id: "fixture" } };
  rememberChat("return-fixture", { items, state, loaded: true });
  const seed = takeChat("return-fixture");
  assert.equal(seed.items.length, 250);
  assert.equal(seed.items.at(-1), items.at(-1));
  assert.equal(seed.state.phase, "starting");
  assert.equal(seed.state.dialog, null);
  assert.equal(seed.state.editorText, null);
  assert.equal(seed.state.model, state.model);
  assert.equal(takeChat("return-fixture"), null);
});
