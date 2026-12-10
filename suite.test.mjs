import assert from "node:assert/strict";
import test from "node:test";
import { completionNotice, enqueueCompletion, finishedEntries, routeNotice } from "./mods/herdr-zen-quiet/model.js";
import { reviewTransition } from "./mods/herdr-zen-review/model.js";
import { presetLayout, resolvePreset, savePreset, projectTerminals } from "./mods/herdr-zen-presets/model.js";

const completed = {
  title: "Codex finished", level: "success",
  action: { name: "agent.focus", args: { terminal: "t1" } },
};

test("Quiet queues only agent completion notices and preserves errors and requests for input", () => {
  assert.deepEqual(completionNotice(completed, true), { terminal: "t1", title: "Codex finished" });
  assert.equal(completionNotice(completed, false), null);
  assert.equal(completionNotice({ ...completed, level: "error" }, true), null);
  assert.equal(completionNotice({ ...completed, title: "Codex needs you" }, true), null);
  assert.equal(completionNotice({ ...completed, action: { name: "other.action" } }, true), null);
});

test("Quiet deduplicates finishes per session and can include live finished agents", () => {
  const entry = completionNotice(completed, true);
  const queued = enqueueCompletion(enqueueCompletion([], entry), entry);
  assert.deepEqual(queued, [entry]);
  const agents = [{ address: "t1", status: "done" }, { address: "t2", status: "done" }];
  assert.deepEqual(finishedEntries(queued, agents).map(row => row.terminal), ["t1", "t2"]);
});

test("Zen Mode suppresses all toast popups and still queues finishes", () => {
  const enabled = { zen_quiet_toasts: true };
  assert.deepEqual(routeNotice(completed, enabled), {
    showToast: false, completion: { terminal: "t1", title: "Codex finished" },
  });
  const request = { ...completed, title: "Codex needs you", level: "warning" };
  const error = { title: "Could not open session", level: "error" };
  const info = { title: "No other sessions need attention", level: "info" };
  for (const notice of [request, error, info]) {
    assert.deepEqual(routeNotice(notice, enabled), { showToast: false, completion: null });
  }
  assert.deepEqual(routeNotice(request, { zen_quiet_toasts: false }), { showToast: true, completion: null });
  assert.deepEqual(routeNotice(request, { zen_quiet: true }), { showToast: true, completion: null });
});

test("Review puts the changes beside the terminal and restores the previous panel", () => {
  const hidden = { hidden: true, active: "files" };
  const opened = reviewTransition(hidden, null);
  assert.deepEqual(opened.next, { hidden: false, active: "changes" });
  assert.deepEqual(reviewTransition(opened.next, opened.saved), { next: hidden, saved: null });
  assert.deepEqual(reviewTransition({ hidden: false, active: "files" }, opened.saved).saved, { hidden: false, active: "files" });
});

const project = { id: "p1", tabs: [{ id: "tab1", name: "Build" }, { id: "tab2", name: "Logs" }] };
const panes = [
  { terminal: "t1", tab: "tab1", name: "Agent" },
  { terminal: "t2", tab: "tab2", name: "Logs" },
  { terminal: "t3", tab: "outside", name: "Other project" },
];

test("Presets save per project and only resolve terminals belonging to that project", () => {
  assert.deepEqual(projectTerminals(project, panes).map(item => item.terminal), ["t1", "t2"]);
  const preset = { id: "logs", name: "Agent + logs", direction: "row", terminals: ["t1", "t2"] };
  const saved = savePreset({}, project.id, preset);
  assert.deepEqual(resolvePreset(saved.p1[0], projectTerminals(project, panes)), panes.slice(0, 2));
  assert.deepEqual(resolvePreset(preset, projectTerminals(project, panes.slice(1))), null);
  assert.deepEqual(savePreset(saved, project.id, { ...preset, name: "Renamed" }).p1.map(item => item.name), ["Renamed"]);
});

test("Presets compose existing terminal blocks in the saved orientation", () => {
  const layout = presetLayout({ direction: "column", name: "Stacked", terminals: ["t1", "t2"] });
  assert.equal(layout.children[1].type, "column");
  assert.deepEqual(layout.children[1].children.map(block => block.content.terminal), ["t1", "t2"]);
});
