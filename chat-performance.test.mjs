import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { rememberChat, takeChat } from "./chat-skin/chat-cache.js";

const stock = join(homedir(), ".config/herdr-app/mods/chat");
test("live and replayed chat group adjacent calls between messages in event order", { skip: !existsSync(stock) }, async t => {
  const dir = mkdtempSync(join(tmpdir(), "zen-timeline-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dest = join(dir, "herdr-zen-chat");
  execFileSync("python3", ["chat-skin/build.py", stock, dest]);
  const { buildRows, defaultOpen, groupCards } = await import(pathToFileURL(join(dest, "rows.js")));
  const items = ["user", "assistant", "tool", "assistant", "tool", "tool", "assistant"]
    .map((kind, i) => ({ kind, id: String(i), text: "entry " + i }));
  items.splice(5, 0, { id: "child", parent: "4", kind: "tool" });
  const live = buildRows(items.slice(0, -1), { phase: "working" });
  assert.deepEqual(live.map(r => r.id), ["0", "1", "2", "3", "g-4", "activity"]);
  const replay = buildRows(items, { phase: "idle" });
  assert.deepEqual(replay.map(r => r.id), ["0", "1", "2", "3", "g-4", "6"]);
  const block = replay[4];
  assert.equal(defaultOpen(block), false);
  assert.deepEqual(groupCards(block, false, replay.children), []);
  assert.deepEqual(groupCards(block, true, replay.children).map(it => it.id), ["4", "5"]);
  const two = buildRows([...items.slice(0, 3), { kind: "tool", id: "extra" }, ...items.slice(3)], { phase: "idle" });
  assert.deepEqual(two.map(r => r.id), ["0", "1", "g-2", "3", "g-4", "6"]);
  assert.equal(replay.children.get("4")[0].id, "child");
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
