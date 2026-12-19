import { appHome, exec, machines, notify, openOverlay, panes, readTextFile, run, spaces, terminals } from "herdr";
import { createdFolderProject } from "./folder-project.js";

const bare = id => id.split("/").at(-1);
const hosts = () => machines().filter(m => m.layout === "ready").map(m => m.name);
const message = title => notify({ title, timeout: 3200 });
const flags = { pi: "--session", codex: "resume", claude: "--resume" };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function launch(row) {
  const [app, flag, value] = row.argv;
  if (!Object.hasOwn(flags, app) || flag !== flags[app] || typeof value !== "string" || !row.folder.startsWith("/")
    || !(uuid.test(value) || app === "pi" && value.startsWith("/") && value.endsWith(".jsonl"))) throw Error("Invalid session");
  return { folder: row.folder, argv: [app, flag, value] };
}

function snapshot(machine) {
  const all = panes();
  const live = new Map(terminals().filter(t => t.state === "live").map(t => [t.address, t]));
  return spaces().filter(s => s.machine === machine).map(space => ({
    id: bare(space.id), name: space.name,
    rows: space.tabs.flatMap(tab => all.filter(p => p.tab === tab.id && live.has(p.terminal)).map(p => {
      const term = live.get(p.terminal);
      return { address: bare(p.terminal), created: term.created_ms, title: p.name || (tab.named ? tab.name : ""),
        shell: Boolean(p.program?.shell && !p.app && !term.report?.app) };
    })),
  }));
}

export class SessionMemory {
  constructor(cx) {
    this.pending = new Set();
    this.warned = new Set();
    cx.timer.after(350, context => this.save(context));
    cx.timer.every(5000, context => this.save(context));
  }

  async request(machine, action, id) {
    if (!hosts().includes(machine)) throw Error("Disconnected");
    this.script ??= await readTextFile(`${appHome()}/mods/herdr-zen/session-memory.py`);
    if (!this.script) throw Error("No session helper");
    const request = { action, id, projects: snapshot(machine), defer: Boolean(id) };
    const result = await exec("python3", ["-I", "-c", this.script, JSON.stringify(request)], { on: machine, timeout: 6500 });
    if (result.code !== 0) throw Error("Session memory unavailable");
    return JSON.parse(result.stdout);
  }

  save(cx) {
    for (const machine of hosts()) {
      if (this.pending.has(machine) || !spaces().some(s => s.machine === machine)) continue;
      this.pending.add(machine);
      cx.spawn(async () => {
        try {
          const recovered = await this.request(machine, "save");
          for (const row of recovered) {
            const project = spaces().find(s => s.machine === machine && bare(s.id) === row.space);
            const term = terminals().find(t => t.address === (machine ? `${machine}/${row.address}` : row.address));
            if (!project || !term?.program?.shell || term.pid !== row.pid || term.report?.app) continue;
            run("tab.new", { space: project.id, ...launch(row), name: row.title || row.argv[0], focus: false });
            message(`Recovered ${row.argv[0]} in a new tab in ${project.name}`);
          }
        } catch {
          if (!this.warned.has(machine)) message(`Session memory unavailable on ${machine || "this computer"}`);
          this.warned.add(machine);
        } finally { this.pending.delete(machine); }
      });
    }
  }

  closeProject(id, cx) {
    const project = spaces().find(space => space.id === id);
    if (!project) return;
    cx.spawn(async () => {
      try { await this.request(project.machine, "save", id); }
      catch { message("Could not save the latest agent sessions"); }
      if (spaces().some(space => space.id === id)) run("space.close", { id });
    });
  }

  picker(cx) {
    cx.spawn(async () => {
      const lists = await Promise.all(hosts().map(async machine => {
        try { return (await this.request(machine, "list")).map(item => ({ ...item, machine })); }
        catch { message(`Cannot read sessions on ${machine || "this computer"}`); return []; }
      }));
      this.choices = lists.flat().sort((a, b) => b.updated - a.updated);
      if (!this.choices.length) return message("No closed agent projects available");
      const entries = this.choices.map(item => ({
        key: `${item.machine || ""}:${item.id}`,
        title: `${item.name} · ${item.machine || "Local"} · ${item.count} session${item.count === 1 ? "" : "s"} · ${new Date(item.updated * 1000).toLocaleString()}`,
      }));
      openOverlay({ mod: "herdr-zen", kind: "popup", at: "top", offset: 46, width: 460,
        props: { menu: { kind: "reopen", entries } } });
    });
  }

  reopen(command, cx) {
    const item = this.choices?.find(row => command === `reopen-agent:${row.machine || ""}:${row.id}`);
    if (!item) return message("Open the project list again");
    this.choices = null;
    cx.spawn(async context => {
      try {
        const { machine, id } = item;
        const saved = await this.request(machine, "open", id);
        if (!hosts().includes(machine)) return message("Machine disconnected");
        if (!saved?.rows?.length) return message("Sessions already open or unavailable");
        const [first, ...others] = saved.rows.map(row => ({ ...launch(row), name: row.title || row.argv[0] }));
        const previous = new Set(spaces().map(s => s.id));
        const mark = `Reopening ${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
        run("space.new", { name: saved.name, folder: first.folder, argv: first.argv, tab: mark, machine: machine ?? "" });
        for (let i = 0; i < 100; i++) {
          await context.sleep(180);
          const found = createdFolderProject(spaces(), previous, machine, mark);
          if (!found) continue;
          run("tab.rename", { id: found.tab, name: first.name });
          for (const tab of others) run("tab.new", { ...tab, space: found.space.id, focus: false });
          if (saved.rows.length < item.count) message("Skipped sessions already open or unavailable");
          return;
        }
        message("Could not locate the reopened project");
      } catch { message("Could not reopen agent project"); }
    });
  }
}
