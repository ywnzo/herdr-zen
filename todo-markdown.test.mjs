import assert from "node:assert/strict";
import test from "node:test";
import { clipboardImport, fileBoard, patchTodo, importTodo } from "./mods/herdr-zen-todo/markdown.js";
import { emptyBoard, INBOX } from "./mods/herdr-zen-todo/model.js";
import { TodoFile, todoPath, todoFileSelection } from "./mods/herdr-zen-todo/file-session.js";
import { migrationPreview, migrateTodo } from "./mods/herdr-zen-todo/migration.js";

const sample = "# TODO\r\nNarrative stays.\r\n\r\n## Work\r\n* [ ] Review `notes`\r\n  - [ ] Nested (not a top-level task)\r\n\r\n```md\r\n## Fake\r\n- [x] Not a task\r\n```\r\n\r\n## Later\r\n- [X] Done";

test("agent-readable Markdown groups top-level checkboxes and ignores fenced examples", () => {
  const board = fileBoard(sample);
  assert.deepEqual(board.categories.map(group => group.text), ["Inbox", "Work", "Later"]);
  assert.deepEqual(board.tasks.map(task => [task.text, task.done]), [["Review `notes`", false], ["Done", true]]);
  assert.equal(patchTodo(sample, { type: "toggle-task", id: board.tasks[0].id }), sample.replace("* [ ] Review", "* [x] Review"));
});

test("editing and moving carry an indented continuation without rewriting surrounding Markdown", () => {
  const board = fileBoard(sample);
  const edited = patchTodo(sample, { type: "edit-task", id: board.tasks[0].id, category: board.categories[2].id, text: "Review **draft**" });
  assert.ok(edited.includes("Narrative stays.\r\n\r\n## Work\r\n\r\n```md\r\n## Fake\r\n- [x] Not a task\r\n```"));
  assert.ok(edited.includes("## Later\r\n- [X] Done\r\n* [ ] Review **draft**\r\n  - [ ] Nested (not a top-level task)"));
  assert.equal(fileBoard(edited).tasks.at(-1).category, fileBoard(edited).categories[2].id);
});

test("dragging reorders tasks and moves their original Markdown between categories", () => {
  const source = "# TODO\r\n\r\n## Work\r\n- [ ] First\r\n* [X] Second\r\n  This note moves with the task.\r\n\r\n## Later\r\n- [ ] Third\r\n";
  const board = fileBoard(source);
  const [first, second, third] = board.tasks;
  const reordered = patchTodo(source, { type: "move-task", id: second.id, target: first.id, side: "before" });
  assert.deepEqual(fileBoard(reordered).tasks.map(task => task.text), ["Second", "First", "Third"]);
  assert.ok(reordered.includes("* [X] Second\r\n  This note moves with the task.\r\n- [ ] First"));
  const moved = patchTodo(source, { type: "move-task", id: first.id, target: third.id, side: "after" });
  assert.ok(moved.endsWith("## Later\r\n- [ ] Third\r\n- [ ] First\r\n"));
  const toInbox = patchTodo(source, { type: "move-task", id: second.id, target: INBOX, side: "into" });
  const imported = fileBoard(toInbox).tasks[0];
  assert.deepEqual([imported.category, imported.done, ...imported.details], [INBOX, true, "This note moves with the task."]);
  assert.equal(patchTodo(source, { type: "move-task", id: first.id, target: second.id, side: "before" }), source);
  assert.equal(patchTodo(source, { type: "move-task", id: first.id, target: "missing", side: "into" }), null);
});

test("deleting a category moves its checklist to Inbox, retaining surrounding prose", () => {
  const source = "# TODO\n\n## Work\nContext **here**.\n\n- [x] Review\n\n## Later\n- [ ] Ship\n";
  const group = fileBoard(source).categories[1];
  const next = patchTodo(source, { type: "remove-category", id: group.id });
  assert.equal(fileBoard(next).tasks[0].category, INBOX);
  assert.ok(next.includes("Context **here**."));
  assert.ok(next.includes("## Later\n- [ ] Ship\n"));
});

