import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const helper = fileURLToPath(new URL("files.py", import.meta.url));
function fixture(t, testRemote = "", home = process.env.HOME) {
  const root = mkdtempSync(join(tmpdir(), "zen-files-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = name => join(root, name);
  const git = (...args) => execFileSync("git", args, { cwd: root });
  const call = (op, path, extra = {}) => JSON.parse(execFileSync("python3", ["-I", "-c", `
import json, pathlib, runpy, sys
handle = runpy.run_path(sys.argv[1])["handle"]
if sys.argv[2]:
    # Substitute only the transport, keeping real Git refspecs and merge behavior.
    import subprocess
    popen = subprocess.Popen
    def offline(command, **kwargs):
        env = kwargs["env"]
        if env["GIT_ALLOW_PROTOCOL"]:
            assert env["GIT_TERMINAL_PROMPT"] == "0"
            env["GIT_ALLOW_PROTOCOL"] = "file"
            command[command.index("origin")] = sys.argv[2]
        return popen(command, **kwargs)
    subprocess.Popen = offline
try:
    print(json.dumps(handle(pathlib.Path.cwd(), json.load(sys.stdin))))
except ValueError as e:
    print(json.dumps(dict(error=str(e))))
`, helper, testRemote], { cwd: root, env: { ...process.env, HOME: home }, input: JSON.stringify({ op, path, ...extra }) }));
  const preview = (action, path = "") => call("git", path, { action, preview: true });
  const apply = (action, path = "", extra = {}) => call("git", path, {
    action, confirm: true, revision: preview(action, path).revision, ...extra,
  });
  return { file, git, call, preview, apply };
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

test("confirmed file mutations require safe names, no overwrite and current revisions", t => {
  const { call, file } = fixture(t);
  mkdirSync(file("src"));
  symlinkSync("src", file("alias"));
  const confirm = true;
  for (const path of ["alias/a", "../x", ".git/config", "src/token.txt"])
    assert.ok(call("create", path, { confirm }).error);
  assert.ok(call("create", "src/a").error);
  assert.ok(call("create", "src/a", { confirm }).ok);
  const { revision } = call("open", "src/a");
  writeFileSync(file("src/b"), "keep");
  for (const name of ["b", "../new", ".env", "id_rsa"])
    assert.ok(call("rename", "src/a", { confirm, revision, name }).error);
  assert.ok(call("rename", "src/a", { revision, name: "c" }).error);
  writeFileSync(file("src/a"), "edited");
  assert.ok(call("create", "src/a", { confirm }).error);
  assert.ok(call("rename", "src/a", { confirm, revision, name: "c" }).error);
  assert.ok(call("deleteFile", "src/a", { confirm, revision }).error);
  const current = call("open", "src/a").revision;
  assert.ok(call("rename", "src/a", { confirm, revision: current, name: "c" }).ok);
  assert.ok(call("open", "src/a").error);
  assert.equal(call("open", "src/c").text, "edited");
  const renamed = call("open", "src/c").revision;
  assert.ok(call("deleteFile", "src/c", { revision: renamed }).error);
  assert.ok(call("deleteFile", "src/c", { confirm, revision: renamed }).ok);
  assert.ok(call("open", "src/c").error);
  assert.equal(readFileSync(file("src/b"), "utf8"), "keep");
});

test("literal stage, unstage, commit and deletion guard the worktree and index without hooks", t => {
  const { git, file, call, preview, apply } = fixture(t);
  git("init", "-q", "-b", "main");
  git("config", "user.name", "test");
  git("config", "user.email", "test@example.com");
  writeFileSync(file(".git/hooks/pre-commit"), "#!/bin/sh\ntouch ran; exit 1\n", { mode: 0o755 });
  const path = "[x]";
  writeFileSync(file(path), "one");
  writeFileSync(file("x"), "other");
  const { revision } = preview("stage", path);
  assert.ok(revision);
  assert.ok(call("git", path, { action: "stage", revision }).error);
  assert.ok(apply("stage", path, { revision: "" }).error);
  const fileRevision = call("diff", path).revision;
  assert.equal(fileRevision, call("open", path).revision);
  writeFileSync(file(path), "two");
  assert.ok(call("git", path, { action: "stage", preview: true, fileRevision }).error);
  assert.ok(apply("stage", path, { revision }).error);
  assert.equal(git("ls-files").length, 0);
  assert.ok(apply("stage", path).ok);
  assert.equal(git("ls-files").toString(), "[x]\n");
  const stale = preview("commit");
  assert.match(stale.summary, /\[x\]/);
  assert.ok(apply("unstage", path).ok);
  assert.equal(git("ls-files").length, 0);
  assert.equal(call("open", path).text, "two");
  assert.ok(apply("stage", "x").ok);
  assert.ok(apply("commit", "", { message: "old", revision: stale.revision }).error);
  assert.ok(apply("commit", "", { message: " " }).error);
  assert.ok(apply("commit", "", { message: "-m literal" }).ok);
  assert.equal(git("log", "-1", "--format=%s").toString().trim(), "-m literal");
  assert.ok(call("open", "ran").error);
  rmSync(file("x"));
  assert.ok(apply("stage", "x").ok);
  assert.equal(git("ls-files").length, 0);
  assert.ok(apply("unstage", "x").ok);
  assert.equal(git("show", ":x").toString(), "other");
  assert.ok(call("open", "x").error);
});

test("Git rejects arbitrary actions, ignored, private and linked files and unsafe remotes", t => {
  const { git, file, call, preview, apply } = fixture(t);
  git("init", "-q", "-b", "main");
  writeFileSync(file(".gitignore"), "ignored\n");
  writeFileSync(file("ignored"), "hidden");
  writeFileSync(file("credentials.json"), "hidden");
  symlinkSync("credentials.json", file("link"));
  for (const path of ["ignored", "credentials.json", "link", ".git/config", "../x"])
    assert.ok(apply("stage", path).error);
  assert.ok(apply("reset", "--hard").error);
  rmSync(file("link"));
  git("add", "credentials.json");
  assert.ok(preview("commit").error);
  git("-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-qm", "base");
  rmSync(file("ignored"));
  rmSync(file(".gitignore"));
  git("remote", "add", "origin", "ext::touch ran");
  for (const action of ["push", "pull"]) assert.ok(apply(action).error);
  git("remote", "set-url", "origin", "git@example.org:org/project.git");
  for (const action of ["push", "pull"]) {
    const { revision, summary, error } = preview(action);
    assert.ok(revision, error);
    assert.match(summary, /main/);
    assert.ok(call("git", "", { action, revision }).error);
    assert.ok(apply(action, "", { revision: "stale" }).error);
  }
  writeFileSync(file(".gitattributes"), "* filter=bad\n");
  git("config", "filter.bad.clean", "touch ran; cat");
  writeFileSync(file("normal"), "normal");
  apply("stage", "normal");
  assert.ok(preview("pull").error);
  assert.ok(call("open", "ran").error);
});

test("commit uses host identity without loading host hooks or signing configuration", t => {
  const home = fixture(t);
  writeFileSync(home.file(".gitconfig"), "[user]\nname = Host Tester\nemail = host@example.org\n[commit]\ngpgSign = true\n");
  const { git, file, apply } = fixture(t, "", home.file(""));
  git("init", "-q");
  writeFileSync(file("a"), "hello");
  git("add", "a");
  assert.deepEqual(apply("commit", "", { message: "first" }), { ok: true });
  assert.equal(git("log", "-1", "--format=%an <%ae>").toString().trim(), "Host Tester <host@example.org>");
});

test("push publishes only the current branch; pull fast-forwards and refuses divergence", t => {
  const remote = fixture(t);
  remote.git("init", "--bare", "-q", "-b", "main");
  const { git, file, apply, preview } = fixture(t, remote.file(""));
  git("init", "-q", "-b", "main");
  git("config", "user.name", "test");
  git("config", "user.email", "test@example.com");
  git("remote", "add", "origin", "git@example.org:org/project.git");
  function commit(text) {
    writeFileSync(file("note"), text);
    git("add", "note");
    git("commit", "-qm", text);
  }
  commit("base");
  git("branch", "keep-local");
  assert.deepEqual(apply("push"), { ok: true });
  assert.equal(remote.git("branch", "--format=%(refname:short)").toString().trim(), "main");
  commit("next");
  assert.deepEqual(apply("push"), { ok: true });
  git("reset", "-q", "--hard", "keep-local");
  assert.deepEqual(apply("pull"), { ok: true });
  assert.equal(readFileSync(file("note"), "utf8"), "next");
  git("reset", "-q", "--hard", "keep-local");
  commit("diverged");
  assert.ok(apply("pull").error);
  assert.ok(apply("push").error);
  assert.equal(readFileSync(file("note"), "utf8"), "diverged");
  assert.equal(remote.git("show", "main:note").toString(), "next");
  writeFileSync(file("note"), "dirty");
  assert.ok(preview("pull").error);
});
