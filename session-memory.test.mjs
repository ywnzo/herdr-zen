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
