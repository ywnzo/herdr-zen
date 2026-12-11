import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { emptyFolders, moveProject, saveFolder } from "./mods/herdr-zen/folders.js";
import { machineFolders, replaceMachineFolders } from "./mods/herdr-zen/machine-folders.js";
import { owningTodoProject, todoPinName } from "./mods/herdr-zen-todo/project.js";

test("remote projects can use a folder created on their own machine", () => {
  const tree = saveFolder(emptyFolders(), "parent", { name: "Work" }, null, "server");
  assert.deepEqual(tree.children["machine:server"], ["folder:parent"]);
  assert.deepEqual(tree.children.root, []);
  assert.equal(moveProject(tree, { id: "local", machine: null }, "parent"), tree);
  assert.deepEqual(moveProject(tree, { id: "server/a", machine: "server" }, "parent").children["folder:parent"], ["space:server/a"]);
});

test("the owning Core folder document survives different machine aliases without clobbering local folders", () => {
  let host = saveFolder(emptyFolders(), "same", { name: "Host", color: "ansi2" });
  host = saveFolder(host, "nested", { name: "Child", folded: true }, "same");
  host = moveProject(host, { id: "sp001", machine: null }, "nested");
  const document = machineFolders(host, null);
  let client = saveFolder(emptyFolders(), "same", { name: "Client" });
  client = replaceMachineFolders(client, "laptop", document);
  assert.equal(client.folders.same.name, "Client");
  assert.deepEqual(machineFolders(client, "laptop"), document);
  const remoteFolder = Object.keys(client.children).find(key => client.children[key].includes("space:laptop/sp001"));
  assert.ok(remoteFolder.startsWith("folder:"));
  const another = replaceMachineFolders(client, "different-alias", document);
  assert.deepEqual(machineFolders(another, "different-alias"), document);
  assert.deepEqual(machineFolders(another, "laptop"), document);
});

test("a remote Todo restores only in the active owning workspace", () => {
  const todo = { mod: "herdr-zen-todo", pane: "host/p1", tab: "host/tab1" };
  const remote = { id: "host/sp001", active: true, machine: "host", tabs: [{ id: todo.tab, active: true }] };
  const local = { id: "sp001", active: false, machine: null, tabs: [] };
  assert.equal(owningTodoProject("sp001", [local, remote], [todo]), remote);
  assert.equal(owningTodoProject("some-alias/sp001", [local, remote], [todo]), remote);
  assert.equal(owningTodoProject("wrong", [local, remote], [todo]), null);
  assert.equal(owningTodoProject("sp001", [local, { ...remote, active: false }], [todo]), null);
  assert.equal(todoPinName("sp001"), todoPinName("host/sp001"));
});

test("the remote Todo writer checks the exact snapshot and safely creates a missing file", { skip: process.platform === "win32" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "zen-remote-test-"));
  const script = fileURLToPath(new URL("./mods/herdr-zen/remote-todo.py", import.meta.url));
  const path = join(dir, "TODO.md");
  const write = (expected, text) => spawnSync("python3", [script], { env: { ...process.env, TMPDIR: dir }, input: JSON.stringify({ path, expected, text }) }).status;
  try {
    assert.equal(write(null, "# Todo\r\n- [ ] One\r\n"), 0);
    assert.equal(write(null, "unexpected"), 3);
    assert.equal(write("# Todo\r\n- [ ] One\r\n", "# Todo\r\n- [x] One\r\n"), 0);
    writeFileSync(path, "# Todo\r\n- [x] One\r\n- [ ] Agent edit\r\n");
    assert.equal(write("# Todo\r\n- [x] One\r\n", "stale"), 3);
    assert.match(readFileSync(path, "utf8"), /Agent edit/);
    const other = join(dir, "ordinary-file");
    writeFileSync(other, "leave alone");
    rmSync(path);
    symlinkSync(other, path);
    assert.equal(write("leave alone", "wrong file"), 2);
    assert.equal(readFileSync(other, "utf8"), "leave alone");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
