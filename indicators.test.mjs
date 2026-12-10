import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { indicatorAsset } from "./mods/herdr-zen/indicator-assets.js";

const kiln = { chrome: "#151311", working: "#ecc79b", done: "#90b99f" };
const graphite = { chrome: "#222222", working: "#e5c07b", done: "#76a8ff" };
const paper = { chrome: "#f4f2ee" };

test("working and unread finishes use the bundled Zen motion in each palette", () => {
  for (const [theme, palette] of [[kiln, "kiln"], [graphite, "graphite"], [paper, "paper"]]) {
    for (const [status, motion] of [["working", "working"], ["done", "ready"], ["ready", "ready"]]) {
      const asset = indicatorAsset(status, theme);
      assert.equal(asset, `mods/herdr-zen-mode/icons/${motion}-${palette}.webp`);
      assert.ok(existsSync(new URL(asset, import.meta.url)), asset);
      const compact = indicatorAsset(status, theme, true);
      assert.equal(compact, `mods/herdr-zen-mode/icons/compact/${motion}-${palette}.webp`);
      assert.ok(existsSync(new URL(compact, import.meta.url)), compact);
    }
  }
});

test("idle, attention, and unknown states do not animate", () => {
  for (const status of ["idle", "blocked", "question", "approval", undefined]) {
    assert.equal(indicatorAsset(status, kiln), null);
  }
});

test("Zen Sidebar uses the Zen variant of the sheet tab bar", () => {
  const layout = JSON.parse(readFileSync(new URL("layouts/herdr-zen.json", import.meta.url)));
  const tabs = layout.children.find(node => node.id === "work").children.find(node => node.id === "tabs");
  assert.equal(tabs.content.mod, "herdr-zen-sheet-tabs");
});
