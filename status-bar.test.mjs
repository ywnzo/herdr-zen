import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { branchFor, folderLabel, gitCounts, modelFromRows, quotaChips, quotaDetails } from "./mods/herdr-zen-status/model.js";

const layout = name => JSON.parse(readFileSync(new URL(`layouts/${name}.json`, import.meta.url)));
const blocks = node => [node, ...(node.children ?? []).flatMap(blocks)];

test("Sidebar and Focus each show a single Zen status bar; Zen Mode keeps its session strip", () => {
  for (const [name, height] of [["herdr-zen", 32], ["herdr-zen-focus", 24]]) {
    const nodes = blocks(layout(name));
    const bars = nodes.filter(node => node.content?.mod === "herdr-zen-status");
    assert.deepEqual(bars.map(node => [node.size.px, node.background]), [[height, "popover"]]);
    assert.deepEqual(nodes.filter(node => node.content?.mod === "usage-bar").map(node => node.size.px), [0]);
    assert.ok(!nodes.some(node => node.content?.mod === "session-bar"));
  }
  assert.ok(!blocks(layout("herdr-zen-mode")).some(node => node.content?.mod === "herdr-zen-status"));
});

test("folder labels handle home, roots, Windows paths, and an empty workspace", () => {
  assert.equal(folderLabel("/home/alex/", "/home/alex"), "~");
  assert.equal(folderLabel("/", "/home/alex"), "/");
  assert.equal(folderLabel("C:\\Work\\Example\\", "C:\\Users\\Alex"), "Example");
  assert.equal(folderLabel(null, "/home/alex"), null);
});

test("the branch follows the focused pane, falling back only to a matching workspace", () => {
  const space = { folder: "/project", branch: "main", machine: null };
  assert.equal(branchFor("fix", space, "/project", null), "fix");
  assert.equal(branchFor(null, space, "/project", null), "main");
  assert.equal(branchFor(null, space, "/other", null), null);
  assert.equal(branchFor(null, space, "/project", "remote"), null);
});

test("model and effort come from recognized Codex and Pi footer rows only", () => {
  assert.deepEqual(modelFromRows("codex", ["ordinary text", "  gpt-5.3-codex high · 96% left  "]), { name: "gpt-5.3-codex", effort: "high" });
  assert.deepEqual(modelFromRows("pi", ["provider/pi-model · ↑4k ↓2k"]), { name: "provider/pi-model", effort: null });
  assert.deepEqual(modelFromRows("pi", ["provider/pi-model · ↑4k", "next-model Medium · ctx 40%"]), { name: "next-model", effort: "medium" });
  assert.equal(modelFromRows("pi", ["gpt-example · ordinary text"]), null);
  assert.equal(modelFromRows("sh", ["gpt-example medium · ctx 40%"]), null);
});

test("read-only Git details count changes but ignore NUL-delimited rename paths", () => {
  const sample = ["# branch.head main", "# branch.ab +4 -1", "1 .M N... file", "2 R. N... moved", "? not-a-record", "? new", "u UU N... conflict", ""].join("\0");
  assert.deepEqual(gitCounts(sample), { ahead: 4, behind: 1, staged: 1, modified: 1, untracked: 1, conflicts: 1 });
});

test("quota details accept only fresh normalized readings and never return provider errors or raw fields", () => {
  const now = 1_800_000_000_000;
  const valid = { updated: now / 1000, windows: [{ label: "7d", used: 17.4, reset: now / 1000 + 7200 }, { label: "5h", used: "10" }] };
  assert.deepEqual(quotaDetails({ codex: { ...valid, provider: "codex" }, claude: { provider: "claude", ...valid, updated: now / 1000 - 720 }, cursor: { provider: "cursor", error: "private error" } }, now), [
    { name: "Codex", state: "current", windows: [{ label: "7d", left: 83, reset: now + 7_200_000 }] },
    { name: "Claude", state: "stale", windows: [] },
    { name: "Cursor", state: "unavailable", windows: [] },
  ]);
  assert.deepEqual(quotaDetails(undefined, now), []);
});

test("bottom bar shows one compact reading per enabled provider, with no placeholder gaps", () => {
  const now = 1_800_000_000_000;
  const snapshot = {
    codex: { provider: "codex", updated: now / 1000, windows: [{ label: "7d", used: 2 }, { label: "5h", used: 8 }] },
    claude: { provider: "claude", error: "Unavailable" },
    cursor: { provider: "cursor", updated: now / 1000, windows: [{ label: "Current", used: 9 }] },
  };
  assert.deepEqual(quotaChips(snapshot, undefined, now), [{ provider: "codex", name: "Codex", label: "7d", left: 98, reset: null }]);
  assert.deepEqual(quotaChips(snapshot, ["cursor"], now).map(chip => chip.provider), ["cursor"]);
  assert.deepEqual(quotaChips(snapshot, [], now), []);
  assert.deepEqual(quotaChips(snapshot, undefined, now + 600_000), []);
});
