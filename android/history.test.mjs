import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const source = new URL("history.py", import.meta.url);
const msg = (kind, text) => ({ kind, text });
const tools = (text, ...states) => ({ kind: "tools", text, states });
const pi = (id, parentId, role, content) => ({ type: "message", id, parentId, message: { role, content } });
const lines = rows => rows.map(row => JSON.stringify(row) + "\n").join("");
const uuid = "01954321-1234-7890-affe-123456789abc";

function fixture(t, app, rows) {
  const home = mkdtempSync(join(tmpdir(), "zen-history-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  copyFileSync(source, join(home, "history.py"));
  const path = join(home, "current.jsonl");
  writeFileSync(path, lines(rows));
  const row = { address: "t12", state: "live", pid: 123, status: { app }, labels: { "herdr-chat.session": path } };
  // Only replace the desktop ownership boundary; each page is a fresh SSH process.
  for (const agent of ["pi", "codex"]) writeFileSync(join(home, agent + "-session.py"), `
from pathlib import Path
def resolve(address, pid, *args):
    path = str(Path.home() / 'current.jsonl')
    if (address, pid) == ('t12', 123) and args == ${agent === "pi" ? "(path, False)" : "()"}:
        return dict(session=path, pid=pid, start='321')
`);
  function call(cursor, setup = "") {
    const result = execFileSync("python3", ["-IB", "-c", `
import json, os, runpy, sys
from pathlib import Path
row, cursor = json.load(sys.stdin)
${setup}
print(json.dumps(runpy.run_path('history.py')['history'](row, cursor)))
`], { cwd: home, env: { HOME: home, PATH: process.env.PATH }, input: JSON.stringify([row, cursor]), timeout: 5000 });
    assert.ok(result.length < 500000);
    return JSON.parse(result);
  }
  return { home, row, path, call };
}

test("Pi follows the active branch through invisible entries, groups calls and never echoes results", t => {
  const text = "🌱".repeat(5000);
  const { call, path } = fixture(t, "pi", [
    { type: "session", id: uuid }, pi("a", null, "user", "start"), pi("b", "a", "assistant", "discarded"),
    { type: "compaction", id: "c", parentId: "a", summary: "private" },
    pi("d", "c", "assistant", [{ type: "thinking", thinking: "private" }, { type: "text", text: "plan" },
      { type: "toolCall", name: "bash", arguments: { command: "private" } }, { type: "toolCall", name: "read" }]),
    pi("e", "d", "toolResult", [{ type: "text", text: "private".repeat(40000) }]),
    pi("f", "e", "assistant", [{ type: "text", text }]),
  ]);
  appendFileSync(path, '{"type":"message"');
  const { messages, cursor, session } = call();
  assert.match(session, /^[a-f0-9]{24,64}$/);
  assert.equal(cursor, "");
  assert.deepEqual(messages, [msg("user", "start"), msg("assistant", "plan"), tools("bash, read", "unknown", "unknown"), msg("assistant", text)]);
});

test("Pi matches results by ID and only marks the latest unresolved call running while working", t => {
  const tool = id => ({ type: "toolCall", id, name: "bash", arguments: { secret: true } });
  const result = (id, parentId, toolCallId, isError) => ({ ...pi(id, parentId, "toolResult", []),
    message: { role: "toolResult", toolCallId, isError, content: "private" } });
  const { call, row } = fixture(t, "pi", [pi("a", null, "assistant", [tool("old")]),
    pi("b", "a", "assistant", [tool("x"), tool("y")]), result("c", "b", "y", true),
    result("d", "c", "x", false), pi("e", "d", "assistant", [tool("pending")])]);
  assert.deepEqual(call().messages, [tools("bash, bash, bash, bash", "unknown", "done", "error", "unknown")]);
  row.status.state = "working";
  assert.deepEqual(call().messages, [tools("bash, bash, bash, bash", "unknown", "done", "error", "running")]);
});

test("Pi carries result evidence across a page boundary without exposing IDs", t => {
  const { call, row } = fixture(t, "pi", [
    pi("a", null, "assistant", [{ type: "toolCall", id: "private-id", name: "read" }, { type: "text", text: "🌱".repeat(41000) }]),
    { ...pi("b", "a", "toolResult", []), message: { role: "toolResult", toolCallId: "private-id", isError: true } },
  ]);
  row.status.state = "working";
  const page = call();
  assert.ok(page.cursor && !page.cursor.includes("private-id"));
  assert.deepEqual(call(page.cursor).messages[0], tools("read", "error"));
});

test("Pi keeps Markdown and branch links but not internal prompts, tool payloads or reply metadata", t => {
  const literal = "## Answer\n\n````xml\n```\n<oai-mem-citation>\nexample\n</oai-mem-citation>\n````\n\n- **done**";
  const { call } = fixture(t, "pi", [
    pi("a", null, "user", "Show `<hc>`"),
    pi("b", "a", "user", '  <hc from="t1">private</hc>'),
    pi("c", "b", "user", [{ type: "text", text: "<system-reminder>private</system-reminder>" },
      { type: "text", text: "**real**" }]),
    { ...pi("d", "c", "user", "private"), toolUseResult: { stdout: "private" } },
    { ...pi("e", "d", "user", "private"), type: "custom" },
    pi("f", "e", "assistant", literal + "\n\n<oai-mem-citation>\nprivate"),
    pi("g", "f", "assistant", "<oai-mem-citation>\nprivate\n</oai-mem-citation>"),
  ]);
  assert.deepEqual(call().messages, [msg("user", "Show `<hc>`"), msg("user", "**real**"), msg("assistant", literal)]);
});

test("Pi strips expanded skill and context headers without flattening the actual request", t => {
  const request = "## Real request\n\n    indented code";
  const { call } = fixture(t, "pi", [
    pi("a", null, "user", `<skill name="review" location="/private">\nprivate\n</skill>\n\n${request}`),
    pi("b", "a", "user", `<acp tokens="12" type="text" time="2026-01-01 01:02:03">m00001</acp>\n${request}`),
    pi("notice", "b", "user", "[acp_delegate completed] **worker** (runId `example`, exit 0)\nprivate"),
    { ...pi("c", "notice", "user", "private"), source: "extension" },
    pi("d", "c", "user", "```xml\n<skill name=\"example\">\n```"),
  ]);
  assert.deepEqual(call().messages, [msg("user", request), msg("user", request), msg("user", "```xml\n<skill name=\"example\">\n```")]);
});

test("bounded pages across a sparse 300 MB log preserve parents, UTF-8 and offsets despite appends", t => {
  const { path, call, row } = fixture(t, "pi", []);
  truncateSync(path, 300_000_000);
  const rows = Array.from({ length: 340 }, (_, i) => pi(String(i), i ? String(i - 1) : null, "user", `turn ${i}`));
  rows.splice(200, 0, pi("other", "199", "user", "wrong branch"));
  const big = "🥕\n\"".repeat(68000);
  appendFileSync(path, "\n" + lines([...rows, pi("last", "339", "assistant", big)]));
  let page = call(undefined, "import resource; resource.setrlimit(resource.RLIMIT_AS, (100000000, 100000000))");
  const { session, cursor } = page;
  assert.ok(cursor && !cursor.includes(path));
  appendFileSync(path, lines([pi("new", "last", "user", "later")]));
  const messages = [...page.messages];
  for (let i = 0; page.cursor; i++) {
    assert.ok(i < 20);
    page = call(page.cursor);
    assert.equal(page.session, session);
    messages.unshift(...page.messages);
  }
  assert.deepEqual(messages.filter(m => m.kind === "user").map(m => m.text), Array.from({ length: 340 }, (_, i) => `turn ${i}`));
  assert.equal(messages.filter(m => m.kind === "assistant").map(m => m.text).join(""), big);
  row.pid++;
  assert.deepEqual(call(cursor), { session: "", messages: [], cursor: "" });
});

test("escaped Unicode at the page boundary cannot repeat a cursor forever", t => {
  const text = "🌱".repeat(39996);
  const { call } = fixture(t, "pi", [pi("root", null, "assistant", text)]);
  const page = call();
  const older = page.cursor ? call(page.cursor) : { messages: [], cursor: "" };
  assert.equal(older.cursor, "");
  assert.equal([...older.messages, ...page.messages].map(m => m.text).join(""), text);
});

test("a tool result larger than the scan window does not sever the parent chain", t => {
  const { call } = fixture(t, "pi", [pi("root", null, "user", "before"),
    pi("hidden", "root", "assistant", "wrong branch"),
    pi("tool", "root", "toolResult", [{ type: "text", text: "x".repeat(18_000_000) }]),
    pi("answer", "tool", "assistant", "after")]);
  let page = call();
  const messages = [...page.messages];
  assert.ok(page.cursor);
  for (let i = 0; page.cursor; i++) {
    assert.ok(i < 4);
    page = call(page.cursor);
    messages.unshift(...page.messages);
  }
  assert.deepEqual(messages, [msg("user", "before"), msg("assistant", "after")]);
});

test("Codex legacy events, current completed items, response mirrors, calls and rollback", t => {
  const event = (type, fields) => ({ type: "event_msg", payload: { type, ...fields } });
  const response = (type, fields) => ({ type: "response_item", payload: { type, ...fields } });
  const { call } = fixture(t, "codex", [
    { type: "session_meta", payload: { id: uuid } },
    event("user_message", { message: "old" }), event("agent_message", { message: "answer" }),
    response("message", { role: "assistant", content: [{ type: "output_text", text: "answer" }] }),
    event("user_message", { message: "removed" }), event("agent_message", { message: "removed" }),
    event("thread_rolled_back", { num_turns: 1 }),
    response("message", { role: "user", content: [{ type: "input_text", text: "new" }] }),
    event("item_completed", { item: { type: "UserMessage", content: [{ type: "text", text: "new" }] } }),
    response("function_call", { call_id: "a", name: "exec_command", arguments: "private" }),
    response("function_call_output", { call_id: "a", output: "private" }),
    event("exec_command_end", { call_id: "a", exit_code: 1 }),
    response("custom_tool_call", { call_id: "b", name: "apply_patch", input: "private" }),
    response("custom_tool_call_output", { call_id: "b", output: "private" }),
    event("item_completed", { item: { type: "AgentMessage", content: [{ type: "Text", text: "done" }] } }),
  ]);
  assert.deepEqual(call().messages, [msg("user", "old"), msg("assistant", "answer"), msg("user", "new"),
    tools("exec_command, apply_patch", "error", "done"), msg("assistant", "done")]);
});

test("Codex never pairs missing IDs or marks an older page running", t => {
  const response = (type, fields) => ({ type: "response_item", payload: { type, ...fields } });
  const { call, row } = fixture(t, "codex", [
    response("function_call", { name: "exec_command", arguments: "private" }),
    response("function_call_output", { output: "private" }),
    ...Array.from({ length: 100 }, (_, i) => response("message", { role: "assistant", content: String(i) })),
  ]);
  row.status.state = "working";
  assert.deepEqual(call(call().cursor).messages, [tools("exec_command", "unknown")]);
});

test("Codex filters controls in every representation before mirror matching and rollback", t => {
  const event = (type, fields) => ({ type: "event_msg", payload: { type, ...fields } });
  const response = (role, ...texts) => ({ type: "response_item", payload: { type: "message", role,
    content: texts.map(text => ({ type: role === "user" ? "input_text" : "output_text", text })) } });
  const answer = "~~~xml\n<oai-mem-citation>\nexample\n</oai-mem-citation>\n~~~\n\n[link](https://example.org)";
  const { call } = fixture(t, "codex", [
    { ...response("user", "private"), isMeta: true },
    response("user", "  <environment_context>private</environment_context>", "# Real request"),
    event("user_message", { message: "# Real request" }),
    event("user_message", { message: "The following is the Codex agent history added since your last approval assessment." }),
    event("item_completed", { item: { type: "UserMessage", content: [{ type: "text", text: "\n# AGENTS.md instructions for /private" }] } }),
    response("user", "<subagent_notification>private</subagent_notification>"),
    event("item_completed", { item: "malformed" }),
    event("user_message", { message: "<system-reminder>private</system-reminder>\n\n**Keep this**" }),
    event("agent_message", { message: answer }),
    response("assistant", answer + "\n\n<oai-mem-citation>\nprivate\n</oai-mem-citation>"),
    event("user_message", { message: "removed" }), event("agent_message", { message: "removed" }),
    event("user_message", { message: "<turn_aborted>private</turn_aborted>" }),
    event("thread_rolled_back", { num_turns: 1 }),
  ]);
  assert.deepEqual(call().messages, [msg("user", "# Real request"), msg("user", "**Keep this**"), msg("assistant", answer)]);
});

test("Claude requires foreground PID metadata, ignores sidechains and links through tool results", t => {
  const { call, home } = fixture(t, "claude-code", []);
  const project = join(home, ".claude/projects/example");
  mkdirSync(project, { recursive: true });
  mkdirSync(join(home, ".claude/sessions"));
  const turn = (uuid, parentUuid, role, content) => ({ type: role, uuid, parentUuid, message: { role, content } });
  writeFileSync(join(project, uuid + ".jsonl"), lines([
    turn("a", null, "user", "hello"),
    { type: "system", subtype: "compact_boundary", uuid: "compact", parentUuid: null, logicalParentUuid: "a" },
    turn("b", "compact", "assistant", [{ type: "tool_use", id: "x", name: "Read", input: { token: "private" } }]),
    { ...turn("c", "b", "user", [{ type: "tool_result", tool_use_id: "x", is_error: true, content: "private" },
      { type: "text", text: "private" }]), toolUseResult: { stderr: "private" } },
    turn("cmd", "c", "user", "<local-command-stdout>private</local-command-stdout>"),
    turn("d", "cmd", "assistant", [{ type: "server_tool_use", id: "search", name: "web_search" },
      { type: "web_search_tool_result", tool_use_id: "search", content: [{ title: "private" }] },
      { type: "text", text: "done" }]),
    { ...turn("e", "a", "assistant", "private"), isSidechain: true }, { type: "file-history-snapshot", messageId: "d" },
  ]));
  const setup = `
import ctypes, fcntl, termios
os.setsid()
master, slave = os.openpty()
fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
ctypes.CDLL(None).prctl(15, b'claude', 0, 0, 0)
row['pid'] = os.getpid()
meta = Path.home() / '.claude/sessions' / (str(os.getpid()) + '.json')
`;
  assert.deepEqual(call(null, setup).messages, []);
  const live = call(null, setup + `meta.write_text(json.dumps(dict(pid=os.getpid(), sessionId='${uuid}')))`);
  assert.deepEqual(live.messages, [msg("user", "hello"), tools("Read, web_search", "error", "done"), msg("assistant", "done")]);
});

test("chat host must own both the current chat record and session lock", t => {
  const { call, home, row } = fixture(t, "pi", [pi("x", null, "user", "current")]);
  row.labels = { "herdr-chat.chat": "c-abc", "herdr-chat.role": "host" };
  mkdirSync(join(home, "chats"));
  const setup = `
import fcntl, termios
os.setsid()
master, slave = os.openpty()
fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
row['pid'] = os.getpid()
info = dict(chat='c-abc', terminal='t12', pid=os.getpid(), provider='pi', sessionFile=str(Path.home() / 'current.jsonl'))
Path('chats/c-abc.json').write_text(json.dumps(info))
original = Path.read_bytes
Path.read_bytes = lambda p: b'node\\x00host/main.js\\x00serve\\x00--chat\\x00c-abc\\x00--state-dir\\x00' + bytes(Path.home()) if p.name == 'cmdline' else original(p)
`;
  assert.deepEqual(call(null, setup + `Path('current.jsonl.herdr-chat.lock').write_text(json.dumps(dict(info, pid=1)))`).messages, []);
  assert.deepEqual(call(null, setup + `Path('current.jsonl.herdr-chat.lock').write_text(json.dumps(info))`).messages, [msg("user", "current")]);
});

test("rejects stale ownership, path cursors, replaced files, symlinks and remote terminals", t => {
  const { call, path, row } = fixture(t, "codex", Array.from({ length: 400 }, () => ({ type: "event_msg", payload: { type: "user_message", message: "hello" } })));
  const { cursor, session } = call();
  assert.ok(cursor);
  for (const invalid of [path, { path }, -1, [], false, "A".repeat(10000)]) assert.deepEqual(call(invalid).messages, []);
  row.machine = "remote";
  assert.deepEqual(call().messages, []);
  delete row.machine;
  const other = path + ".jsonl";
  writeFileSync(other, lines([{ type: "event_msg", payload: { type: "user_message", message: "another" } }]));
  rmSync(path);
  symlinkSync(other, path);
  assert.deepEqual(call().messages, []);
  rmSync(path);
  writeFileSync(path, lines([{ type: "session_meta", payload: { id: uuid } }]));
  assert.notEqual(call().session, session);
  assert.deepEqual(call(cursor).messages, []);
});
