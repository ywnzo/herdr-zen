import { View, div, svg } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import {
  checking, closeOverlay, focused, layout, machines, nextCommand, notify,
  openOverlay, panes, props, run, setAgentOrder, setShared, shared, spaces, terminals, theme,
} from "herdr";
import { sessionStatusLabel, launcherSummary, sidebarModel, sidebarRootActions } from "./model.js";
import { sessionsNow } from "./sessions.js";
import {
  deviceSections, dropProject, FOLDERS_KEY, projectPosition, projectUndo,
  reorderProject, saveFolder, undoProjectMove,
} from "./folders.js";
import { Editor, loadFolders, PROJECT_COLORS, resolveColor, SESSION_COLORS } from "./editor.js";
import { ProjectDrag } from "./drag.js";
import { agentTitle, previousSession, rememberSession } from "./switcher-model.js";
import { Switcher } from "./switcher.js";
import { WorkspaceSwitcher } from "./workspace.js";
import { launcherIndicator } from "./launcher-indicator.js";
import { statusIndicator } from "./status-indicator.js";
import { TODO_MOD, todoTarget, todoVisible } from "./todo-launch.js";
import { createdFolderProject, folderMachine, placeNewFolderProject } from "./folder-project.js";
import { FolderSync } from "./folder-sync.js";
import { sleepIndicator } from "./sleep-indicator.js";
import { completedChildren, projectSleepStates, zenChat, projectSleepPlan, ACTION, KEEP, SLEEP, TIMEOUT, sleepDelay } from "./hibernate.js";
import { SessionMemory } from "./session-memory.js";

const MOD = "herdr-zen";
const UNDO = "herdr-zen.project-undo";
const COLLAPSED = "herdr-zen.collapsed-devices";
const IDLE = "herdr-zen.show-idle";
const NEW_FOLDER_PROJECT = "new-project-in-folder:";

function setDeviceCollapsed(machine, collapsed) {
  const folded = new Set(shared(COLLAPSED) ?? []);
  if (collapsed) folded.add(machine);
  else folded.delete(machine);
  setShared(COLLAPSED, [...folded]);
}

function showIdle(id) {
  return shared(IDLE)?.[id] === true;
}

function toggleIdle(id) {
  const choices = { ...(shared(IDLE) ?? {}) };
  if (choices[id]) delete choices[id];
  else choices[id] = true;
  setShared(IDLE, choices);
}

function updateFolderFold(id, folded) {
  const tree = loadFolders();
  if (tree.folders[id] && Boolean(tree.folders[id].folded) !== folded) {
    setShared(FOLDERS_KEY, saveFolder(tree, id, { folded }));
  }
}

function saveProjectMove(tree, next) {
  if (next === tree) return;
  setShared(FOLDERS_KEY, next);
  setShared(UNDO, projectUndo(tree, next));
  notify({ title: "Project moved", body: "Click to undo", timeout: 5000,
    action: { name: "herdr-zen.undo-move" } });
}

function undoLastMove() {
  const changes = shared(UNDO);
  if (!changes?.length) return;
  const tree = loadFolders();
  const previous = undoProjectMove(tree, changes);
  setShared(UNDO, null);
  if (previous !== tree) setShared(FOLDERS_KEY, previous);
  notify({ title: previous === tree ? "Project order changed since the move" : "Project move undone", timeout: 2200 });
}

function nextAttention() {
  const { attention } = sidebarModel(spaces(), sessionsNow(), false);
  if (!attention.length) return notify({ title: "No agents need attention", timeout: 1800 });
  const focused = attention.findIndex(agent => agent.focused);
  run("agent.focus", { terminal: attention[(focused + 1) % attention.length].address });
}

function sleepChat(address) {
  const term = terminals().find(t => t.address === address);
  return zenChat(term);
}

function requestPower(chat, address, action, project = null) {
  setShared(ACTION + chat, { action, address, project, until: Date.now() + 5000 });
}

function icon(name, size, color) {
  return svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_shrink_0().text_color(color);
}

function openEditor(target) {
  openOverlay({ mod: MOD, kind: "dialog", width: 322, props: { editor: target } });
}

function label(text) {
  return div().flex_1().min_w(0).truncate().child(text);
}

