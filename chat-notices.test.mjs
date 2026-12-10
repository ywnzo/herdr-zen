import test from "node:test";
import assert from "node:assert/strict";
import { noticeKey } from "./chat-skin/notice-key.js";

test("compaction notices from reloaded history use the same key", () => {
  const notice = { kind: "notice", level: "info", source: "compaction", text: "Compacted the conversation." };
  assert.ok(noticeKey(notice));
  assert.equal(noticeKey({ ...notice, id: "history" }), noticeKey({ ...notice, id: "previous" }));
  assert.notEqual(noticeKey(notice), noticeKey({ ...notice, text: "Compacted the conversation: 80k → 10k." }));
});

test("preserves ordinary messages and compaction failures", () => {
  assert.equal(noticeKey({ kind: "user", source: "compaction", text: "Compacted the conversation." }), null);
  assert.equal(noticeKey({ kind: "notice", source: "compaction", level: "error", text: "Compaction failed." }), null);
  assert.equal(noticeKey({ kind: "notice", source: "host", level: "info", text: "Resumed." }), null);
});
