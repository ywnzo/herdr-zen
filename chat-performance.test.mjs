import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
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
  const dialogs = readFileSync(join(dest, "dialogs.js"), "utf8");
  const main = readFileSync(join(dest, "main.js"), "utf8");
  assert.ok(!main.includes("sweepOrphans("), "a chat view must not reap other hosts");
  if (existsSync(join(dest, "herdr-chat-host/main.js"))) {
    assert.ok(readFileSync(join(dest, "connection.js"), "utf8").includes("herdr-chat.role=zen-host"));
    assert.ok(readFileSync(join(dest, "herdr-chat-host/main.js"), "utf8").includes('["host", "zen-host"].includes(me.labels'));
  }
  const Card = Function(dialogs.slice(dialogs.indexOf("export class DialogCard")).replace("export class", "return class"))();
  const ask = Function("return ({" + main.slice(main.indexOf("  askAction(a, d, cx) {")).split("\n  }")[0] + "\n}}).askAction")();
  const dialog = Object.assign(Object.create(Card.prototype), { sel: 0, value: () => "not safe" });
  const choices = [{ kind: "allow", id: "yes" }, { kind: "deny", id: "no" }];
  let answer;
  const act = key => ask.call({ dialog, answer: (_, value) => { answer = value; } },
    "herdrchat_" + key, { method: "permission", choices }, {});
  act("down");
  act("enter");
  assert.deepEqual(answer, { choice: "no", message: "not safe" });
  act("up");
  act("enter");
  assert.deepEqual(answer, { choice: "yes" });
  act("escape");
  assert.equal(answer.choice, "no");
  assert.match(dialogs, /border_color\(i === this.sel \? t.accent : allow/);
  assert.match(dialogs, /const args = tl && tl.args.*\n.*overflow_y_scroll\(\).*child\(tl.args\)/);
  const items = ["user", "assistant", "tool", "assistant", "tool", "tool", "assistant"]
    .map((kind, i) => ({ kind, id: String(i), text: "entry " + i }));
  items.splice(5, 0, { id: "child", parent: "4", kind: "tool" });
  const live = buildRows(items.slice(0, -1), { phase: "working" });
  assert.deepEqual(live.map(r => r.id), ["0", "1", "2", "3", "g-4", "activity"]);
  const replay = buildRows(items, { phase: "idle" });
  assert.deepEqual(replay.map(r => r.id), ["0", "1", "2", "3", "g-4", "6"]);
  const block = replay[4];
  assert.equal(defaultOpen(block), false);
  const { groupSummary } = await import(pathToFileURL(join(dest, "rows.js")));
  for (const status of ["error", "declined"]) {
    const mixed = buildRows([{ kind: "tool", id: "a", status }, { kind: "thinking", id: "b" },
      { kind: "tool", id: "c", status: "running" }], { phase: "working" })[0];
    assert.equal(defaultOpen(mixed), false);
    assert.equal(groupSummary(mixed.items)[status === "error" ? "failed" : "declined"], true);
    assert.deepEqual(groupCards(mixed, false, new Map()), []);
    assert.deepEqual(groupCards(mixed, true, new Map()).map(x => x.id), ["a", "b", "c"]);
  }
  assert.deepEqual(groupCards(block, false, replay.children), []);
  assert.deepEqual(groupCards(block, true, replay.children).map(it => it.id), ["4", "5"]);
  const two = buildRows([...items.slice(0, 3), { kind: "tool", id: "extra" }, ...items.slice(3)], { phase: "idle" });
  assert.deepEqual(two.map(r => r.id), ["0", "1", "g-2", "3", "g-4", "6"]);
  assert.equal(replay.children.get("4")[0].id, "child");
  items[3].model = "test";
  items[5].kind = "user";
  items[7].model = "test";
  const nested = buildRows(items, { phase: "idle" });
  assert.deepEqual(nested.map(r => r.id), ["0", "1", "2", "3", "g-4", "6"]);
  assert.ok(nested.at(-1).footer);
});

test("cached subagent runs retain their ancestors within the item limit", () => {
  const items = [{ id: "agent" }, { id: "inner", parent: "agent" },
    ...Array.from({ length: 300 }, (_, id) => ({ id: String(id), parent: "inner" }))];
  rememberChat("nested", { loaded: true, items, state: {} });
  const seed = takeChat("nested");
  assert.ok(seed.items.length <= 250);
  assert.deepEqual(seed.items.slice(0, 2), items.slice(0, 2));
  assert.equal(seed.items.at(-1), items.at(-1));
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
