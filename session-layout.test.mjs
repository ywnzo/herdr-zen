import test from "node:test";
import assert from "node:assert/strict";
import { restoreLayout } from "./mods/herdr-zen/session-layout.js";

const shell = { title: "Shell", spec: { folder: "/work" } };
const agent = { title: "Agent", spec: { folder: "/work", argv: ["pi", "--session", "/a $(x).jsonl"] } };
const chat = { title: "Chat", spec: { mod: "chat", props: { session: "abc" } } };
const todo = { title: "Todo", spec: { mod: "herdr-zen-todo", props: {} } };

function host(machine = null, ambiguous = false) {
  const prefix = machine ? `${machine}/` : "";
  const space = { id: prefix + "new", machine, tabs: [] };
  const spaces = [], panes = [], calls = [], pending = [];
  let selected, count = 0;
  function addPane(tab) {
    panes.push({ tab, pane: prefix + "p" + ++count });
  }
  function run(command, args) {
    calls.push([command, args]);
    const { id, pane } = args;
    if (command === "space.new" || command === "tab.new") {
      pending.push(() => {
        if (command === "space.new") {
          assert.equal(args.machine, machine ?? "");
          spaces.push({ id: "other", machine: machine ? null : "remote", active: true,
            tabs: [{ id: "wrong", name: args.tab }] }, space);
        } else {
          assert.equal(args.space, space.id);
          assert.equal(args.focus, false);
        }
        const tab = prefix + "t" + (count + 1);
        space.tabs.push({ id: tab, name: args.tab ?? args.name });
        addPane(tab);
      });
    } else if (command === "pane.split") {
      const target = panes.find(p => p.pane === pane);
      pending.push(() => {
        panes.push({ tab: "wrong", pane: "noise", focused: true });
        addPane(target.tab);
        if (ambiguous) addPane(target.tab);
      });
    } else if (command === "tab.rename") space.tabs.find(t => t.id === id).name = args.name;
    else if (command === "pane.rename") panes.find(p => p.pane === pane).name = args.name;
    else if (command === "tab.close") space.tabs = space.tabs.filter(t => t.id !== id);
    else if (command === "tab.select") selected = id;
    else assert.fail(command);
    return null;
  }
  const api = { spaces: () => spaces, panes: () => panes, run, launch: row => row.spec };
  const context = { sleep: async () => pending.shift()?.() };
  return { space, panes, selected: () => selected, args: cmd => calls.filter(([c]) => c === cmd).map(([, a]) => a),
    restore: saved => restoreLayout(saved, machine, context, api) };
}

test("rebuilds sibling slots before nested splits, ignoring unrelated focused panes", async () => {
  const h = host("server");
  await h.restore({ name: "Project", rows: [agent, shell, todo, chat, shell, agent], tabs: [
    { name: "Work", root: { direction: "right", children: [
      { direction: "down", children: [1, 0] }, { direction: "down", children: [3, 4] }, 2,
    ] } }, { name: "Review", active: true, root: 5 },
  ] });
  assert.equal(h.args("space.new")[0].folder, "/work");
  assert.deepEqual(h.args("pane.split"), [
    { pane: "server/p1", direction: "right", ...chat.spec },
    { pane: "server/p2", direction: "right", mod: todo.spec.mod, props: { spaceId: "server/new" } },
    { pane: "server/p1", direction: "down", argv: agent.spec.argv },
    { pane: "server/p2", direction: "down" },
  ]);
  assert.equal(h.panes.find(p => p.pane === "server/p4").name, "Agent");
  assert.deepEqual(h.space.tabs.map(t => t.name), ["Work", "Review"]);
  assert.equal(h.selected(), h.space.tabs[1].id);
});

test("a mod first uses a plain placeholder and closes only its marked tab", async () => {
  const h = host();
  await h.restore({ name: "Notes", rows: [todo, chat], tabs: [
    { name: "Tasks", active: true, root: 0 }, { name: "Talk", root: 1 },
  ] });
  const [start] = h.args("space.new");
  assert.equal(start.mod, undefined);
  assert.equal(start.argv, undefined);
  assert.deepEqual(h.args("tab.new")[0].props, { spaceId: "new" });
  assert.deepEqual(h.args("tab.close"), [{ id: "t1" }]);
  assert.deepEqual(h.space.tabs.map(t => t.name), ["Tasks", "Talk"]);
  assert.equal(h.selected(), "t2");
});

test("legacy rows reopen as individual tabs without a placeholder", async () => {
  const h = host();
  await h.restore({ name: "Legacy", rows: [agent, shell] });
  assert.deepEqual(h.args("space.new")[0].argv, agent.spec.argv);
  assert.deepEqual(h.args("tab.close"), []);
  assert.deepEqual(h.space.tabs.map(t => t.name), ["Agent", "Shell"]);
});

test("never targets a focused project when the marked project does not appear", async () => {
  const commands = [];
  await assert.rejects(restoreLayout({ rows: [shell] }, "remote", { sleep: async () => {} }, {
    launch: row => row.spec, spaces: () => [{ id: "old", active: true, machine: "remote", tabs: [] }],
    run: command => { commands.push(command); return null; },
  }), /project/i);
  assert.deepEqual(commands, ["space.new"]);
});

test("does not guess between concurrent additions in the same tab", async () => {
  const h = host(null, true);
  await assert.rejects(h.restore({ rows: [shell, agent, chat], tabs: [
    { root: { direction: "right", children: [0, 1, 2] } },
  ] }), /pane/i);
  assert.equal(h.args("pane.split").length, 1);
});
