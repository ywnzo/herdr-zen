import assert from "node:assert/strict";
import test from "node:test";
import { fieldRows } from "./mods/herdr-zen-todo/field-rows.js";
import { fileBoard } from "./mods/herdr-zen-todo/markdown.js";

const raw = "# TODO\n- [ ] Inbox task\n\n## Work\n- [ ] Pending\n- [x] Finished\n";
const board = fileBoard(raw, label => label === "Work");
const work = board.categories[1].id;
const names = rows => rows.map(row => row.kind === "category" ? row.group.text : row.kind);

test("adding a task reveals the destination group and places an editor after its open tasks", () => {
  const form = { type: "add-task", category: work, expected: raw };
  assert.deepEqual(names(fieldRows(board, raw, form, false)), ["Inbox", "task", "Work", "task", "editor", "completed"]);
  assert.equal(fieldRows(board, raw, form, false).find(row => row.kind === "editor").form, form);
});

test("a new category is edited inline after the groups and before completed tasks", () => {
  const form = { type: "add-category", expected: null };
  assert.deepEqual(names(fieldRows(board, raw, form, true)), ["Inbox", "task", "Work", "editor", "completed", "task"]);
});

test("editing replaces only the matching row and never follows a stale Markdown offset", () => {
  const open = fileBoard(raw);
  const form = { type: "edit-task", id: open.tasks[1].id, category: work, expected: raw };
  assert.deepEqual(names(fieldRows(open, raw, form, false)), ["Inbox", "task", "Work", "editor", "completed"]);
  const next = `# Changed\n${raw}`;
  const rows = fieldRows(fileBoard(next), next, form, false);
  assert.deepEqual(names(rows), ["Inbox", "task", "Work", "task", "completed", "editor"]);
  assert.equal(rows.at(-1).stale, true);
});
