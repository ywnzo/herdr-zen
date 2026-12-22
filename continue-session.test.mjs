import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as swap from "./chat-skin/pane-swap.js";

const source = ["pane-document.js", "continue-session.js"].map(file =>
  readFileSync("chat-skin/" + file, "utf8").replace(/^import .*$/gm, "").replaceAll("export ", "")
).join("\n");

function fixture(provider, failure) {
  const labels = { "herdr.space": "s", "herdr.tab": "tab" };
  if (failure === "pi-fast") labels["herdr-chat.session"] = "/tmp/pi.jsonl";
  const terminal = { address: "t", provider, labels: { ...labels } };
  const pane = { pane: "p", tab: "tab", terminal: "t" };
  const original = { id: "p", content: { terminal: "t" }, size: 12 };
  let doc = { spaces: [{ tabs: [{ id: "tab", root: { children: [structuredClone(original)] } }] }] };
  const nodes = () => doc.spaces[0].tabs[0].root.children;
  if (failure === "legacy") nodes().push({ id: "other", content: { mod: "herdr-zen-chat", props: { chat: "c-id" } } });
  const calls = [];
  let reads = 0;
  const resolve = info => {
    calls.push(info.read);
    return { session: failure === "changed" && calls.length > 1 ? "new" : "saved", pid: 42, start: "123", keepShell: true };
  };
  const env = {
    ...swap, term: () => terminal, focused: () => pane, terminals: () => [terminal], agentOf: t => t.provider,
    cantContinue: () => null, chatConfig: async () => ({}), os: { platform: () => "linux" },
    appHome: () => "", hexId: () => "id", WIN: false, notify() {}, alive: async () => failure === "kill",
    panes: () => ["timeout", "legacy"].includes(failure) ? [pane] :
      nodes().map(n => ({ tab: "tab", pane: n.id, ...n.content })),
    inStep: () => true, getDoc: async () => ({ value: structuredClone(doc) }),
    setDoc: async value => { doc = value; },
    hc: async ([cmd, addr, ...args]) => {
      if (cmd === "get") return { code: 0, stdout: JSON.stringify({ address: addr, pid: 42, read: ++reads, foreground: { pid: failure === "foreground" && reads > 1 ? 99 : 42 } }) };
      assert.equal(cmd, "label");
      for (const arg of args) {
        const [key, value] = arg.split("=");
        terminal.labels[key] = value;
      }
      return { code: 0 };
    },
    tuiSession: async (_, agent, info) => resolve(info),
    exec: async (cmd, args) => {
      if (cmd === "python3" && failure === "pi-fast") {
        calls.push(args.at(-1));
        return {code:0, stdout:JSON.stringify({session:"/tmp/pi.jsonl",pid:42,start:"123",keepShell:true})};
      }
      if (cmd === "python3") return { code: 0, stdout: JSON.stringify(resolve({ read: reads })) };
      calls.push(cmd);
      return { code: failure === "kill" ? 1 : 0 };
    },
  };
  const start = Function(...Object.keys(env), source + "\nreturn continueAsChat;")(...Object.values(env));
  return { calls, start: () => start("t", { sleep: async () => {} }, "p"), restored() {
    assert.deepEqual(nodes()[0], original);
    assert.deepEqual(terminal.labels, labels);
    if (failure === "legacy") assert.equal(nodes()[1].id, "other");
  } };
}

for (const provider of ["pi", "claude", "codex"]) {
  test(provider + " rechecks the fresh session and rolls back before signaling", async () => {
    const f = fixture(provider, "changed");
    await assert.rejects(f.start(), /changed/);
    assert.deepEqual(f.calls, [1, 2]);
    f.restored();
  });
}

test("rejects a changed foreground even if the host still reports the old session", async () => {
  const f = fixture("pi", "foreground");
  await assert.rejects(f.start(), /changed/);
  assert.ok(!f.calls.includes("kill"));
  f.restored();
});

test("rollback never overwrites a different chat in the same slot", () => {
  const root = { id: "p", content: { terminal: "t" } };
  const doc = { spaces: [{ tabs: [{ id: "tab", root }] }] };
  const change = swap.swapTerminalWithChat(doc, "tab", "p", "t", {
    mod: "herdr-zen-chat", props: { chat: "first" },
  });
  root.content = { mod: "herdr-zen-chat", props: { chat: "second" } };
  assert.equal(change.undo(doc), false);
  assert.equal(root.content.props.chat, "second");
});

for (const failure of ["timeout", "legacy", "kill"]) {
  test("restores pane and labels on " + failure + " failure", async () => {
    const f = fixture("pi", failure);
    await assert.rejects(f.start(), failure === "kill" ? /stopped/ : /confirmed/);
    f.restored();
  });
}

test("Pi rechecks identity without reading model settings twice", async () => {
  const f = fixture("pi", "pi-fast");
  await f.start();
  assert.deepEqual(f.calls, ["settings", "verify", "kill"]);
});

test("signals a verified agent only after revalidation", async () => {
  const f = fixture("pi");
  await f.start();
  assert.deepEqual(f.calls, [1, 2, "kill"]);
});
