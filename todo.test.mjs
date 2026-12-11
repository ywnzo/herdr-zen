import assert from "node:assert/strict";
import test from "node:test";
import { changeBoard, emptyBoard, groups, INBOX, readBoard } from "./mods/herdr-zen-todo/model.js";
import { todoTarget, todoVisible } from "./mods/herdr-zen/todo-launch.js";

const act = (board, type, fields) => changeBoard(board, { type, ...fields });
const category = (board, id = "work", text = "Work") => act(board, "add-category", { id, text });
const task = (board, id, text, to = INBOX) => act(board, "add-task", { id, text, category: to });

test("tasks are editable, movable, and can be marked complete and reopened", () => {
  const board = task(category(emptyBoard()), "a", "  Check build  ");
  assert.deepEqual(board.tasks, [{ id: "a", text: "Check build", category: INBOX, done: false }]);
  const edited = act(board, "edit-task", { id: "a", text: "Ship build", category: "work" });
  const done = act(edited, "toggle-task", { id: "a" });
  assert.deepEqual(groups(done)[1].tasks, [{ id: "a", text: "Ship build", category: "work", done: true }]);
  assert.deepEqual(act(done, "toggle-task", { id: "a" }), edited);
  assert.deepEqual(act(done, "remove-task", { id: "a" }).tasks, []);
});

test("categories can collapse and rename; removing one moves its tasks to Inbox", () => {
  const board = task(category(emptyBoard()), "a", "Review", "work");
  const collapsed = act(board, "toggle-category", { id: "work" });
  const renamed = act(collapsed, "rename-category", { id: "work", text: "Review" });
  assert.deepEqual(groups(renamed)[1], { id: "work", text: "Review", collapsed: true, tasks: board.tasks });
  const removed = act(renamed, "remove-category", { id: "work" });
  assert.deepEqual(removed.tasks, [{ ...board.tasks[0], category: INBOX }]);
  assert.equal(act(removed, "remove-category", { id: INBOX }), removed);
});

test("invalid and duplicate changes preserve the original board; storage fails closed", () => {
  const board = category(task(emptyBoard(), "a", "Task"));
  assert.equal(category(board, "new", "work"), board);
  assert.equal(category(board, "new", "inbox"), board);
  assert.equal(task(board, "b", "  "), board);
  assert.equal(task(board, "a", "Different"), board);
  assert.equal(task(board, "b", "New", "missing"), board);
  assert.equal(task(board, "b", "x".repeat(281)), board);
  assert.equal(readBoard('{oops'), null);
  assert.equal(readBoard(JSON.stringify({ ...board, version: 2 })), null);
  assert.equal(readBoard(JSON.stringify({ ...board, tasks: [{ ...board.tasks[0], category: "missing" }] })), null);
  assert.deepEqual(readBoard(JSON.stringify(board)), board);
  assert.deepEqual(readBoard(null), emptyBoard());
  assert.deepEqual(readBoard(undefined), emptyBoard());
});

test("opening Todo reuses a pane only in the current project, otherwise splits the selected tab", () => {
  const space = { tabs: [{ id: "a", active: true }, { id: "b", active: false }] };
  const terminal = { pane: "t1", tab: "a", terminal: "t1" };
  const foreign = { pane: "outside", tab: "c", mod: "herdr-zen-todo" };
  assert.deepEqual(todoTarget(space, [terminal, foreign], "outside"), { anchor: "t1" });
  assert.deepEqual(todoTarget(space, [terminal, foreign, { pane: "todo", tab: "b", mod: "herdr-zen-todo" }], "t1"), { pane: "todo", tab: "b" });
  assert.equal(todoTarget(space, [foreign], null), null);
});

test("Todo toggle only closes a pane visible in the selected tab", () => {
  const space = { tabs: [{ id: "current", active: true }, { id: "other" }] };
  const todo = { pane: "todo", tab: "current", mod: "herdr-zen-todo" };
  assert.equal(todoVisible(space, [todo]), true);
  assert.equal(todoVisible(space, [{ ...todo, tab: "other" }]), false);
  assert.equal(todoVisible(space, [todo, { pane: "shell", tab: "current", zoomed: true }]), false);
  assert.equal(todoVisible(space, [{ ...todo, zoomed: true }]), true);
  assert.equal(todoVisible(space, []), false);
});
