import assert from "node:assert/strict";
import test from "node:test";
import { partitionTabs, tabLabel, TAB_GAP, TAB_WIDTH } from "./mods/herdr-zen-tabs/model.js";

const tab = (id, fields = {}) => ({ id, name: id, ...fields });
const ids = items => items.map(item => item.id);

test("keeps the active tab visible and puts the remaining tabs in one menu", () => {
  const tabs = [tab("overflow"), tab("settled", { settled: true }), tab("active", { active: true }), tab("neighbor")];
  const room = 2 * TAB_WIDTH + TAB_GAP;
  const result = partitionTabs(tabs, room);
  assert.deepEqual(ids(result.visible), ["active", "neighbor"]);
  assert.deepEqual(ids(result.more), ["overflow", "settled"]);
  assert.deepEqual(ids(partitionTabs(tabs, 52).visible), ["active"]);
  assert.equal(partitionTabs(tabs, 52).width, 52);
});

test("a settled tab needing input is eligible to return to the strip", () => {
  const tabs = [tab("left"), tab("active", { active: true }), tab("urgent", { status: "blocked", settled: true })];
  const result = partitionTabs(tabs, 2 * TAB_WIDTH + TAB_GAP);
  assert.deepEqual(ids(result.visible), ["active", "urgent"]);
  assert.deepEqual(ids(result.more), ["left"]);
  assert.equal(result.width, TAB_WIDTH);
  assert.equal(partitionTabs(tabs.map(item => ({ ...item, name: "A new and much longer title", status: "working" })), 500).width, TAB_WIDTH);
});

test("monochrome tabs preserve custom names and useful live titles", () => {
  const lead = { terminal: "t1", title: "✦ Review the diff", program: { name: "Codex", key: "codex", agent: true } };
  assert.equal(tabLabel(tab("1"), lead), "Review the diff");
  assert.equal(tabLabel(tab("1", { named: true, name: "My notes" }), lead), "My notes");
  assert.equal(tabLabel(tab("1"), { ...lead, title: "~/work/repo" }), "Codex");
});