export default class ZenSidebar extends View {
  init(_props, cx) {
    if (props()?.switcher) {
      this.switcher = new Switcher(props().switcher, props().overlay, cx);
      return;
    }
    this.recent = [];
    if (props()?.menu) {
      this.menuIndex = 0;
      this.menuFocus = cx.focus_handle();
      this.menuFocus.focus();
      return;
    }
    this.drag = new ProjectDrag(
      (id, target, side) => {
        const tree = loadFolders();
        return dropProject(tree, spaces(), id, target, side) !== tree;
      },
      (id, target, side) => {
        const tree = loadFolders();
        const next = dropProject(tree, spaces(), id, target, side);
        if (next !== tree && target.startsWith("folder:")) {
          saveProjectMove(tree, saveFolder(next, target.slice(7), { folded: false }));
        } else {
          saveProjectMove(tree, next);
        }
      },
      id => updateFolderFold(id, false),
    );
    if (props()?.workspace) {
      this.workspace = new WorkspaceSwitcher(props().workspace, props().overlay, {
        drag: this.drag,
        fold: updateFolderFold,
        dropRow: (...args) => this.dropRow(...args),
        menu: (menu, controls) => this.menuItems(menu, controls),
      }, cx);
      return;
    }
    if (props()?.editor) {
      this.editor = new Editor(props().editor, props().overlay, cx);
      return;
    }
    if (props()?.attention || checking()) return;
    this.memory = new SessionMemory(cx);
    this.folderSync = new FolderSync();
    cx.timer.after(100, context => this.folderSync.fetch(context));
    cx.timer.every(3500, context => this.folderSync.fetch(context));
    cx.spawn(async context => {
      for (;;) {
        const command = await nextCommand();
        if (command.startsWith(NEW_FOLDER_PROJECT)) {
          this.newProjectInFolder(command.slice(NEW_FOLDER_PROJECT.length), context);
          continue;
        }
        if (command === "new-folder") {
          openEditor({ kind: "newFolder" });
          continue;
        }
        if (command === "edit-session") {
          const agent = sessionsNow().find(agent => agent.focused);
          if (agent) this.editSession(agent, spaces().find(space => space.id === agent.space));
          else notify({ title: "Focus an agent session first", timeout: 1800 });
          continue;
        }
        if (command === "edit-project") {
          const project = spaces().find(space => space.active);
          if (project) this.editProject(project);
          continue;
        }
        if (command.startsWith("close-agent-project:")) this.memory.closeProject(command.slice("close-agent-project:".length), context);
        if (command === "reopen-project") this.memory.picker(context);
        if (command === "session-history") this.memory.picker(context, true);
        if (command.startsWith("reopen-agent:")) this.memory.reopen(command, context);
        if (command === "next-attention") nextAttention();
        if (command === "quick-switcher") this.openSwitcher();
        if (command === "todo" || command === "toggle-todo") this.openTodo(command === "toggle-todo");
        if (command === "previous-session") this.jumpBack();
        if (command === "finished") {
          openOverlay({ mod: "herdr-zen-quiet", kind: "popup", at: "top", offset: 46, width: 460, props: { inbox: true } });
        }
        if (command === "presets") {
          const window = shared("herdr-zen-presets.window");
          if (window) {
            closeOverlay(window);
            setShared("herdr-zen-presets.window", null);
          } else {
            openOverlay({ mod: "herdr-zen-presets", kind: "popup", at: "top", offset: 46, width: 470 });
          }
        }
        if (command === "undo-move") undoLastMove();
        if (command === "sidebar-menu") this.openMenu("sidebar", null);
      }
    });
  }

  close() {
    this.workspace?.saveResume();
  }

  recordFocus(sessions) {
    const terminal = focused()?.terminal;
    const current = sessions.find(agent => agent.address === terminal || agent.focused)?.address ?? null;
    this.recent = rememberSession(this.recent, current);
    return current;
  }

  openSwitcher() {
    const current = this.recordFocus(sessionsNow());
    if (props()?.launcher) {
      openOverlay({ mod: MOD, kind: "popup", at: "top", offset: 46, width: 560, height: 0.76,
        props: { workspace: { recent: this.recent, current } } });
      return;
    }
    openOverlay({ mod: MOD, kind: "popup", at: "top", offset: 40, width: 490,
      props: { switcher: { recent: this.recent, current } } });
  }

