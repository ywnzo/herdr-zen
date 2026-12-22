import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "zen-memory-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const core = join(home, "herdr-core/default");
  mkdirSync(core, { recursive: true, mode: 0o700 });
  const ids = [1,2,3,4].map(n => `00000000-0000-4000-8000-00000000000${n}`);
  const pi = join(home, `example_${ids[0]}.jsonl`);
  writeFileSync(pi, "{}");
  const terms = {};
  const rows = [];
  function add(n, app, argv) {
    const address = `t${n}`;
    const term = terms[n] = { address, state: "live", pid: n, created_ms: n, keep: true, cwd: home,
      labels: { "herdr.space": "sp1", "herdr.tab": `tb${n}` }, status: { app },
      resume: { words: {}, token: "never-copy" }, argv: ["sh", "private prompt"] };
    if (argv) term.resume.words[n] = { offset: 1, record: { argv, owner: { pid:n }, ancestors: [], reported_cwd: home } };
    rows.push({ address, created: n, title: `Tab ${n}`, shell: false });
    return term;
  }
  const projects = [{ id: "sp1", name: "Project", rows }];
  function run(action, extra = {}) {
    writeFileSync(join(core, "terminals.json"), JSON.stringify({ terminals: terms }), {mode:0o600});
    const source = readFileSync(new URL("./mods/herdr-zen/session-memory.py", import.meta.url), "utf8");
    const result = execFileSync("python3", ["-I", "-c", source, JSON.stringify({ action, projects, ...extra })],
      { env: { ...process.env, HC_SESSION: "default", HOME: home, XDG_STATE_HOME: home } }).toString();
    assert.doesNotMatch(result, /never-copy|private prompt/);
    return JSON.parse(result);
  }
  return { run, add, ids, pi, projects, rows, home, terms };
}

test("checkpoint prunes the final removed agent but retains bounded earlier snapshots", t => {
  const {run,add,projects,rows,ids,home} = fixture(t);
  const term = add(1,"codex",["codex","resume",ids[0]]);
  for (let i=0; i<8; i++) {
    term.resume.words[1].record.argv[2] = ids[i%4];
    assert.deepEqual(run("checkpoint").unsafe, []);
  }
  term.state="finished"; rows.pop(); run("checkpoint"); projects.pop();
  assert.deepEqual(run("list"), []);
  const saved = JSON.parse(readFileSync(join(home,"herdr-zen/default.json"))).sp1;
  assert.equal(saved.rows.length,0);
  assert.equal(saved.previous.length,5);
  assert.equal(saved.previous[0].rows[0].value,ids[3]);
  const earlier=run("history");
  assert.equal(earlier.length,4); // coalesce repeated identities
  assert.deepEqual(run("open",{id:earlier[0].id}).rows[0].argv,["codex","resume",ids[3]]);
});

test("checkpoint flags unidentifiable, missing and replaced terminals before closing", t => {
  const {run,add,ids,terms} = fixture(t);
  const term = add(1,"pi",["pi","--session",ids[0]]);
  assert.equal(run("checkpoint").counts.sp1,1);
  term.resume=null;
  assert.deepEqual(run("checkpoint",{id:"sp1"}).unsafe,["sp1"]);
  term.created_ms++;
  assert.deepEqual(run("checkpoint",{id:"sp1"}).unsafe,["sp1"]);
  delete terms[1];
  assert.deepEqual(run("checkpoint",{id:"sp1"}).unsafe,["sp1"]);
});

test("closing the final agent inside its shell retires it without waiting for a reboot", t => {
  const {run,add,projects,rows,ids} = fixture(t);
  const term=add(1,"codex",["codex","resume",ids[0]]);
  run("checkpoint");
  term.status=null; term.resume=null; rows[0].shell=true;
  assert.equal(run("checkpoint").counts.sp1,0);
  projects.pop(); term.state="finished";
  assert.deepEqual(run("list"),[]);
});

test("a second snapshot cannot start the same conversation while the first is launching", t => {
  const {run,add,projects,ids,rows}=fixture(t);
  const a=add(1,"codex",["codex","resume",ids[0]]);
  const b=add(2,"pi",["pi","--session",ids[1]]);
  run("checkpoint");
  rows.pop(); b.state="finished"; run("checkpoint");
  a.state="finished"; projects.pop();
  const earlier=run("history")[0];
  assert.equal(run("open",{id:"sp1"}).count,1);
  assert.deepEqual(run("open",{id:earlier.id}).rows.map(row=>row.argv[0]),["pi"]);
});

