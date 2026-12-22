import assert from "node:assert/strict";
import test from "node:test";
import { createdFolderProject, folderMachine, placeNewFolderProject } from "./mods/herdr-zen/folder-project.js";
import { deviceSections, folderRows, saveFolder, deleteFolder, moveProject, foldersFor, projectPosition, reorderProject, dropProject, projectUndo, undoProjectMove } from "./mods/herdr-zen/folders.js";

const tree = {
  version: 1,
  folders: { local: {name:"Local"}, remote: {name:"Remote"} },
  machines: {},
  children: {root:["folder:local","machine:server"], "folder:local":["space:a"],
    "machine:server":["folder:remote"], "folder:remote":["space:server/b"]},
};
const projects = [
  {space:{id:"a",machine:null}}, {space:{id:"server/b",machine:"server"}}, {space:{id:"c",machine:null}},
];

test("a folder project is matched by its temporary tab and machine, not by changed focus", () => {
  const marker = "Opening test project";
  const matching = { id: "server/new", machine: "server", tabs: [{ id: "marked", name: marker }] };
  const spaces = [
    { id: "unrelated", machine: "server", active: true, tabs: [{ id: "normal", name: "Terminal" }] },
    { ...matching, id: "wrong-machine", machine: null }, matching,
  ];
  assert.deepEqual(createdFolderProject(spaces, new Set(), "server", marker), { space: matching, tab: "marked" });
  assert.equal(createdFolderProject(spaces, new Set(["server/new"]), "server", marker), null);
  assert.equal(createdFolderProject([...spaces, { ...matching, id: "server/ambiguous" }], new Set(), "server", marker), null);
});

test("adding to a nested folder opens its ancestors without touching other projects or machines", () => {
  const folded = saveFolder(saveFolder(tree, "remote", { folded: true }), "child", { name: "Child", folded: true }, "remote");
  const space = { id: "server/new", machine: "server" };
  assert.equal(folderMachine(folded, "child"), "server");
  assert.equal(folderMachine(folded, "local"), null);
  assert.equal(folderMachine(folded, "missing"), undefined);
  const next = placeNewFolderProject(folded, space, "child");
  assert.deepEqual(next.children["folder:child"], ["space:server/new"]);
  assert.deepEqual(next.children["folder:local"], ["space:a"]);
  assert.equal(next.folders.child.folded, false);
  assert.equal(next.folders.remote.folded, false);
  assert.equal(placeNewFolderProject(folded, { id: "wrong", machine: null }, "child"), folded);
});

test("device sections keep loose projects and folded folders on their own machines", () => {
  const devices = [{ name: null }, { name: "server" }, { name: "lab" }];
  const mixed = [{ space: { id: "lab/a", machine: "lab" } }, ...projects];
  const grouped = narrow => deviceSections(saveFolder(tree, "remote", { folded: true }), mixed, devices, narrow)
    .map(({ machine, rows }) => [machine, rows.map(row => row.key)]);
  assert.deepEqual(grouped(false), [[null, ["folder:local","space:a","space:c"]], ["server", ["folder:remote"]], ["lab", ["space:lab/a"]]]);
  assert.deepEqual(grouped(true), [[null, ["space:a","space:c"]], ["server", ["space:server/b"]], ["lab", ["space:lab/a"]]]);
  assert.deepEqual(deviceSections(tree, [], devices, false).map(s => s.machine), [null, "server", "lab"]);
});

test("collapsing a device hides its entire tree without changing folder state or other devices", () => {
  const devices = [{ name: null }, { name: "server" }];
  for (const narrow of [false, true]) {
    const [local, remote] = deviceSections(tree, projects, devices, narrow, ["server"]);
    assert.equal(remote.collapsed, true);
    assert.deepEqual(remote.rows, []);
    assert.ok(local.rows.length);
    const [closed, open] = deviceSections(tree, projects, devices, narrow, [null]);
    assert.deepEqual(closed.rows, []);
    assert.equal(open.collapsed, false);
    assert.deepEqual(open.rows.map(row => row.key), narrow ? ["space:server/b"] : ["folder:remote", "space:server/b"]);
  }
});

test("device headings accept drops only from their own projects", () => {
  const spaces = projects.map(p => p.space);
  assert.equal(dropProject(tree, spaces, "a", "device:server", "into"), tree);
  assert.equal(dropProject(tree, spaces, "server/b", "device:", "into"), tree);
  assert.ok(dropProject(tree, spaces, "server/b", "device:server", "into").children["machine:server"].includes("space:server/b"));
});

test("shares nested folders and keeps every live workspace reachable", () => {
  const keys = folderRows(tree, projects).map(row => [row.key,row.depth]);
  assert.deepEqual(keys,[["folder:local",0],["space:a",1],["folder:remote",0],["space:server/b",1],["space:c",0]]);
  const folded = saveFolder(tree,"local",{folded:true});
  assert.deepEqual(folderRows(folded, projects).map(row=>row.key),["folder:local","folder:remote","space:server/b","space:c"]);
});

