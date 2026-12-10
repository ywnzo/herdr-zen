import assert from "node:assert/strict";
import test from "node:test";
import { emptyFolders, moveProject, saveFolder } from "./mods/herdr-zen/folders.js";
import {
  resumeSelection, scrollAnchor, scrollRestoreIndex, updateExpandedProjects, workspaceRows, workspaceSelection,
} from "./mods/herdr-zen/workspace-model.js";

const alpha = { id: "alpha", name: "Alpha", tabs: [] };
const beta = { id: "beta", name: "Beta", tabs: [] };
const projects = [alpha, beta];
const sessions = [
  { address: "t1", space: "alpha", title: "Review API", status: "working", seq: 1 },
  { address: "t2", space: "alpha", title: "Fix build", status: "blocked", seq: 2 },
  { address: "t3", space: "beta", title: "Write docs", status: "idle", seq: 3 },
];
let tree = saveFolder(emptyFolders(), "outer", { name: "Client work" });
tree = saveFolder(tree, "inner", { name: "Sprint", folded: true }, "outer");
tree = moveProject(tree, alpha, "inner");

const rows = (query = "", expanded = []) =>
  workspaceRows(projects, sessions, tree, ["t1", "t2", "closed"], new Set(expanded), query);

test("attention comes first and recent live sessions only appear once above the tree", () => {
  const view = rows();
  assert.deepEqual(view.slice(0, 4).map(row => row.key),
    ["section:attention", "attention:t2", "section:recent", "recent:t1"]);
  assert.equal(view.some(row => row.key === "tree:project:alpha"), false);
  assert.equal(view.find(row => row.key === "tree:folder:inner").parent, "tree:folder:outer");
});

test("folder disclosure, project disclosure and session parent keys follow the tree", () => {
  const expandedTree = saveFolder(tree, "inner", { folded: false });
  const view = workspaceRows(projects, sessions, expandedTree, [], new Set(["alpha"]), "");
  const branch = view.filter(row => row.key.startsWith("tree:"));
  assert.deepEqual(branch.slice(0, 3).map(row => [row.key, row.depth]), [
    ["tree:folder:outer", 0], ["tree:folder:inner", 1], ["tree:project:alpha", 2],
  ]);
  assert.equal(branch.find(row => row.key === "tree:session:t1").parent, "tree:project:alpha");
  assert.equal(branch.some(row => row.key === "tree:session:t3"), false);
});

test("search reaches projects and sessions inside folded folders and includes folders", () => {
  assert.deepEqual(rows("Review API").map(row => row.key), ["search:session:t1"]);
  assert.equal(rows("Sprint")[0].key, "search:folder:inner");
});

test("project indicators summarize attention and finished work in both browse and search", () => {
  const agents = [...sessions, { address: "t4", space: "alpha", status: "done" }];
  const expandedTree = saveFolder(tree, "inner", { folded: false });
  const view = query => workspaceRows(projects, agents, expandedTree, [], new Set(), query)
    .find(row => row.kind === "project" && row.id === "alpha");
  assert.equal(view("").status, "blocked");
  assert.equal(view("").alsoFinished, true);
  assert.equal(view("Alpha").status, "blocked");
  assert.equal(view("Alpha").alsoFinished, true);
});

test("duplicate results show their containing project or folder path", () => {
  const secondTree = saveFolder(saveFolder(tree, "ops", { name: "Operations" }),
    "ops-sprint", { name: "Sprint" }, "ops");
  const duplicate = { ...sessions[2], title: "Review API" };
  const results = query => workspaceRows(projects, [...sessions.slice(0, 2), duplicate], secondTree, ["t1"], new Set(), query);
  assert.deepEqual(results("Review API").map(row => [row.id, row.breadcrumb]), [
    ["t1", "Client work / Sprint / Alpha"], ["t3", "Beta"],
  ]);
  assert.deepEqual(results("Sprint").map(row => row.breadcrumb).sort(), ["Client work", "Operations"]);
  assert.equal(results("Fix build")[0].breadcrumb, undefined);
});

test("slash search matches ordered workspace paths and filesystem paths", () => {
  assert.deepEqual(rows("client work / review").map(row => row.key), ["search:session:t1"]);
  assert.deepEqual(rows("client work/sprint/alpha").map(row => row.key).sort(),
    ["search:project:alpha", "search:session:t1", "search:session:t2"]);
  assert.deepEqual(rows("sprint / client work"), []);
  const results = workspaceRows([{ ...alpha, folder: "/home/dev/projects/alpha", branch: "feature/sidebar" }],
    sessions.slice(0, 2), tree, [], new Set(), "/home/dev/projects/alpha / review");
  assert.deepEqual(results.map(row => row.key), ["search:session:t1"]);
  assert.deepEqual(workspaceRows([{ ...alpha, folder: "/home/dev/projects/alpha" }],
    [], tree, [], new Set(), "alpha / projects"), []);
  assert.equal(workspaceRows([{ ...alpha, branch: "feature/sidebar" }], [], tree, [], new Set(), "feature/sidebar")[0].id, "alpha");
});

test("keyboard selection skips headings and survives reordering", () => {
  const view = rows();
  assert.equal(workspaceSelection(view, null).key, "attention:t2");
  assert.equal(workspaceSelection(view, "attention:t2", 1).key, "recent:t1");
  assert.equal(workspaceSelection(view, "recent:t1", -1).key, "attention:t2");
  assert.equal(workspaceSelection([], "recent:t1"), null);
});

test("saved project disclosure restores on reopen and preserves disconnected projects", () => {
  const saved = updateExpandedProjects(["remote/other"], "beta", true);
  const restored = rows("", JSON.parse(JSON.stringify(saved)));
  assert.equal(restored.find(row => row.key === "tree:project:beta").expanded, true);
  assert.equal(restored.find(row => row.key === "tree:session:t3")?.parent, "tree:project:beta");
  assert.deepEqual(updateExpandedProjects(saved, "beta", false), ["remote/other"]);
  assert.deepEqual(updateExpandedProjects(saved, "beta", true), saved);
  assert.deepEqual(updateExpandedProjects(undefined, "beta", true), ["beta"]);
});

test("reopening restores the last row unless a session newly needs input", () => {
  const view = rows();
  const row = view.find(item => item.key === "tree:project:beta");
  const saved = { row, blocked: [["t2", null]] };
  assert.deepEqual(resumeSelection(view, sessions, saved), { row, interrupted: false });
  const blockedAgain = sessions.map(agent => agent.address === "t2" ? { ...agent, since: 101 } : agent);
  assert.equal(resumeSelection(view, blockedAgain, saved).row.key, "attention:t2");
  assert.equal(resumeSelection(view, blockedAgain, saved).interrupted, true);
  assert.equal(resumeSelection(view, sessions, { ...saved, blocked: [] }).row.key, "attention:t2");
  assert.equal(resumeSelection(view, sessions, { ...saved, row: { key: "tree:session:t1", kind: "session", id: "t1" } }).row.key,
    "recent:t1");
});

test("scroll restoration follows the saved visible row after the list changes", () => {
  const view = rows();
  const anchor = scrollAnchor(view, 60);
  assert.deepEqual(anchor, { key: "section:recent", inset: 3 });
  assert.equal(scrollRestoreIndex(view, anchor, 55), 3);
  assert.equal(scrollRestoreIndex(view.slice(2), anchor, 55), 1);
  assert.equal(scrollRestoreIndex(view.slice(4), anchor, 55), -1);
});
