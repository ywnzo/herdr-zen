import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { paneSelector } from "./chat-skin/switch-target.js";
import { workspaceToolSlots } from "./mods/herdr-zen-tabs/workspace-tool-slots.js";

test("the selector targets only the focused local agent or Zen Chat, with explicit directions", () => {
  const focus = {pane:"p1",terminal:"t1"};
  const pane = {pane:"p1",terminal:"t1"};
  const term = {address:"t1",state:"live",status:"idle",program:{key:"pi"}};
  const select = changes => paneSelector(focus,[pane],[{...term,...changes}]);
  assert.equal(select({}).command,"herdr-zen-chat-switch.continue:t1");
  assert.equal(select({status:"working"}).command,null);
  assert.equal(select({status:"blocked"}).command,null);
  assert.equal(select({labels:{"herdr-chat.zen-tui":"c-test"}}).command,"herdr-zen-chat-switch.return:t1");
  assert.equal(select({program:{key:"fish"}}),null);
  assert.equal(select({parent:"t2"}),null);
  assert.equal(select({labels:{"herdr-chat.tui":"other"}}),null);
  assert.equal(paneSelector({pane:"p1"},[{pane:"p1",mod:"herdr-zen-chat"}],[]).command,"herdr-zen-chat.zen-terminal:p1");
  assert.equal(paneSelector({pane:"p1",terminal:"host/t1"},[{...pane,terminal:"host/t1"}],[{...term,address:"host/t1"}]),null);
});

test("each split targets its own pane regardless of keyboard focus", () => {
  const splits = [{pane:"p1",terminal:"t1",focused:true},{pane:"p2",mod:"herdr-zen-chat"}];
  const agents = [{address:"t1",state:"live",status:"idle",app:"codex"}];
  assert.equal(paneSelector({pane:"p2"},splits,agents).command,"herdr-zen-chat.zen-terminal:p2");
  assert.equal(paneSelector({pane:"p1"},splits,agents).command,"herdr-zen-chat-switch.continue:t1");
  assert.equal(paneSelector({pane:"gone"},splits,agents),null);
});

test("idle visibility stays in the project menu without an extra sidebar row", () => {
  const sidebar = readFileSync(new URL("./mods/herdr-zen/main.js", import.meta.url), "utf8");
  assert.match(sidebar, /"Hide idle sessions" : "Show idle sessions"/);
  assert.doesNotMatch(sidebar, /zen-toggle-idle/);
});

test("Zen Chat exposes thinking right after model, without a second visible switch", () => {
  const footer = readFileSync(new URL("./chat-skin/zen-chrome.js", import.meta.url), "utf8");
  assert.match(footer, /Button\.new\("chip-model"\)[\s\S]*?\.when\(.*thinkingLevels.*[\s\S]*?Button\.new\("chip-thinking"\)[\s\S]*?view\.control\("chip:thinking"/);
  assert.match(footer, /\.tooltip\(context\)\.child\(ring\(percent, t\)\)/);
  assert.doesNotMatch(footer, /Button\.new\("zen-chat-terminal"\)/);
});

test("Sidebar and Focus both load the native switch command and shortcut", () => {
  const json = file => JSON.parse(readFileSync(new URL(file,import.meta.url)));
  for (const layout of ["herdr-zen","herdr-zen-focus"]) {
    assert.equal(json("./keys.json")["layout:"+layout]["ctrl-alt-enter"],"herdr-zen-chat-switch.toggle");
    assert.match(JSON.stringify(json("./layouts/"+layout+".json")), /"mod":"herdr-zen-pane"/);
    assert.ok(json("./layouts/"+layout+".json").floating.some(item=>item.content.mod==="herdr-zen-chat-switch"));
  }
});

test("the workspace toolbar keeps Files, Changes, then Todo in either size", () => {
  assert.deepEqual(workspaceToolSlots(["changes", "files"], 90, false), {
    ids: ["files", "changes", "todo"], width: 90, size: 28, gap: 3,
  });
  assert.deepEqual(workspaceToolSlots(["files", "changes"], 68, true), {
    ids: ["files", "changes", "todo"], width: 68, size: 22, gap: 1,
  });
});

test("the toolbar honors panel settings and keeps Todo available in tight space", () => {
  assert.deepEqual(workspaceToolSlots(["changes"], 59, false).ids, ["changes", "todo"]);
  assert.deepEqual(workspaceToolSlots(["files", "changes"], 40, false).ids, ["todo"]);
  assert.deepEqual(workspaceToolSlots([], 28, false).ids, ["todo"]);
  assert.deepEqual(workspaceToolSlots([], 27, false).ids, []);
});
