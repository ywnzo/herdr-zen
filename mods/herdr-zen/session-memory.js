import { appHome, exec, machines, notify, openOverlay, panes, readTextFile, run, spaces, terminals } from "herdr";
import { restoreLayout } from "./session-layout.js";

const bare = id => id.split("/").at(-1);
const hosts = () => machines().filter(m => m.layout === "ready").map(m => m.name);
const message = title => notify({ title, timeout: 3200 });
const flags = { pi: "--session", codex: "resume", claude: "--resume" };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function launch(row) {
  if (row.extra === "todo") return { mod: "herdr-zen-todo", props: {} };
  if (row.extra === "shell" && row.folder?.startsWith("/")) return { folder: row.folder };
  if (row.chat && /^[A-Za-z0-9_-]{1,80}$/.test(row.chat) && Object.hasOwn(flags, row.provider)
    && row.session?.startsWith("/") && row.session.endsWith(".jsonl") && row.folder?.startsWith("/")) {
    return { mod: "herdr-zen-chat", props: { chat: row.chat, provider: row.provider, cwd: row.folder, session: row.session } };
  }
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
    tabs: space.tabs.map(tab => ({ id: bare(tab.id), name: tab.name, active: tab.active })),
    mods: space.tabs.flatMap(tab => all.filter(p => p.tab === tab.id && p.mod)
      .map(p => ({ tab: bare(tab.id), pane: bare(p.pane), mod: p.mod }))),
    rows: space.tabs.flatMap(tab => all.filter(p => p.tab === tab.id && live.has(p.terminal)).map(p => {
      const term = live.get(p.terminal);
      return { address: bare(p.terminal), tab: bare(tab.id), agent: Boolean(p.program?.agent || p.app || term.report?.app),
        session: term.labels?.["herdr-chat.session"], created: term.created_ms, title: p.name || (tab.named ? tab.name : ""),
        shell: Boolean(p.program?.shell && !p.app && !term.report?.app) };
    })),
  }));
}

export class SessionMemory {
  constructor(cx) {
    this.pending = new Set();
    this.closing = new Set();
    this.health = new Map();
    cx.timer.after(350, context => this.save(context));
    cx.timer.every(2000, context => this.save(context));
    // Catch Pi switches and pane changes without starting a helper on each UI tick.
    cx.timer.every(500, context => {
      const signature = JSON.stringify(terminals().map(t => [t.address, t.pid, t.state, t.labels?.["herdr-chat.session"]]));
      if (this.signature !== undefined && this.signature !== signature) this.save(context);
      this.signature = signature;
    });
  }

  async request(machine, action, id, projects = snapshot(machine)) {
    if (!hosts().includes(machine)) throw Error("Disconnected");
    this.script ??= await readTextFile(`${appHome()}/mods/herdr-zen/session-memory.py`);
    if (!this.script) throw Error("No session helper");
    const request = { action, id, projects, defer: Boolean(id), appHome: machine ? null : appHome() };
    const result = await exec("python3", ["-I", "-c", this.script, JSON.stringify(request)], { on: machine, timeout: 6500 });
    if (result.code !== 0) throw Error("Session memory unavailable");
    return JSON.parse(result.stdout);
  }

  status(machine, text, warning, cx) {
    if (this.health.get(machine)?.text === text) return;
    this.health.set(machine, { text, warning });
    cx.notify();
  }

  save(cx) {
    for (const machine of hosts()) {
      if (this.pending.has(machine) || this.closing.has(machine) || !spaces().some(s => s.machine === machine)) continue;
      this.pending.add(machine);
      cx.spawn(async context => {
        try {
          const { recovered, counts, unsafe } = await this.request(machine, "checkpoint");
          const count = Object.values(counts).reduce((sum, n) => sum + n, 0);
          this.status(machine, unsafe.length ? `Session save incomplete in ${unsafe.length} project(s)`
            : `${count} agent session${count === 1 ? "" : "s"} saved`, Boolean(unsafe.length), context);
          for (const row of recovered) {
            const project = spaces().find(s => s.machine === machine && bare(s.id) === row.space);
            const term = terminals().find(t => t.address === (machine ? `${machine}/${row.address}` : row.address));
            if (!project || !term?.program?.shell || term.pid !== row.pid || term.report?.app) continue;
            run("tab.new", { space: project.id, ...launch(row), name: row.title || row.argv[0], focus: false });
            message(`Recovered ${row.argv[0]} in a new tab in ${project.name}`);
          }
        } catch {
          this.status(machine, "Session memory unavailable", true, context);
        } finally { this.pending.delete(machine); }
      });
    }
  }

  closeProject(id, cx) {
    const project = spaces().find(space => space.id === id);
    if (!project || this.closing.has(project.machine)) return;
    this.closing.add(project.machine);
    cx.spawn(async context => {
      const capture = () => snapshot(project.machine).filter(p => p.id === bare(id));
      try {
        while (this.pending.has(project.machine)) await context.sleep(100);
        const before = capture();
        if (!before.length) return;
        const { unsafe, counts } = await this.request(project.machine, "checkpoint", bare(id), before);
        if (unsafe.length || !Object.hasOwn(counts, bare(id)) || JSON.stringify(before) !== JSON.stringify(capture())) {
          return message("Project kept open — sessions changed or could not be verified. Try again.");
        }
      } catch { return message("Project kept open — could not save agent sessions"); }
      finally { this.closing.delete(project.machine); }
      run("space.close", { id });
    });
  }

  picker(cx, earlier = false) {
    cx.spawn(async () => {
      const lists = await Promise.all(hosts().map(async machine => {
        try { return (await this.request(machine, earlier ? "history" : "list")).map(item => ({ ...item, machine })); }
        catch { message(`Cannot read sessions on ${machine || "this computer"}`); return []; }
      }));
      this.choices = lists.flat().sort((a, b) => b.updated - a.updated);
      if (!this.choices.length) return message(earlier ? "No earlier sessions available" : "No closed agent projects available");
      const entries = this.choices.map(item => ({
        key: `${item.machine || ""}:${item.id}`,
        title: `${earlier ? new Date(item.updated * 1000).toLocaleString() + " · " : ""}${item.name} · ${item.machine || "Local"} · ${item.count} session${item.count === 1 ? "" : "s"}${earlier ? "" : " · " + new Date(item.updated * 1000).toLocaleString()}`,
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
        await restoreLayout(saved, machine, context, { spaces, panes, run, launch });
        if (saved.count < item.count) message("Skipped sessions already open or unavailable");
      } catch { message("Could not reopen agent project"); }
    });
  }
}
