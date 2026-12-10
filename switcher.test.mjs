import assert from "node:assert/strict";
import test from "node:test";
import {
  rememberSession, previousSession, switcherResults, resultIndex,
} from "./mods/herdr-zen/switcher-model.js";

const projects = [
  { id: "lab", name: "Lab", folder: "/work/lab", tabs: [{ id: "tab", named: true, name: "Review API" }] },
  { id: "peer/lab", name: "Lab remote", machine: "peer", folder: "/lab", tabs: [] },
];
const sessions = [
  { address: "t1", space: "lab", tab: "tab", title: "Terminal title", status: "working", program: { name: "Codex" }, seq: 4 },
  { address: "peer/t2", space: "peer/lab", pane_name: "Fix build", status: "blocked", program: { name: "Claude Code" }, seq: 2 },
];

test("recent focus is deduplicated and jumping back skips closed or current sessions", () => {
  const history = rememberSession(rememberSession(["t1", "dead"], "peer/t2"), "t1");
  assert.deepEqual(history, ["t1", "peer/t2", "dead"]);
  assert.equal(previousSession(history, sessions, "t1"), "peer/t2");
  assert.equal(previousSession(history, [sessions[0]], "t1"), null);
  assert.equal(previousSession(history, sessions, null), "t1");
});

test("searches live session titles, programs and project metadata", () => {
  assert.deepEqual(switcherResults(projects, sessions, ["peer/t2", "t1"], "").map(row => row.id), ["peer/t2", "t1", "lab", "peer/lab"]);
  assert.deepEqual(switcherResults(projects, sessions, [], "review codex").map(row => row.id), ["t1"]);
  assert.deepEqual(switcherResults(projects, sessions, [], "peer").map(row => row.id), ["peer/t2", "peer/lab"]);
  assert.equal(switcherResults(projects, sessions, [], "Lab remote")[0].id, "peer/lab");
  assert.deepEqual(switcherResults(projects, sessions, [], "missing"), []);
});

test("initial selection skips the focused session while preserving keyboard bounds", () => {
  const rows = switcherResults(projects, sessions, ["t1"], "");
  assert.equal(resultIndex(rows, null, "t1", ""), 1);
  assert.equal(resultIndex(rows, null, "t1", "review"), 0);
  assert.equal(resultIndex(rows, 20, "t1", ""), rows.length - 1);
});
