import test from "node:test";
import assert from "node:assert/strict";
import { saveDraft, restoreDraft } from "./chat-skin/drafts.js";
import { finishReturn } from "./chat-skin/switch-target.js";
import { visibleReply } from "./mods/herdr-zen-mode/reply-metadata.js";

test("drafts survive a reload, stay isolated, and clear only on successful restoration", () => {
  const values = new Map();
  const storage = { getItem: k => values.get(k), setItem: (k,v) => values.set(k,v), removeItem: k => values.delete(k) };
  const images = [{ path: "/tmp/example.png", size: 12 }];
  saveDraft(storage, "a", "unsent", images);
  restoreDraft(storage, "b", () => assert.fail());
  assert.throws(() => restoreDraft(storage, "a", () => { throw Error("not ready"); }));
  restoreDraft(storage, "a", (text, refs) => {
    assert.equal(text, "unsent");
    assert.deepEqual(refs, images);
  });
  assert.equal(values.size, 0);
  saveDraft(storage, "a", "old", []);
  saveDraft(storage, "a", "", []);
  assert.equal(values.size, 0);
});

test("failed terminal cleanup retries only for idle, detached, linked terminals", async () => {
  const pending = new Map([["t1", { retryAt: 0 }]]);
  let calls = 0;
  const kill = async () => ({ code: ++calls === 1 ? 1 : 0 });
  const plan = { ready: true, owner: {}, pane: null };
  await assert.rejects(finishReturn(pending, "t1", plan, kill, 1));
  assert.ok(pending.has("t1"));
  await finishReturn(pending, "t1", plan, kill, 500);
  await finishReturn(pending, "t1", { ...plan, ready: false }, kill, 10000);
  await finishReturn(pending, "t1", { ...plan, pane: {} }, kill, 10000);
  assert.equal(calls, 1);
  await finishReturn(pending, "t1", plan, kill, 10000);
  assert.equal(calls, 2);
  assert.equal(pending.size, 0);
});

test("assistant text and retained markdown agree without stripping literal code", () => {
  const text = "answer\n<oai-mem-citation>\nhidden\n</oai-mem-citation>";
  const code = { type: "code", code: text };
  const reply = { kind: "assistant", text, blocks: [code, { type: "markdown", text }] };
  const clean = visibleReply(reply);
  assert.equal(clean.text, "answer");
  assert.equal(clean.blocks[1].text, "answer");
  assert.equal(clean.blocks[0], code);
  assert.equal(reply.text, text);
  assert.equal(visibleReply({ ...reply, kind: "user" }).text, text);
  const split = visibleReply({ ...reply, blocks: text.split("hidden").map(text => ({ type: "markdown", text })) });
  assert.equal(split.blocks, undefined);
  assert.equal(split.text, "answer");
});
