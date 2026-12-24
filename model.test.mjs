import assert from "node:assert/strict";
import test from "node:test";
import { visibleSessions } from "./mods/herdr-zen/model.js";

test("parked chat host and linked terminal are one session in the same tab only", () => {
  const agents = ["host","tui","other"].map(address => ({address,space:"s",tab:"t"}));
  const terms = [{address:"host",labels:{"herdr-chat.chat":"c","herdr-chat.role":"host"}},
    {address:"tui",labels:{"herdr-chat.zen-tui":"c"}}];
  assert.deepEqual(visibleSessions(agents, terms),agents.slice(1));
  assert.deepEqual(visibleSessions(agents.slice(0,1), terms),agents.slice(0,1));
  terms[0].labels["herdr-chat.role"] = "zen-host";
  assert.deepEqual(visibleSessions(agents, terms),agents.slice(1));
  agents[1].tab = "elsewhere";
  assert.deepEqual(visibleSessions(agents, terms),agents);
});
import { sessionStatusLabel, launcherSummary, sidebarModel, sidebarRootActions } from "./mods/herdr-zen/model.js";

test("errors stay visible but only input requests say Needs you", () => {
  assert.equal(sessionStatusLabel("blocked", "error"), "Error");
  assert.equal(sessionStatusLabel("blocked", "blocked"), "Needs you");
  assert.equal(sessionStatusLabel("blocked", undefined), "Needs attention");
  assert.equal(sessionStatusLabel("working", "error"), "Working");
});

const projects = [
  { id: "lab", name: "Lab", active: true, tabs: [] },
  { id: "peer/lab", name: "Lab", machine: "peer", tabs: [] },
];
const agent = (address, space, status, seq, focused = false) => ({ address, space, status, seq, focused });
const agents = [
  agent("old", "lab", "idle", 1),
  agent("review", "lab", "done", 3),
  agent("current", "lab", "idle", 4, true),
  agent("remote", "peer/lab", "working", 5),
  agent("blocked", "peer/lab", "blocked", 2),
  agent("busy", "lab", "working", 6),
];

test("the Sidebar background offers creation first and undo only when there’s a move to undo", () => {
  assert.deepEqual(sidebarRootActions(false).map(action => action.id), ["new-project", "new-folder", "reopen-project"]);
  assert.deepEqual(sidebarRootActions(true).map(action => action.id), ["new-project", "new-folder", "reopen-project", "undo-move"]);
});

test("lists decisions, finished work and running sessions while retaining project rows", () => {
  const view = sidebarModel(projects, agents, false);
  assert.deepEqual(view.attention.map(item => item.address), ["blocked", "review", "busy", "remote"]);
  assert.deepEqual(view.projects[0].visible.map(item => item.address), ["current", "busy"]);
  assert.deepEqual(view.projects[1].visible, []);
  assert.equal(view.projects[1].working, 1);
  assert.equal(view.projects[0].hiddenIdle, 1);
});

test("discloses idle work only in the active project and keeps navigation deterministic", () => {
  const view = sidebarModel(projects, agents, true);
  assert.deepEqual(view.projects[0].visible.map(item => item.address), ["current", "busy", "old"]);
  assert.equal(view.projects[0].hiddenIdle, 0);
  assert.deepEqual(view.order, ["blocked", "review", "busy", "remote", "current", "old"]);
});

test("a shell-only workspace still appears and empty attention has no entries", () => {
  const view = sidebarModel(projects, [], false);
  assert.equal(view.projects.length, 2);
  assert.deepEqual(view.attention, []);
  assert.deepEqual(view.order, []);
});

test("the project only reports running work that the row list hides", () => {
  const view = sidebarModel(projects, agents, false);
  assert.equal(view.projects[0].hiddenWorking, 0);
  assert.equal(view.projects[1].hiddenWorking, 1);
});

test("opening a finished session removes it from attention", () => {
  const viewed = agents.map(item => item.address === "review" ? { ...item, focused: true } : item);
  const view = sidebarModel(projects, viewed, false);
  assert.deepEqual(view.attention.map(item => item.address), ["blocked", "busy", "remote"]);
});

test("the switcher launcher shows attention before running work, then idle", () => {
  const { attention } = sidebarModel(projects, agents, false);
  assert.deepEqual(launcherSummary(attention, agents), { status: "blocked", blocked: 1, done: 1, working: 2, idle: 2 });
  assert.equal(launcherSummary(attention.slice(1), agents).status, "done");
  assert.equal(launcherSummary(attention.slice(2), agents).status, "working");
  assert.equal(launcherSummary([], [{ status: "idle" }]).status, "idle");
});