test("incomplete UI snapshots and a stale Pi label cannot discard a live session", t => {
  const {run,add,home,pi,rows,ids} = fixture(t);
  const term=add(1,"pi",["pi","--session",ids[0]]);
  term.labels["herdr-chat.session"]=pi;
  run("checkpoint");
  const pane=rows.pop();
  assert.deepEqual(run("checkpoint").unsafe,["sp1"]);
  rows.push({...pane,session:"/different.jsonl"});
  assert.deepEqual(run("checkpoint").unsafe,["sp1"]);
  assert.equal(JSON.parse(readFileSync(join(home,"herdr-zen/default.json"))).sp1.rows[0].value,pi);
});

test("Zen closes only after a successful, complete, unchanged checkpoint", async () => {
  const source=readFileSync(new URL("./mods/herdr-zen/session-memory.js",import.meta.url),"utf8");
  const code=source.replace(/^import .*$/gm,"").replace("export class SessionMemory","class SessionMemory");
  const project={id:"sp1",machine:null,name:"Example",tabs:[]};
  const calls=[];
  const Memory = new Function("spaces","panes","terminals","notify","run",code+"; return SessionMemory")(
    ()=>[project],()=>[],()=>[],()=>{},(...args)=>calls.push(args));
  const memory=new Memory({timer:{after(){},every(){}}});
  let job;
  const close=async request=>{
    memory.request=request;
    memory.closeProject("sp1",{spawn(fn){ job=fn(); }});
    await job;
  };
  const ok={counts:{sp1:0},unsafe:[]};
  await close(async()=>{throw Error("disk full")});
  await close(async()=>({...ok,unsafe:["sp1"]}));
  await close(async()=>{project.name="Changed";return ok});
  assert.deepEqual(calls,[]);
  await close(async()=>ok);
  assert.deepEqual(calls,[["space.close",{id:"sp1"}]]);
});

test("locked recovery waits and retries without duplicating a live agent", t => {
  const {run,add,pi,home,rows} = fixture(t);
  const term = add(1,"pi",["pi","--session",pi]);
  run("save"); term.pid++; term.status=null; term.resume=null; rows[0].shell=true;
  run("save");
  const file=join(home,"herdr-zen/default.json"), history=JSON.parse(readFileSync(file));
  history.sp1.rows[0].pending.since-=20;
  writeFileSync(file,JSON.stringify(history));
  writeFileSync(pi+".herdr-chat.lock","{}");
  assert.deepEqual(run("save"),[]);
  rmSync(pi+".herdr-chat.lock");
  assert.equal(run("save").length,1);
  assert.deepEqual(run("save"),[]);
});

test("standalone chat and terminal split restore by session, never by arbitrary mod props", t => {
  const {run,add,pi,home,projects,rows,ids} = fixture(t);
  const term = add(1,"codex",["codex","resume",ids[1]]);
  const chat="c-test";
  const chats=join(home,"data/herdr-chat/chats");
  mkdirSync(chats,{recursive:true});
  writeFileSync(join(chats,chat+".json"), JSON.stringify({chat,cwd:home,provider:"pi",sessionFile:pi,token:"never-copy"}));
  projects[0].tabs=[{id:"tb1",name:"One",active:true}];
  rows[0].tab="tb1";
  projects[0].mods=[{pane:"p2",tab:"tb1",mod:"herdr-zen-chat"}];
  const root={type:"row",children:[{content:{terminal:"t1"}},{id:"p2",content:{mod:"herdr-zen-chat",props:{chat,hostEnv:{key:"never-copy"}}}}]};
  const docs=join(home,"herdr-core/default/docs.json");
  writeFileSync(docs,JSON.stringify({"herdr-app":{value:{spaces:[{id:"sp1",tabs:[{id:"tb1",root}]}]}}}));
  assert.equal(run("checkpoint",{appHome:home}).counts.sp1,2);
  projects.pop(); term.state="finished"; writeFileSync(docs,"{}");
  const restored=run("open",{id:"sp1",appHome:home});
  assert.deepEqual(restored.tabs,[{name:"One",active:true,root:{direction:"right",children:[0,1]}}]);
  assert.equal(restored.rows[1].chat,chat);
  assert.equal(restored.rows[1].session,pi);
  assert.doesNotMatch(readFileSync(join(home,"herdr-zen/default.json"),"utf8"),/never-copy/);
});

