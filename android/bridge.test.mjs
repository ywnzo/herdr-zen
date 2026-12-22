import assert from "node:assert/strict";
import { execFile, spawnSync, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const bridge = fileURLToPath(new URL("bridge.py", import.meta.url));
const selection = { project: "p", terminal: "t1b" };
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "zen-bridge-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const repo = join(home, "my project"), folder = join(repo, "sub");
  mkdirSync(folder, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  const todo = join(repo, "TODO.md"), sent = join(home, "sent");
  const space = (id, ...contents) => ({ id, name: id, folder, tabs: [{ name: "tab", root: {
    children: contents.map(content => ({ type: "block", content })),
  } }] });
  const docs = {
    "herdr-app": { spaces: [space("q", { terminal: "t2" }), space("p", { terminal: "t1b" },
      { terminal: "t3" }, { terminal: "host/t4" }, { mod: "herdr-zen-chat", props: { chat: "c1" } }),
      { ...space("r", { terminal: "t6" }), machine: "remote" }, space("host/r", { terminal: "t6" })] },
    "zen-folders-v1": { version: 1, children: { root: ["folder:a"], "folder:a": ["folder:b"], "folder:b": ["space:p"] },
      folders: { a: { name: "A" }, b: { name: "B" } } },
  };
  const terminals = ["t1b", "t2", "t3", "host/t4", "t5", "t6"].map(address => ({ address,
    cwd: home, state: address === "t3" ? "finished" : "live", status: { app: "pi", state: "idle" },
    labels: address === "t5" ? { "herdr-chat.chat": "c1" } : {} }));
  writeFileSync(join(home, "hc"), `#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
if args == ['connect']:
    docs, terminals = json.loads(os.environ['FIXTURE'])
    for line in sys.stdin:
        req = json.loads(line)
        result = {'terminals': terminals} if req['method'] == 'terminal.list' else {'value': docs[req['params']['name']]}
        print(json.dumps({'id': req['id'], 'result': result}), flush=True)
elif args[0] == 'read':
    assert 't1b' in args
    print('s'*90000 + 'tail')
elif args[0] in ('send','attach'):
    with open(os.path.join(os.environ['HOME'], 'sent'), 'w') as f: json.dump(args, f)
else: sys.exit(1)
`, { mode: 0o700 });
  const options = () => ({ cwd: home, encoding: "utf8", timeout: 5000,
    env: { HOME: home, PATH: `${home}:/usr/bin:/bin`, TMPDIR: home, FIXTURE: JSON.stringify([docs, terminals]) } });
  function call(request) {
    const result = spawnSync("python3", [existsSync(join(home,"bridge.py"))?join(home,"bridge.py"):bridge], { ...options(),
      input: typeof request === "string" ? request : JSON.stringify({ ...selection, ...request }) });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  function concurrent(request) {
    return new Promise((resolve, reject) => {
      const process = execFile("python3", [bridge], options(), (error, stdout) => error ? reject(error) : resolve(stdout));
      process.stdin.end(JSON.stringify({ ...selection, ...request }));
    }).then(JSON.parse);
  }
  return { call, concurrent, home, repo, todo, sent, terminals, docs,
    attach: (p, t) => spawnSync("python3", [bridge,"attach",p,t], options()) };
}

test("attach checks exact project and terminal before executing hc", t => {
  const { attach, sent } = fixture(t);
  for(const [p,a] of [["p","t3"],["q","t1b"],["p","t1b;id"]]) {
    attach(p,a);
    assert.ok(!existsSync(sent));
  }
  assert.equal(attach("p","t1b").status,0);
  assert.deepEqual(JSON.parse(readFileSync(sent)),["attach","--history","500","--","t1b"]);
});

test("edit, swap and delete respect CRLF, notes, unrelated prose and revisions", t => {
  const { call,todo }=fixture(t);
  writeFileSync(todo,"# Tasks\r\n- [ ] Alpha\r\n  details\r\n- [x] Beta\r\n\r\nProse");
  const change=(op,line,text)=>call({op,line,text,revision:call({op:"read"}).revision});
  assert.ok(change("edit",2,"New\nbody").error);
  assert.ok(change("edit",2,"New").ok);
  assert.ok(change("move",2,"4").ok);
  assert.equal(readFileSync(todo,"utf8"),"# Tasks\r\n- [x] Beta\r\n- [ ] New\r\n  details\r\n\r\nProse");
  assert.ok(change("delete",3).ok);
  assert.equal(readFileSync(todo,"utf8"),"# Tasks\r\n- [x] Beta\r\n\r\nProse");
});

test("only whitelisted usage fields leave host", t => {
  const { call,home }=fixture(t);
  const dir=join(home,".config/herdr-app");
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,"shared.json"),JSON.stringify({"usage-bar.snapshot":{
    codex:{provider:"codex",updated:Date.now()/1000,windows:[{label:"5h",used:13,private:"secret"}]},
    claude:{provider:"claude",updated:0,windows:[{label:"5h",used:13}]}
  }}));
  assert.deepEqual(call({op:"read"}).usage,["Codex 5h · 87% left"]);
});

test("automatic project titles follow terminal cwd, not the initial project folder", t => {
  const { call, docs, terminals } = fixture(t);
  docs["herdr-app"].spaces[1].name = "  ";
  terminals[0].cwd = terminals[4].cwd = "/work/notes/";
  const p = call({op:"list"}).projects[0];
  assert.equal(p.name,"notes");
  assert.equal(p.terminals[1].chat, true);
  terminals[0].cwd = "";
  terminals[4].cwd = "";
  assert.equal(call({op:"list"}).projects[0].name,"sub");
});