test("adding to an empty file creates ordinary Markdown; invalid and stale IDs cannot change it", () => {
  const source = patchTodo(null, { type: "add-task", category: INBOX, text: "First" });
  assert.equal(fileBoard(source).tasks[0].text, "First");
  assert.match(source, /- \[ \] First/);
  assert.equal(patchTodo(source, { type: "toggle-task", id: "missing" }), null);
  assert.equal(patchTodo(source, { type: "add-category", text: "Inbox" }), null);
  assert.equal(patchTodo(source, { type: "add-category", text: "Bad\nHeading" }), null);
});

test("import is explicit and idempotent while retaining existing tasks", () => {
  const board = emptyBoard();
  board.tasks.push({ id: "legacy", text: "Already completed", category: INBOX, done: true });
  const source = "# TODO\n\n- [ ] Existing\n";
  const next = importTodo(source, board);
  assert.ok(next.includes("- [ ] Existing"));
  assert.ok(next.includes("- [x] Already completed"));
  assert.equal(importTodo(next, board), null);
  const existingInbox = "# Todo\n\n## Inbox\n- [ ] Existing";
  const merged = fileBoard(importTodo(existingInbox, board));
  assert.deepEqual(merged.categories.map(group => group.text), ["Inbox"]);
  assert.deepEqual(merged.tasks.map(task => task.text), ["Existing", "Already completed"]);
});

test("show task details and authored blank lines, without consuming neighboring headings", () => {
  const source = "## Work\r\n- [ ] First line\r\n  Extra detail goes here.\r\n\r\n  Second paragraph.\r\n  ## Later\r\n- [ ] Different task\r\n";
  const board = fileBoard(source);
  assert.deepEqual(board.categories.map(group => group.text), ["Inbox", "Work", "Later"]);
  assert.deepEqual(board.tasks[0].details, ["Extra detail goes here.", "", "Second paragraph."]);
  assert.deepEqual(board.tasks[1].details, []);
});

test("clear all removes the checklist and categories but keeps unrelated content", () => {
  const source = "# TODO\r\nKeep this note.\r\n\r\n- [ ] Unsorted\r\n## Work\r\n- [x] A task\r\n  Task detail\r\n## Empty\r\n\r\n## Reference\r\nKeep this paragraph and its heading.\r\n  <!--\r\n- [ ] Not a real task\r\n-->\r\n\r\n```md\r\n## Example\r\n- [ ] Sample only\r\n```\r\n";
  const next = patchTodo(source, { type: "clear-all" });
  const board = fileBoard(next);
  assert.deepEqual(board.tasks, []);
  assert.deepEqual(board.categories.map(group => group.text), ["Inbox"]);
  assert.equal(next, "# TODO\r\nKeep this note.\r\n\r\n\r\n### Reference\r\nKeep this paragraph and its heading.\r\n  <!--\r\n- [ ] Not a real task\r\n-->\r\n\r\n```md\r\n## Example\r\n- [ ] Sample only\r\n```\r\n");
  assert.equal(patchTodo(next, { type: "clear-all" }), next);
  assert.equal(patchTodo(null, { type: "clear-all" }), null);
});

test("clipboard import keeps both documents intact and puts imported loose tasks in Inbox", () => {
  const target = "# Destination\n\n## Work\n- [ ] Existing\n";
  const copied = "# Notes\r\n\r\n- [x] Completed\r\n  Context stays.\r\n\r\n## Ideas\r\n- [ ] New idea\r\n";
  const plan = clipboardImport(target, copied);
  assert.equal(plan.status, "ready");
  assert.ok(plan.text.startsWith(target));
  assert.ok(plan.text.endsWith(copied));
  const board = fileBoard(plan.text);
  assert.deepEqual(board.categories.map(group => group.text), ["Inbox", "Work", "Ideas"]);
  assert.deepEqual(board.tasks.map(task => [task.text, task.category === INBOX, task.done]), [
    ["Existing", false, false], ["Completed", true, true], ["New idea", false, false],
  ]);
  assert.equal(clipboardImport(null, copied).text, copied);
  assert.equal(clipboardImport(plan.text, copied).status, "duplicate");
});

