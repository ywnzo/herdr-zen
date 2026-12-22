import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const helper = fileURLToPath(new URL("files.py", import.meta.url));
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "zen-files-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = name => join(root, name);
  const git = (...args) => execFileSync("git", args, { cwd: root });
  const call = (op, path, extra = {}) => JSON.parse(execFileSync("python3", ["-I", "-c", `
import json, pathlib, runpy, sys
handle = runpy.run_path(sys.argv[1])["handle"]
try:
    print(json.dumps(handle(pathlib.Path.cwd(), json.load(sys.stdin))))
except ValueError as e:
    print(json.dumps(dict(error=str(e))))
`, helper], { cwd: root, input: JSON.stringify({ op, path, ...extra }) }));
  return { file, git, call };
}

test("non-Git navigation and atomic save preserve mode, reject stale and cross-file revisions", t => {
  const { file, call } = fixture(t);
  mkdirSync(file("src"));
  const path = "src/a b", text = "héllo\r\n";
  writeFileSync(file(path), text, { mode: 0o750 });
  writeFileSync(file("copy"), text);
  assert.deepEqual(call("browse").entries, [{ name: "src", directory: true }, { name: "copy", directory: false }]);
  assert.equal(call("browse", "src").entries[0].name, "a b");
  const before = statSync(file(path));
  const opened = call("open", path);
  assert.equal(opened.text, text);
  const edit = { revision: opened.revision, text: "new 🧡" };
  assert.ok(call("save", "copy", edit).error);
  const saved = call("save", path, edit);
  assert.ok(saved.ok);
  assert.notEqual(statSync(file(path)).ino, before.ino);
  assert.equal(statSync(file(path)).mode, before.mode);
  assert.equal(call("open", path).revision, saved.revision);
  assert.match(call("save", path, edit).error, /changed/i);
  assert.equal(readFileSync(file(path), "utf8"), edit.text);
  assert.ok(call("diff", path).error);
});

test("unsafe paths, aliases and secrets are hidden and errors never echo input", t => {
  const { file, call } = fixture(t);
  mkdirSync(file("dir"));
  mkdirSync(file(".git"));
  writeFileSync(file("dir/x"), "secret");
  symlinkSync("dir", file("alias"));
  symlinkSync("dir/x", file("link"));
  linkSync(file("dir/x"), file("hard"));
  const secrets = [".env.local", "id_ed25519", "a.PEM", ".npmrc", "credentials.json", "secrets.yaml"];
  for (const name of secrets) writeFileSync(file(name), "secret");
  assert.deepEqual(call("browse", "").entries.map(e => e.name), ["dir"]);
  for (const path of [...secrets, "../escape", "/etc/passwd", "dir/../x", ".git/config", "alias/x", "link", "hard", "a\n\x1b", "\ud800", null]) {
    assert.match(call("open", path).error, /^[a-zA-Z0-9 .;-]+$/);
  }
  assert.ok(call("browse", "alias").error);
  assert.ok(call("save", "link", { text: "x" }).error);
});

test("reject binary, non-UTF8 and oversized reads and writes", t => {
  const { file, call } = fixture(t);
  writeFileSync(file("a"), "ok");
  const { revision } = call("open", "a");
  for (const text of ["a\0b", "\u0001", "x".repeat(65537), "\ud800", null])
    assert.ok(call("save", "a", { revision, text }).error);
  assert.equal(readFileSync(file("a"), "utf8"), "ok");
  for (const bytes of [Buffer.from([255]), "a\0b", "x".repeat(65537)]) {
    writeFileSync(file("a"), bytes);
    assert.ok(call("open", "a").error);
  }
});

test("private keys remain unreadable under innocuous names and in Git history", t => {
  const { file, git, call } = fixture(t);
  git("init", "-q");
  writeFileSync(file("notes.txt"), "-----BEGIN OPENSSH PRIVATE KEY-----\nexample\n");
  assert.ok(call("open", "notes.txt").error);
  git("add", ".");
  git("-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-qm", "base");
  writeFileSync(file("notes.txt"), "removed");
  assert.ok(call("diff", "notes.txt").error);
});

test("only one concurrent save can publish the same revision", async t => {
  const { file, call } = fixture(t);
  writeFileSync(file("note"), "before");
  const { revision } = call("open", "note");
  const save = async text => (await promisify(execFile)("python3", ["-I", "-c", `
import pathlib, runpy, sys
handle = runpy.run_path(sys.argv[1])["handle"]
try:
    handle(pathlib.Path.cwd(), dict(op="save", path="note", revision=sys.argv[2], text=sys.argv[3]))
    print(sys.argv[3])
except ValueError:
    print("stale")
`, helper, revision, text], { cwd: file("") })).stdout.trim();
  const results = await Promise.all([save("first"), save("second")]);
  assert.deepEqual(results.sort(), [readFileSync(file("note"), "utf8"), "stale"]);
});

test("unborn Git history works and CR-only content cannot inflate the diff", t => {
  const { file, git, call } = fixture(t);
  git("init", "-q");
  writeFileSync(file("new"), "\r".repeat(40000));
  const { diff } = call("diff", "new");
  assert.match(diff, /^--- \/dev\/null/);
  assert.ok(diff.length < 50000);
});

test("literal Git diff covers staged, working, untracked and deleted files without drivers", t => {
  const { file, git, call } = fixture(t);
  git("init", "-q");
  writeFileSync(file("[x]"), "old\n");
  writeFileSync(file("x"), "unrelated\n");
  git("add", ".");
  git("-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-qm", "base");
  writeFileSync(file("[x]"), "staged\n");
  git("add", ".");
  git("config", "diff.external", "false");
  git("config", "core.fsmonitor", "false");
  assert.match(call("diff", "[x]").diff, /-old\n\+staged/);
  writeFileSync(file("[x]"), "working\n");
  assert.match(call("diff", "[x]").diff, /-old\n\+working/);
  rmSync(file("[x]"));
  assert.match(call("diff", "[x]").diff, /-old/);
  writeFileSync(file("--help"), "new");
  assert.match(call("diff", "--help").diff, /\+new/);
  symlinkSync("x", file("[x]"));
  assert.ok(call("diff", "[x]").error);
});