test("reorders projects within a folder and materializes unlisted workspace order", () => {
  const spaces = [...projects.map(project => project.space), {id:"d",machine:null}];
  const local = moveProject(tree, spaces[2], "local");
  assert.deepEqual(projectPosition(local, spaces, spaces[2]), { index: 1, count: 2 });
  const reordered = reorderProject(local, spaces, spaces[2], -1);
  assert.deepEqual(reordered.children["folder:local"], ["space:c", "space:a"]);
  const root = reorderProject(tree, spaces, spaces[3], -1);
  assert.deepEqual(root.children.root, ["folder:local", "machine:server", "space:d", "space:c"]);
  assert.deepEqual(root.children["folder:remote"], tree.children["folder:remote"]);
});

test("creates and edits folders without losing the folder's children", () => {
  const newTree = saveFolder(tree,"new",{name:"Next",color:"ansi4"});
  assert.ok(newTree.children.root.includes("folder:new"));
  assert.deepEqual(tree.children.root,["folder:local","machine:server"]);
  assert.deepEqual(saveFolder(tree,"local",{name:"Lab",color:"ansi5"}).children["folder:local"],["space:a"]);
});

test("creates a subfolder under its parent and promotes its contents on deletion", () => {
  const nested = saveFolder(tree, "nested", { name: "Nested" }, "local");
  assert.deepEqual(nested.children["folder:local"], ["space:a", "folder:nested"]);
  assert.deepEqual(nested.children["folder:nested"], []);
  assert.equal(saveFolder(tree, "orphan", { name: "Orphan" }, "missing"), tree);
  const assigned = moveProject(nested, projects[2].space, "nested");
  const promoted = deleteFolder(assigned, "local");
  assert.deepEqual(promoted.children.root, ["space:a", "folder:nested", "machine:server"]);
  assert.deepEqual(promoted.children["folder:nested"], ["space:c"]);
  assert.equal(promoted.folders.local, undefined);
  assert.equal(promoted.children["folder:local"], undefined);
  assert.deepEqual(deleteFolder(promoted, "nested").children.root, ["space:a", "space:c", "machine:server"]);
});

test("moves a workspace once and preserves its machine boundary", () => {
  const home = projects[0].space;
  assert.deepEqual(foldersFor(tree,null).map(([id])=>id),["local"]);
  assert.deepEqual(foldersFor(tree,"server").map(([id])=>id),["remote"]);
  assert.equal(moveProject(tree,home,"remote"),tree);
  const moved = moveProject(tree,home,null);
  assert.deepEqual(moved.children["folder:local"],[]);
  assert.ok(moved.children.root.includes("space:a"));
});

test("drops before or after a project, into a folder, and back out again", () => {
  const spaces = [...projects.map(project => project.space), { id: "d", machine: null }];
  const before = dropProject(tree, spaces, "d", "space:c", "before");
  assert.deepEqual(before.children.root, ["folder:local", "machine:server", "space:d", "space:c"]);
  const after = dropProject(before, spaces, "d", "space:c", "after");
  assert.deepEqual(after.children.root, ["folder:local", "machine:server", "space:c", "space:d"]);
  assert.equal(dropProject(after, spaces, "d", "space:c", "after"), after);
  const into = dropProject(after, spaces, "c", "folder:local", "into");
  assert.deepEqual(into.children["folder:local"], ["space:a", "space:c"]);
  const beside = dropProject(into, spaces, "d", "space:a", "before");
  assert.deepEqual(beside.children["folder:local"], ["space:d", "space:a", "space:c"]);
  const root = dropProject(beside, spaces, "c", "root", "into");
  assert.ok(root.children.root.includes("space:c"));
  assert.equal(dropProject(root, spaces, "d", "folder:remote", "into"), root);
  assert.equal(dropProject(root, spaces, "d", "space:server/b", "after"), root);
});

test("undo restores the previous placement and preserves unrelated changes", () => {
  const spaces = projects.map(project => project.space);
  const dropped = dropProject(tree, spaces, "c", "folder:local", "into");
  const undo = projectUndo(tree, dropped);
  const unrelated = saveFolder(dropped, "new", { name: "New" });
  const restored = undoProjectMove(unrelated, undo);
  assert.deepEqual(restored.children["folder:local"], ["space:a"]);
  assert.equal(restored.folders.new.name, "New");
  assert.ok(restored.children.root.includes("folder:new"));
  const conflict = reorderProject(dropped, spaces, spaces[2], -1);
  assert.equal(undoProjectMove(conflict, undo), conflict);
});