test("clipboard import refuses empty, malformed, and oversized text before writing", () => {
  assert.equal(clipboardImport(null, " \r\n").status, "empty");
  assert.equal(clipboardImport(null, "```md\n- [ ] example").status, "unclosed");
  assert.equal(clipboardImport("<!-- existing comment", "- [ ] New").status, "unclosed");
  assert.equal(clipboardImport(null, "x\0y").status, "invalid");
  const header = "---\ntitle: Source\n---\n- [ ] New\n";
  assert.equal(clipboardImport(null, header).text, header);
  assert.equal(clipboardImport("# Destination\n", header).status, "front-matter");
  assert.equal(clipboardImport("x".repeat(249_995), "- [ ] New").status, "too-large");
});

test("tasks in comment blocks are not touched", () => {
  const source = "<!--\n## Hidden\n- [ ] Example\n-->\n- [ ] Visible\n";
  assert.deepEqual(fileBoard(source).tasks.map(task => task.text), ["Visible"]);
});

test("write uses the shown snapshot and reloads rather than overwriting when an agent edits", async () => {
  let disk = "- [ ] Agent task\n";
  const file = new TodoFile("/project/TODO.md", async () => disk, async (_path, next, expected) => {
    if (expected !== disk) throw new Error("stale");
    disk = next;
  });
  await file.refresh();
  const original = file.raw;
  assert.equal(await file.save(original, raw => raw.replace("[ ]", "[x]")), "saved");
  assert.match(disk, /\[x\]/);
  const before = file.raw;
  disk += "- [ ] Added by an agent\n";
  assert.equal(await file.save(before, raw => raw.replace("[x]", "[ ]")), "conflict");
  assert.equal(file.raw, disk);
  assert.match(disk, /\[x\] Agent task/);
});

test("migration appends once, keeps the old file, and rejects a stale preview", async () => {
  const old = "/wrong/TODO.md", next = "/project/TODO.md";
  const disk = { [old]: "# Source\n- [x] Done\n", [next]: "# Destination\n- [ ] Existing\n" };
  const read = async path => disk[path];
  const write = async (path, text, expected) => { if (disk[path] !== expected) throw Error("stale"); disk[path] = text; };
  const src = new TodoFile(old, read, write), dst = new TodoFile(next, read, write);
  await Promise.all([src.refresh(), dst.refresh()]);
  const stale = migrationPreview(src, dst);
  disk[next] += "- [ ] Agent edit\n";
  assert.equal(await migrateTodo(src, dst, stale), "conflict");
  assert.ok(!disk[next].includes("[x] Done"));
  assert.equal(await migrateTodo(src, dst, migrationPreview(src, dst)), "saved");
  assert.equal(disk[old], "# Source\n- [x] Done\n");
  assert.match(disk[next], /Agent edit/);
  assert.match(disk[next], /\[x\] Done/);
  const repeat = migrationPreview(src, dst);
  assert.equal(repeat.status, "duplicate");
  assert.equal(await migrateTodo(src, dst, repeat), "saved");
  assert.equal((disk[next].match(/\[x\] Done/g) ?? []).length, 1);
  assert.equal(migrationPreview(src, src).status, "same-file");
});

test("an explicit file choice is preserved exactly and only accepts a named TODO.md", () => {
  assert.equal(todoFileSelection("/work/Engineering/Field notes/TODO.md"), "/work/Engineering/Field notes/TODO.md");
  assert.equal(todoFileSelection("D:\\Work\\TODO.md"), "D:\\Work\\TODO.md");
  assert.equal(todoFileSelection("relative/TODO.md"), null);
  assert.equal(todoFileSelection("/work/TODO.md.bak"), null);
  assert.equal(todoFileSelection("/work/README.md"), null);
  assert.equal(todoFileSelection("/work\n/TODO.md"), null);
});

test("the binding uses an ancestor worktree root and rejects unrelated paths", () => {
  assert.equal(todoPath("/project/src", "/project"), "/project/TODO.md");
  assert.equal(todoPath("/project", null), "/project/TODO.md");
  assert.equal(todoPath("/project", "/elsewhere"), null);
  assert.equal(todoPath("/project-copy", "/project"), null);
  assert.equal(todoPath("relative", null), null);
  assert.equal(todoPath(null, null), null);
});
