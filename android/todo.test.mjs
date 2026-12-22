import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const bridge = fileURLToPath(new URL("bridge.py", import.meta.url));
function fixture(t, source) {
  const home = mkdtempSync(join(tmpdir(), "zen-todo-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, "project"), todo = join(root, "TODO.md");
  mkdirSync(join(root, "notes"), { recursive: true });
  writeFileSync(todo, source);
  function call(request = {}) {
    return JSON.parse(execFileSync("python3", ["-c", `
import json, os, runpy, sys
from pathlib import Path
bridge = runpy.run_path(sys.argv[1])
request = json.load(sys.stdin)
cwd = os.getcwd()
try:
    result = bridge['update' if 'op' in request else 'todo_snapshot'](Path('project'), request)
except (bridge['BridgeError'], OSError) as exc:
    result = {'error': str(exc)}
assert os.getcwd() == cwd
print(json.dumps(result))`, bridge], { cwd: home, input: JSON.stringify(request), env: { ...process.env, TMPDIR: home } }));
  }
  return { call, home, root, contents: () => readFileSync(todo, "utf8") };
}

test("real headings, including empty groups, and validated category creation", t => {
  const { call, contents } = fixture(t, "# TODO\n## Inbox\n- [ ] one\n```\n## ignored\n```\n## Work ##\n* [X] two\n## Later");
  const { categories, tasks, revision, todoPath } = call();
  assert.equal(todoPath, "TODO.md");
  assert.deepEqual(categories, ["Work", "Later"]);
  assert.deepEqual(tasks, [{ line: 3, text: "one", done: false }, { line: 8, text: "two", done: true, category: "Work" }]);
  for (const text of ["", "work", "Inbox", "bad\n## heading", "a".repeat(49), "Test ##"])
    assert.ok(call({ op: "category", revision, text }).error);
  assert.ok(call({ op: "category", revision, text: "Next" }).ok);
  assert.deepEqual(call().categories, ["Work", "Later", "Next"]);
  assert.match(contents(), /## Later\n\n## Next\n$/);
  assert.ok(call({ op: "category", revision, text: "Stale" }).error);
});

test("drop inserts whole blocks, preserves notes and supports empty groups and Inbox", t => {
  const { call, contents } = fixture(t, "# TODO\r\n+ [X] A\r\n  detail\r\nnotes\r\n## Work\r\n- [ ] B\r\n- [ ] C\r\n## Empty");
  function drop(line, text) {
    return call({ op: "drop", line, text, revision: call().revision });
  }
  for (const text of ["before:4", "after:42", "into:Missing", "bad"]) assert.ok(drop(2, text).error);
  assert.ok(drop(2, "after:7").ok);
  assert.equal(contents(), "# TODO\r\nnotes\r\n## Work\r\n- [ ] B\r\n- [ ] C\r\n+ [X] A\r\n  detail\r\n## Empty");
  assert.ok(drop(6, "before:4").ok);
  assert.ok(drop(4, "into:Empty").ok);
  assert.match(contents(), /## Empty\r\n\+ \[X\] A\r\n  detail/);
  assert.ok(drop(7, "into:").ok);
  assert.match(contents(), /^# TODO\r\n\+ \[X\] A\r\n  detail\r\nnotes/);
});

test("drop keeps paragraph details together without moving a neighboring Markdown block", t => {
  const block = "- [ ] A\n  detail\n\n  next paragraph\n";
  const comment = "  <!--\n## Hidden\n  -->\n";
  const { call, contents } = fixture(t, block + comment + "## Work\n- [ ] B\n");
  assert.ok(call({ op: "drop", line: 1, text: "into:Work", revision: call().revision }).ok);
  assert.equal(contents(), comment + "## Work\n- [ ] B\n" + block);
  assert.ok(call({ op: "drop", line: 6, text: "into:", revision: call().revision }).ok);
  assert.equal(contents(), block + comment + "## Work\n- [ ] B\n");
});

test("custom paths isolate revisions and reject traversal and symlinks for reads and updates", t => {
  const { call, home, root, contents } = fixture(t, "");
  const todoPath = "notes/TODO.md";
  const initial = call({ todoPath });
  assert.equal(initial.todoPath, todoPath);
  assert.ok(call({ todoPath, op: "add", text: "first", revision: initial.revision }).ok);
  assert.equal(readFileSync(join(root, todoPath), "utf8"), "# TODO\n- [ ] first\n\n");
  assert.match(call({ todoPath: "not-created/TODO.md" }).error, /existing project folder/);
  writeFileSync(join(root, todoPath), "");
  const revision = call({ todoPath }).revision;
  assert.notEqual(revision, call().revision);
  const add = { op: "add", text: "test", revision };
  assert.ok(call(add).error);
  assert.ok(call({ ...add, todoPath }).ok);
  assert.equal(call({ todoPath }).tasks[0].text, "test");
  symlinkSync(join(root, "notes"), join(root, "alias"));
  symlinkSync(home, join(root, "outside"));
  mkdirSync(join(root, "links"));
  symlinkSync(join(root, todoPath), join(root, "links/TODO.md"));
  for (const path of [null, "", "todo.md", "notTODO.md", "notes/../TODO.md", "../TODO.md", "notes//TODO.md", "alias/TODO.md", "outside/TODO.md", "links/TODO.md", join(root, todoPath)]) {
    assert.ok(call({ todoPath: path }).error, String(path));
    assert.ok(call({ ...add, todoPath: path }).error, String(path));
  }
  assert.equal(contents(), "");
});
