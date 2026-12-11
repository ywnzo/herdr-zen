import assert from "node:assert/strict";
import test from "node:test";
import { workspaceToolSlots } from "./mods/herdr-zen-tabs/workspace-tool-slots.js";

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