test("lists only live local panes, in virtual folder order, including chat labels", t => {
  const { call } = fixture(t);
  const { projects } = call('{"op":"list"}');
  assert.deepEqual(projects.map(p => [p.id, p.name, p.folder]), [["p", "p", "A/B"], ["q", "q", ""]]);
  assert.deepEqual(projects[0].terminals, ["t1b", "t5"].map(address => ({ address, name: "tab", agent: "pi", state: "idle", ...(address==="t5"?{chat:true}:{}) })));
});

test("read bounds the screen, uses project Git root not terminal cwd, and edits only real tasks", t => {
  const { call, todo, home } = fixture(t);
  const source = "---\r\n- [ ] yaml\r\n---\r\n# TODO\r\n~~~\r\n- [ ] code\r\n~~~\r\n<!--\r\n- [ ] hidden\r\n-->\r\n* [X] real\r\n  detail\r\n## Later";
  writeFileSync(todo, source);
  const read = call({ op: "read" });
  assert.deepEqual(read.messages, [], "unverified terminal must not inherit chat history");
  assert.equal(read.branch, "main");
  assert.equal(read.cwd, home);
  assert.ok(read.screen.length <= 64000 && read.screen.trimEnd().endsWith("tail"));
  assert.ok(read.files.includes("TODO.md") && read.changes.includes("?? TODO.md"));
  assert.deepEqual(read.tasks, [{ line: 11, text: "real", done: true }]);
  const toggle = { op: "toggle", revision: read.revision, line: 11 };
  assert.ok(call({ ...toggle, line: 6 }).error);
  assert.deepEqual(call(toggle), { ok: true });
  assert.ok(call(toggle).error);
  const revision = call({ op: "read" }).revision;
  assert.deepEqual(call({ op: "add", revision, text: "new" }), { ok: true });
  assert.equal(readFileSync(todo, "utf8"), source.replace("[X]", "[ ]").replace("## Later", "- [ ] new\r\n## Later"));
});

test("empty repos and plain folders have bounded, project-relative file lists", t => {
  const { call, repo } = fixture(t);
  assert.deepEqual(call({ op: "read" }).files, []);
  rmSync(join(repo, ".git"), { recursive: true });
  writeFileSync(join(repo, "sub", "notes.txt"), "hello");
  const read = call({ op: "read" });
  assert.deepEqual(read.files, ["notes.txt"]);
  assert.deepEqual(read.changes, []);
  assert.equal(read.branch, "");
  const outside = join(repo, "TODO.md");
  assert.deepEqual(call({ op: "add", revision: read.revision, text: "task", path: outside }), { ok: true });
  assert.ok(!existsSync(outside));
  assert.equal(readFileSync(join(repo, "sub", "TODO.md"), "utf8"), "# TODO\n- [ ] task\n\n");
});

test("missing, empty, changed and symlink TODOs cannot be confused", t => {
  const { call, todo, home } = fixture(t);
  const add = { op: "add", revision: call({ op: "read" }).revision, text: "first" };
  assert.ok(call({ ...add, text: "two\nlines" }).error);
  assert.ok(call({ ...add, text: "🌱".repeat(141) }).error);
  writeFileSync(todo, "");
  assert.ok(call(add).error);
  rmSync(todo);
  assert.deepEqual(call(add), { ok: true });
  assert.equal(readFileSync(todo, "utf8"), "# TODO\n- [ ] first\n\n");
  const revision = call({ op: "read" }).revision;
  const other = join(home, "other");
  writeFileSync(other, readFileSync(todo));
  rmSync(todo);
  symlinkSync(other, todo);
  assert.ok(call({ ...add, revision }).error);
  assert.ok(call({ op: "read" }).error);
  assert.equal(readFileSync(other, "utf8"), "# TODO\n- [ ] first\n\n");
});

test("only one writer can publish against a shared revision", async t => {
  const { call, concurrent, todo } = fixture(t);
  writeFileSync(todo, "# TODO\n");
  const { revision } = call({ op: "read" });
  const texts = ["one", "two"];
  const replies = await Promise.all(texts.map(text => concurrent({ op: "add", revision, text })));
  assert.equal(replies.filter(reply => reply.ok).length, 1);
  assert.equal(replies.filter(reply => reply.error).length, 1);
  assert.equal(readFileSync(todo, "utf8"), `# TODO\n- [ ] ${texts[replies.findIndex(reply => reply.ok)]}\n`);
});

test("requires exact current membership and passes text as one literal argument", t => {
  const { call, sent, terminals, home:tHome } = fixture(t);
  const send = { op: "send", text: "--force $(echo unsafe) ' hi" };
  for (const terminal of ["t2", "t3", "host/t4", "tab", "--help", "", null]) assert.ok(call({ ...send, terminal }).error);
  assert.ok(call({ ...send, project: "../p" }).error);
  assert.ok(!existsSync(sent));
  assert.ok(call(send).error);
  assert.ok(call({...send,session:'stale'}).error);
  assert.ok(!existsSync(sent));
  writeFileSync(join(tHome,"bridge.py"),readFileSync(bridge));
  writeFileSync(join(tHome,"history.py"),'def history(row,cursor): return dict(session="verified")');
  send.session="verified";
  assert.deepEqual(call(send), { ok: true });
  assert.deepEqual(JSON.parse(readFileSync(sent)), ["send", "--", "t1b", send.text]);
  terminals[0].state = "finished";
  assert.ok(call(send).error);
});

test("rejects malformed, multiple and oversized requests with one JSON error", t => {
  const { call } = fixture(t);
  for (const input of ["{", "{}{}", "null", { op: "exec" }, { op: "send", text: "x".repeat(80000) }]) {
    assert.equal(typeof call(input).error, "string");
  }
});