  openTodo(toggle = false) {
    const space = spaces().find(space => space.active);
    const allPanes = panes();
    const target = todoTarget(space, allPanes, focused()?.pane);
    if (!target) return notify({ title: "Open a project tab first", timeout: 2000 });
    const inMode = shared("layout") === "herdr-zen-mode";
    if (inMode) run("layout.switch", { name: "herdr-zen-focus" });
    if (target.pane) {
      this.todoPending = null;
      if (!inMode && toggle && todoVisible(space, allPanes)) return run("pane.close", { pane: target.pane });
      if (!space.tabs.find(tab => tab.id === target.tab)?.active) run("tab.select", { id: target.tab });
      const coversTodo = allPanes.find(pane => pane.tab === target.tab && pane.pane !== target.pane && pane.zoomed);
      if (coversTodo) run("pane.zoom", { pane: coversTodo.pane });
      run("pane.focus", { pane: target.pane });
    } else {
      if (this.todoPending?.space === space.id && Date.now() < this.todoPending.until) return;
      this.todoPending = { space: space.id, until: Date.now() + 700 };
      run("pane.split", { pane: target.anchor, direction: "right", mod: TODO_MOD, props: { spaceId: space.id } });
    }
  }

  newProjectInFolder(folderId, cx) {
    const machine = folderMachine(loadFolders(), folderId);
    if (machine === undefined) return notify({ title: "That folder no longer exists", timeout: 2200 });
    const before = spaces();
    const active = before.find(space => space.active)?.id;
    const previous = new Set(before.map(space => space.id));
    // run() cannot return the new ID. Mark its first tab so a different
    // project created or focused concurrently is never put into this folder.
    const mark = `Opening project ${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
    const until = Date.now() + 20000;
    const find = context => {
      const created = createdFolderProject(spaces(), previous, machine, mark);
      if (!created) {
        if (Date.now() < until) context.timer.after(180, find);
        else notify({ title: "Couldn’t locate the new project", timeout: 2400 });
        return;
      }
      const tree = loadFolders();
      const next = placeNewFolderProject(tree, created.space, folderId);
      if (next !== tree) setShared(FOLDERS_KEY, next);
      if (!next.children[`folder:${folderId}`]?.includes(`space:${created.space.id}`)) {
        notify({ title: "The new project opened outside the folder", timeout: 2400 });
      }
      run("tab.rename", { id: created.tab, name: "" });
      if (spaces().find(space => space.active)?.id === active) run("space.select", { id: created.space.id });
    };
    run("space.new", { tab: mark, machine: machine ?? "", focus: false });
    cx.timer.after(120, find);
  }

  jumpBack() {
    const sessions = sessionsNow();
    const address = previousSession(this.recent, sessions, this.recordFocus(sessions));
    if (address) run("agent.focus", { terminal: address });
    else notify({ title: "No previous live session", timeout: 1800 });
  }

  heading(text, color) {
    return div().h(28).px(8).flex().items_center().text_size(11.5)
      .font_semibold().text_color(color).child(text);
  }

  editSession(agent, project, edit = openEditor, cx) {
    if (!agent.pane) return;
    edit({ kind: "session", id: agent.pane, name: agentTitle(agent, project),
      color: shared(SESSION_COLORS)?.[agent.pane] ?? null }, cx);
  }

  editProject(space, edit = openEditor, cx) {
    edit({ kind: "project", id: space.id, name: space.name,
      color: shared(PROJECT_COLORS)?.[space.id] ?? null }, cx);
  }

  openMenu(kind, id, event, cx) {
    cx?.stop_propagation();
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
    openOverlay({ mod: MOD, kind: "popup", at: event?.position ?? "pointer", width: 202, props: { menu: { kind, id } } });
  }

  menuItems(menu, workspace) {
    const projects = spaces();
    const sessions = sessionsNow();
    const edit = workspace?.edit ?? openEditor;
    const leave = (command, args) => {
      workspace?.close();
      run(command, args);
    };
    if (menu.kind === "reopen") return menu.entries.map(({ title, key }) =>
      [title, () => leave(`${MOD}.reopen-agent:${key}`)]);
    if (menu.kind === "timeout") return [15, 30, 60, 0].map(minutes =>
      [minutes ? `After ${minutes} minutes` : "Never", () => setShared(TIMEOUT, minutes)]);
    if (menu.kind === "project-sleep") return [
      ["Cancel", () => {}],
      ["Hibernate project", () => {
        const targets = projectSleepPlan(menu.id, sessionsNow(), terminals(), shared, menu.targets);
        if (!targets.length) return notify({ title: "No eligible sessions left in this project." });
        for (const t of targets) {
          if (t.chat) requestPower(t.chat, t.address, t.action, menu.id);
          else run(`herdr-zen-chat-switch.sleep:${t.pane}:${t.address}:${t.created}:${menu.id}:${t.children}`);
        }
      }],
    ];
    if (menu.kind === "upgrade") return [
      ["Cancel", () => {}],
      ["Restart and hibernate", () => requestPower(menu.chat, menu.id, "upgrade")],
    ];
    if (menu.kind === "hibernate") return [
      ["Cancel", () => {}],
      ["Hibernate in Terminal", () => run(`herdr-zen-chat-switch.sleep:${menu.pane}:${menu.id}:${menu.created}::${menu.children || ""}`)],
    ];
    if (menu.kind === "session") {
      const session = sessions.find(agent => agent.address === menu.id);
      if (!session) return [];
      const term = terminals().find(t => t.address === session.address);
      const token = term?.labels?.["herdr-zen.sleep"];
      const chat = sleepChat(session.address);
      const sleeping = chat && shared(SLEEP + chat);
      const kept = chat && shared(KEEP + chat);
      return [
        ["Focus session", () => leave("agent.focus", { terminal: session.address })],
        ...(chat ? [
          ...(["idle", "done"].includes(session.status) ? [[sleeping ? "Wake session" : "Hibernate now",
            () => requestPower(chat, session.address, sleeping ? "wake" : "sleep")]] : []),
          [kept ? "Allow hibernation" : "Keep awake", () => {
            setShared(KEEP + chat, !kept);
            if (!kept && sleeping) requestPower(chat, session.address, "wake");
          }],
        ] : token ? [["Wake session", () => leave("herdr-zen-chat-switch.wake:" + session.address)]]
          : [["Hibernate…", () => {
            const children = completedChildren(session.address, terminals());
            const reason = session.address.includes("/") ? "Only local Linux terminals can hibernate."
              : term?.parent ? "Subagents cannot hibernate independently."
              : children === null || (children && term?.labels?.["herdr-chat.chat"]) ? "Finish or close active subagents first."
              : term?.labels?.["herdr-chat.chat"] && !term.argv?.some(a => a.endsWith("/herdr-chat-host")) ? "Open the saved session in Zen Chat first."
              : term?.labels?.["herdr-chat.tui"] || term?.labels?.["herdr-chat.zen-tui"] ? "Linked terminals cannot hibernate independently."
              : !["idle", "done"].includes(session.status) ? "Wait until the session is idle."
              : !term || !term.labels?.["herdr-chat.chat"] && !["pi", "codex"].includes(session.app) ? "Terminal hibernation supports Pi and Codex."
              : null;
            if (reason) return notify({ title: "Cannot hibernate", body: reason });
            workspace?.close();
            openOverlay({ mod: MOD, kind: "dialog", width: 336,
              props: { menu: { kind: term.labels?.["herdr-chat.chat"] ? "upgrade" : "hibernate", chat: term.labels?.["herdr-chat.chat"], id: session.address, pane: session.pane, created: term.created_ms, children } } });
          }]]),
        ["Edit session…", cx => this.editSession(session, projects.find(space => space.id === session.space), edit, cx)],
      ];
    }

    const tree = loadFolders();
    if (menu.kind === "folder") {
      const folder = tree.folders[menu.id];
      if (!folder) return [];
      return [
        ["New project", () => leave(`${MOD}.${NEW_FOLDER_PROJECT}${menu.id}`)],
        [folder.folded ? "Expand folder" : "Collapse folder", cx => {
          updateFolderFold(menu.id, !folder.folded);
          workspace?.browse(cx);
        }],
        ["New subfolder…", cx => edit({ kind: "newFolder", parent: menu.id }, cx)],
        ["Edit folder…", cx => edit({ kind: "folder", id: menu.id, name: folder.name, color: folder.color }, cx)],
        ["Delete folder…", cx => edit({ kind: "deleteFolder", id: menu.id, name: folder.name }, cx), "danger"],
      ];
    }
    if (menu.kind === "project") {
      const space = projects.find(project => project.id === menu.id);
      if (!space) return [];
      const { index, count } = projectPosition(tree, projects, space);
      const move = (offset, cx) => {
        const current = loadFolders();
        saveProjectMove(current, reorderProject(current, spaces(), space, offset));
        workspace?.browse(cx);
      };
      return [
        ["Open project", () => leave("space.select", { id: space.id })],
        ["Edit project…", cx => this.editProject(space, edit, cx)],
        ...(index > 0 ? [["Move up", cx => move(-1, cx)]] : []),
        ...(index >= 0 && index < count - 1 ? [["Move down", cx => move(1, cx)]] : []),
        ...(!workspace && sessions.some(agent => agent.space === space.id && agent.status === "idle" && !agent.focused)
          ? [[showIdle(space.id) ? "Hide idle sessions" : "Show idle sessions", () => toggleIdle(space.id)]] : []),
        ...(!space.machine ? [["Hibernate project…", () => {
          const targets = projectSleepPlan(space.id, sessionsNow(), terminals(), shared);
          if (!targets.length) return notify({ title: "No eligible idle sessions in this project." });
          workspace?.close();
          openOverlay({ mod: MOD, kind: "dialog", width: 360,
            props: { menu: { kind: "project-sleep", id: space.id, name: space.name, targets } } });
        }]] : []),
        ["Close project…", () => leave(`${MOD}.close-agent-project:${space.id}`), "danger"],
      ];
    }
    if (workspace) return [
      ["New project", () => leave("space.new")],
      ["Reopen agent project…", () => leave(`${MOD}.reopen-project`)],
      ["New chat…", () => leave("mod.open", { name: "herdr-zen-chat" })],
      ["New folder…", cx => edit({ kind: "newFolder" }, cx)],
      ["Previous session", () => leave("herdr-zen.previous-session")],
      ...(shared(UNDO)?.length ? [["Undo project move", cx => { undoLastMove(); workspace.browse(cx); }]] : []),
      ["Machines…", () => {
        workspace.close();
        openOverlay({ mod: "sheet-side", kind: "popup", at: "top", offset: 46, width: 230, height: 300,
          props: { menu: "machines" } });
      }],
      ["Settings…", () => leave("app.settings")],
      ["Switch to Herdr Zen with sidebar", () => leave("layout.switch", { name: "herdr-zen" })],
    ];
    const action = {
      "new-project": () => run("space.new"),
      "reopen-project": () => run(`${MOD}.reopen-project`),
      "new-folder": () => openEditor({ kind: "newFolder" }),
      "undo-move": undoLastMove,
    };
    const mins = sleepDelay(shared(TIMEOUT)) / 60000;
    return sidebarRootActions(Boolean(shared(UNDO)?.length))
      .map(item => [item.label, action[item.id], item.section])
      .concat([[`Hibernate: ${mins ? mins + " min" : "Never"}…`, () => openOverlay({
        mod: MOD, kind: "popup", at: "pointer", width: 202, props: { menu: { kind: "timeout" } },
      })]]);
  }

  renderMenu(menu, t) {
    const items = this.menuItems(menu);
    if (!items.length) return div().p(10).bg(t.popover).text_color(t.muted).child("This item is no longer available.");
    const picked = Math.min(this.menuIndex, items.length - 1);
    const close = () => closeOverlay(props().overlay);
    const runItem = (index, cx) => {
      close();
      items[index]?.[1](cx);
    };
    return v_flex().id("zen-context").track_focus(this.menuFocus).w_full().p(4).gap(1)
      .when(menu.kind === "project-sleep", el => el.child(v_flex().p(10).gap(6)
        .child(div().font_semibold().truncate().child(`Hibernate ${menu.name}?`))
        .child(div().text_size(13).text_color(t.muted).child(
          `Try to hibernate ${menu.targets.length} idle session${menu.targets.length === 1 ? "" : "s"} across all tabs. Busy sessions and chats marked Keep awake stay running.`))
        .when(menu.targets.some(t => t.action === "terminal"), box => box.child(div().text_size(13)
          .child("Unsent terminal input and terminal state will be lost.")))
        .when(menu.targets.some(t => t.action === "upgrade"), box => box.child(div().text_size(13)
          .child("Older chats will restart from saved history. Don’t send messages during restart.")))))
      .when(menu.kind === "upgrade", el => el.child(v_flex().p(10).gap(6)
        .child(div().font_semibold().child("Restart this chat once?"))
        .child(div().text_size(13).text_color(t.muted).child("Zen will reopen the saved conversation in this pane with hibernation enabled. In-memory agent state will be lost. Don’t send messages during restart."))))
      .when(menu.kind === "hibernate", el => el.child(v_flex().p(10).gap(6)
        .child(div().font_semibold().child("Hibernate this terminal?"))
        .child(div().text_size(13).text_color(t.muted).child("Zen will stop the agent and reopen its saved conversation in this pane. Unsent input and terminal state will be lost."))))
      .when(Boolean(menu.children || menu.targets?.some(t => t.children)), el => el.child(div().px(10).pb(8).text_size(13)
        .child("Finished subagents will close with their parent and won’t reopen.")))
      .when(menu.kind === "reopen", el => el.max_h(400).overflow_y_scrollbar())
      .bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") close();
        else if (e.key === "enter") runItem(picked, cx);
        else if (e.key === "down" || e.key === "up") {
          this.menuIndex = (picked + (e.key === "down" ? 1 : -1) + items.length) % items.length;
          cx.notify();
        } else return;
        cx.stop_propagation();
      })
      .children(items.map(([text, _run, section], index) => v_flex().gap(2).flex_shrink_0()
        .when(Boolean(section && index), el => el.child(div().h(1).mx(5).my(2).bg(t.border)))
        .child(Button.new(`zen-context-${index}`).h_flex()
          .w_full().h(27).px(8).rounded(4).items_center().justify_start().text_size(12.5)
          .accessibility_label(text).when(section === "danger", el => el.text_color(t.blocked))
          .when(index === picked, el => el.bg(t.selected))
          .hover(el => el.bg(t.hover)).child(label(text)).on_click((_e, cx) => runItem(index, cx)))));
  }

  agentRow(agent, project, attention, t) {
    const name = agentTitle(agent, project);
    const term = terminals().find(t => t.address === agent.address);
    const chat = zenChat(term);
    const sleeping = agent.app === "zen-sleep" || (chat && shared(SLEEP + chat) && agent.status === "idle");
    const status = sleeping ? "Hibernating" : sessionStatusLabel(agent.status, term?.status) ?? "Agent";
    const context = attention ? `${status} · ${project?.name ?? agent.space_name}` : status;
    const tooltip = `${name} · ${context}`;
    const color = resolveColor(t, shared(SESSION_COLORS)?.[agent.pane]);
    return Button.new(`zen-${attention ? "attention" : "agent"}-${agent.address}`).h_flex().items_center().justify_start()
      .w_full().h(attention ? 38 : 28).px(8).gap(8).rounded(6).flex_shrink_0()
      .text_color(agent.status === "idle" ? t.muted : t.foreground)
      .when(agent.focused, el => el.bg(t.selected))
      .hover(el => el.bg(t.hover).text_color(t.foreground))
      .accessibility_label(tooltip).tooltip(tooltip)
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(label(name).text_size(12.5).when(Boolean(color), el => el.text_color(color)))
        .when(attention, el => el.child(label(context).text_size(11).text_color(t.muted))))
      .child(sleeping ? svg("mods/herdr-zen/moon.svg").size(14).text_color(t.muted) : statusIndicator(agent.status, t))
      .on_mouse_down("right", (event, cx) => this.openMenu("session", agent.address, event, cx))
      .on_click(() => {
        if (props()?.overlay) closeOverlay(props().overlay);
        if (sleeping) requestPower(chat, agent.address, "wake");
        run("agent.focus", { terminal: agent.address });
      });
  }

  projectRow(project, narrow, t, asleep) {
    const { space, working } = project;
    const state = space.machine ? ` · ${space.machine}` : "";
    const status = working ? ` · ${working} working` : "";
    const caption = `${space.name}${state}${status}${asleep ? ` · ${asleep.label}` : ""}`;
    const color = resolveColor(t, shared(PROJECT_COLORS)?.[space.id]);
    return Button.new(`zen-project-${space.id}`).h_flex().items_center()
      .w_full().h(31).px(narrow ? 0 : 8).gap(8).rounded(6).flex_shrink_0()
      .text_color(space.active ? t.foreground : t.muted)
      .hover(el => el.bg(t.hover).text_color(t.foreground))
      .accessibility_label(caption).tooltip(caption)
      .when(narrow, el => el.justify_center().child(div().text_size(13).font_semibold()
        .child(Array.from(space.name.trim())[0]?.toUpperCase() ?? "·")))
      .when(!narrow, el => el.justify_start().child(icon("layers", 14,
        color ?? (space.active ? t.foreground : t.dim)))
        .child(label(space.name).text_size(13).when(space.active, text => text.font_semibold())))
      .when(Boolean(asleep), el => el.child(sleepIndicator(asleep, t)))
      .when((narrow ? working : project.hiddenWorking) > 0, el => el.child(statusIndicator("working", t)))
      .on_mouse_down("right", (event, cx) => this.openMenu("project", space.id, event, cx))
      .on_click(() => {
        if (!this.drag.suppressClick) run("space.select", { id: space.id });
      });
  }

  dropRow(element, key, t, projectId = null) {
    const side = this.drag.target?.key === key ? this.drag.target.side : null;
    const line = () => div().absolute().left(0).right(0).h(1).rounded_full().bg(t.accent);
    return element.relative()
      .when(side === "into", el => el.bg(t.hover).rounded(6))
      .when(side === "before", el => el.child(line().top(0)))
      .when(side === "after", el => el.child(line().bottom(0)))
      .when(Boolean(projectId), el => el
        .cursor_grab()
        .when(this.drag.active && this.drag.pending?.id === projectId, source => source.cursor_grabbing().opacity(0.55))
        .on_mouse_down("left", event => this.drag.press(projectId, event.position)))
      .on_mouse_move((event, cx) => this.drag.hover(key, event, cx))
      .on_hover((hovered, cx) => { if (!hovered) this.drag.leave(key, cx); })
      .on_mouse_up("left", (event, cx) => this.drag.release(key, event, cx));
  }

  folderRow(row, t) {
    const { folder, key } = row;
    const id = key.slice(7);
    return Button.new(`zen-folder-${id}`).h_flex().items_center().justify_start()
      .w_full().h(29).px(8).gap(7).rounded(6).text_color(t.muted).hover(el => el.bg(t.hover).text_color(t.foreground))
      .accessibility_label(`${folder.name}, ${folder.folded ? "collapsed" : "expanded"}`)
      .child(icon("folder", 14, resolveColor(t, folder.color) ?? t.muted))
      .child(label(folder.name).text_size(12.5))
      .child(icon(folder.folded ? "chevron-right" : "chevron-down", 10, t.dim))
      .on_mouse_down("right", (event, cx) => this.openMenu("folder", id, event, cx))
      .on_click(() => {
        if (this.drag.suppressClick) return;
        updateFolderFold(id, !folder.folded);
      });
  }

  render() {
    if (this.editor) return this.editor.render();
    const t = theme();
    if (this.workspace) return this.workspace.render(t);
    if (this.switcher) return this.switcher.render(t);
    if (props()?.menu) return this.renderMenu(props().menu, t);
    const spacesNow = spaces();
    const activeId = spacesNow.find(space => space.active)?.id;
    const sessions = sessionsNow();
    if (!props()?.attention) this.recordFocus(sessions);
    const view = sidebarModel(spacesNow, sessions, showIdle(activeId));
    if (props()?.launcher) {
      const { status, blocked, done, working, idle } = launcherSummary(view.attention, sessions);
      const title = `Open launcher (Ctrl+Space) · ${blocked} need attention · ${done} finished · ${working} running · ${idle} idle`;
      const compact = props()?.compactHeader === true;
      return h_flex().size_full().pt(compact ? 0 : 11).pl(5).items_center().justify_center()
        .child(Button.new("zen-workspace-launcher").size(compact ? 26 : 29).rounded(6).text_color(t.muted)
          .hover(el => el.bg(t.hover).text_color(t.foreground)).focus(el => el.bg(t.selected))
          .accessibility_label(title).tooltip(title)
          .child(launcherIndicator(t, status, { alsoFinished: done > 0, idleIcon: true }))
          .on_click(() => this.openSwitcher()));
    }
    const byId = new Map(spacesNow.map(space => [space.id, space]));
    const attention = view.attention.map(agent => this.agentRow(agent, byId.get(agent.space), true, t));

    if (props()?.attention) {
      return v_flex().id("zen-attention-popup").size_full().p(8).bg(t.popover)
        .overflow_y_scrollbar().child(this.heading("Needs attention", t.foreground)).children(attention);
    }

    const sidebar = layout()?.children?.find(node => node.id === "sidebar");
    const narrow = (sidebar?.size?.px ?? 268) < 160;
    if (!checking() && this.order !== view.order.join("\0")) {
      this.order = view.order.join("\0");
      setAgentOrder(view.order);
    }
    const root = v_flex().id("zen-sidebar").size_full().min_h(0)
      .pt(6).pb(8).px(narrow ? 5 : 10).gap(2).overflow_y_scrollbar().mode("hover")
      .on_mouse_down("right", (event, cx) => this.openMenu("sidebar", null, event, cx))
      .on_window_mouse_move((event, cx) => this.drag.track(event, cx))
      .on_window_mouse_up("left", (_event, cx) => this.drag.clearAfterRelease(cx));

    if (attention.length && narrow) {
      const blocked = view.attention.some(agent => agent.status === "blocked");
      const finished = view.attention.some(agent => agent.status === "done");
      const title = `${attention.length} need attention${finished ? " · Includes finished work" : ""}`;
      root.child(Button.new("zen-attention").h(30).w_full().h_flex().justify_center().items_center().gap(4)
        .rounded(6).text_color(t.foreground).hover(el => el.bg(t.hover))
        .accessibility_label(title).tooltip(title)
        .child(launcherIndicator(t, blocked ? "blocked" : finished ? "done" : "working", { alsoFinished: finished }))
        .child(div().text_size(12).child(String(attention.length)))
        .on_click(() => openOverlay({ mod: MOD, kind: "popup", width: 272,
          height: Math.min(350, 44 + 38 * attention.length), props: { attention: true } })));
    } else if (attention.length) {
      root.child(v_flex().pb(9).gap(2)
        .child(this.heading("Needs attention", t.foreground)).children(attention));
    }

    const sleepStates = projectSleepStates(sessions, terminals(), shared);
    const sections = deviceSections(loadFolders(), view.projects, machines(), narrow, shared(COLLAPSED) ?? []);
    const grouped = sections.length > 1;
    for (const { machine, rows, collapsed } of sections) {
      const title = grouped ? machine ?? "This computer" : "Projects";
      const key = `device:${machine ?? ""}`;
      const action = grouped ? `New project on ${title}` : "New project";
      const newProject = Button.new(`zen-sidebar-new-project-${key}`).size(24)
        .flex_none().items_center().justify_center().rounded(4).tab_stop(true).text_color(t.muted)
        .hover(el => el.bg(t.hover).text_color(t.foreground)).focus(el => el.bg(t.selected))
        .accessibility_label(action).tooltip(action)
        .child(icon("plus", 13, t.muted))
        .on_click(() => {
          if (this.drag.suppressClick) return;
          if (collapsed) setDeviceCollapsed(machine, false);
          run("space.new", { machine: machine ?? "" });
        });
      const toggle = `${collapsed ? "Expand" : "Collapse"} ${title}`;
      const health = this.memory?.health.get(machine);
      const hint = health ? `${toggle} · ${health.text}` : toggle;
      const disclosure = Button.new(`zen-toggle-${key}`).h_flex().flex_1().min_w(0).h(28)
        .items_center().justify_start().px(narrow ? 1 : 8).gap(narrow ? 2 : 7).rounded(5)
        .text_color(t.muted).hover(el => el.bg(t.hover).text_color(t.foreground))
        .tab_stop(true).focus(el => el.bg(t.selected)).accessibility_label(hint).tooltip(hint)
        .when(grouped && !narrow, el => el.child(icon(machine ? "server" : "monitor", 13, t.dim)))
        .when(grouped || !narrow, el => el.child(label(title).text_size(11.5).font_semibold()))
        .when(Boolean(health) && !narrow, el => el.child(div().size(5).rounded_full()
          .bg(health.warning ? t.blocked ?? t.accent : t.dim)))
        .child(icon(collapsed ? "chevron-right" : "chevron-down", 10, t.dim))
        .on_click(() => { if (!this.drag.suppressClick) setDeviceCollapsed(machine, !collapsed); });
      const heading = h_flex().id(`zen-project-heading-${key}`).w_full().h(28).flex_none().items_center()
        .when(!narrow, el => el.pr(3))
        .child(disclosure).child(newProject);
      if (machine) root.child(div().h(8).flex_none());
      root.child(narrow ? heading : this.dropRow(heading, key, t));
      for (const row of rows) {
        const { project, depth } = row;
        const group = v_flex().pl(Math.min(4, depth) * 11).gap(1);
        if (row.folder) {
          root.child(group.child(this.dropRow(this.folderRow(row, t), row.key, t)));
          continue;
        }
        const projectRow = this.projectRow(project, narrow, t, sleepStates.get(project.space.id));
        group.child(narrow ? projectRow : this.dropRow(projectRow, row.key, t, project.space.id));
        if (narrow || !project.space.active) {
          root.child(group);
          continue;
        }
        if (project.visible.length) {
          group.child(v_flex().pl(15).gap(1)
            .children(project.visible.map(agent => this.agentRow(agent, project.space, false, t))));
        }
        root.child(group);
      }
    }
    return root;
  }
}