test("same-directory sessions reopen by exact identity, including switches, without replaying prompts", t => {
  const { run, add, ids, pi, projects, terms, home } = fixture(t);
  add(1, "pi", ["pi", "--session", ids[0]]).labels["herdr-chat.session"] = pi;
  const codex = add(2, "codex", ["codex", "resume", ids[1]]);
  add(3, "claude-code");
  mkdirSync(join(home, ".claude/sessions"), {recursive:true});
  writeFileSync(join(home, ".claude/sessions/3.json"), JSON.stringify({sessionId:ids[2]}));
  run("save");
  codex.resume.words[2].record.argv[2] = ids[3];
  run("save");
  assert.deepEqual(run("list"), []);
  projects.pop();
  assert.deepEqual(run("list"), []); // an offline view is not a closed project
  for (const term of Object.values(terms)) term.state = "finished";
  assert.equal(run("list")[0].count, 3);
  const restored = run("open", { id: "sp1" });
  assert.deepEqual(restored.rows.map(row => row.argv), [["pi", "--session", pi], ["codex", "resume", ids[3]], ["claude", "--resume", ids[2]]]);
  assert.equal(restored.rows[1].title, "Tab 2");
  assert.equal(run("open", { id: "sp1" }), null);
  assert.doesNotMatch(readFileSync(join(home, "herdr-zen/default.json"), "utf8"), /never-copy|private prompt/);
});

test("only a replacement shell after loss triggers fallback once; native recovery wins", t => {
  const { run, add, ids, rows } = fixture(t);
  const term = add(1, "codex", ["codex", "resume", ids[1]]);
  run("save");
  term.pid = 2;
  assert.deepEqual(run("save"), []);
  term.status = null; term.resume = null; rows[0].shell = true;
  assert.deepEqual(run("save"), []); // ordinary exit to the original shell
  term.pid = 3;
  assert.deepEqual(run("save"), []); // intentional exit stays final even on reboot
});

test("kept terminal falling back to a new shell restores the exact session once", t => {
  const { run, add, ids, rows } = fixture(t);
  const term = add(1, "codex", ["codex", "resume", ids[1]]);
  run("save");
  term.pid = 2; term.status = null; term.resume = null; rows[0].shell = true;
  assert.deepEqual(run("save"), []); // allow a slow native resume to finish
  const file = join(term.cwd, "herdr-zen/default.json");
  const history = JSON.parse(readFileSync(file, "utf8"));
  history.sp1.rows[0].pending.since -= 20;
  writeFileSync(file, JSON.stringify(history));
  assert.deepEqual(run("save")[0].argv, ["codex", "resume", ids[1]]);
  assert.deepEqual(run("save"), []);
});

test("already running projects don't appear twice, even if a different tab owns the session", t => {
  const { run, add, ids, projects, terms } = fixture(t);
  add(1, "codex", ["codex", "resume", ids[0]]);
  run("save"); projects.pop(); terms[1].state = "finished";
  add(2, "codex", ["codex", "resume", ids[0]]);
  assert.deepEqual(run("list"), []);
  assert.equal(run("open", {id:"sp1"}), null);
});

test("Claude Code uses the foreground session record even without a status report", t => {
  const { run, add, ids, home, projects, terms } = fixture(t);
  const term = add(1, null);
  term.foreground = {pid:23, name:"claude"};
  mkdirSync(join(home, ".claude/sessions"), {recursive:true});
  writeFileSync(join(home, ".claude/sessions/23.json"), JSON.stringify({sessionId:ids[1]}));
  run("save"); projects.pop(); terms[1].state = "finished";
  assert.deepEqual(run("open", {id:"sp1"}).rows[0].argv, ["claude", "--resume", ids[1]]);
});

test("never guess from cwd, stale labels, arbitrary argv or another Core's terminal", t => {
  const { run, add, ids, projects, terms, pi } = fixture(t);
  add(1,"codex", ["sh", "-c", "private prompt"]).labels["herdr-chat.session"] = pi;
  add(2,"codex", ["codex", "resume", "--last"]);
  add(3,"pi", ["pi", "--session", ids[0]]).created_ms++;
  run("save"); projects.pop();
  for (const term of Object.values(terms)) term.state="finished";
  assert.deepEqual(run("list"), []);
});
