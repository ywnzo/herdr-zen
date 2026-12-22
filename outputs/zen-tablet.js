// Local-only adaptive study. Reuse the phone's content, drafts and project state.
const tablet = (() => {
  const [sidebar, workspace, inspector] = screens;
  const stage = document.querySelector("main");
  const sizes = document.querySelector("#sizes");
  const footer = stage.querySelector("footer");
  const presets = { Phone: 0, Portrait: 700, Landscape: 1120, Widescreen: Infinity };
  const panels = ["Files", "Changes", "Todo"];
  Object.assign(paths, {
    sidebar: "M3 4h18v16H3zM10 4v16",
    Files: "M5 2h9l5 5v15H5zM14 2v6h5M9 13h6M9 17h4",
    Changes:
      "M6 4v11m12-6v10M6 13c0-5 12 0 12-5M9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M21 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
    zen: "M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5",
    close: "M6 6l12 12M18 6 6 18",
    split: "M3 4h18v16H3zM12 4v16",
  });
  let preset = location.hash === "#tablet" ? "Landscape" : "Phone";
  let zen = false,
    left = true,
    right = true,
    narrowPanel = false;
  const widths = { left: 260, right: 308 };
  const splitLogs = new Map();
  const state = { active: false, split: false, layout, render: renderPane, handle, submitSplit };
  let wide, showLeft, showRight;
  const toggle = (a, label, i, on) => btn(a, label, icon(i), "icon", `title="${label}" aria-pressed="${on}"`);
  function layout() {
    const w = Math.min(innerWidth, presets[preset]);
    const active = w >= 600;
    if (active !== state.active) {
      screens.forEach((v, i) => (v.page = ["Projects", "Chat", "Todo"][i]));
      state.active = active;
      zen = false;
    }
    wide = w >= 840;
    showRight = active && !zen && (wide ? right : narrowPanel);
    showLeft = active && !zen && left && (wide || !showRight);
    document.body.classList.toggle("adaptive", active);
    document.body.classList.toggle("zen", zen);
    document.body.dataset.size = preset;
    stage.classList.toggle("compact", !wide);
    stage.style.setProperty("--extent", w + "px");
    sidebar.el.hidden = active && !showLeft;
    inspector.el.hidden = active && !showRight;
    sizes.innerHTML = Object.keys(presets)
      .filter((name) => active || name === "Landscape")
      .map((name) =>
        btn(
          "size:" + name,
          active ? name : "Tablet",
          active ? name : "Tablet",
          "",
          `aria-pressed="${name === preset}"`,
        ),
      )
      .join("");
    if (!active) return;
    adjust();
    const p = projects[current];
    footer.innerHTML =
      btn("panel:Changes", "Branch changes", icon("Changes") + "main") +
      `<small>+24 −8</small><span class="end"></span>` +
      btn("panel:Status", "Session status", `${p.agent === "Claude Code" ? "Sonnet" : "GPT-5"} · High`) +
      btn("panel:Status", "Usage", p.agent === "Claude Code" ? "Claude 64%" : "Codex 82%", "hot");
  }
  function adjust() {
    const w = stage.clientWidth;
    const a = showLeft ? Math.min(widths.left, Math.floor(w * 0.32), w - 350 - (showRight ? 220 : 0)) : 0;
    const b = showRight ? Math.min(widths.right, Math.floor(w * 0.38), w - a - 350) : 0;
    stage.style.setProperty("--left", a + "px");
    stage.style.setProperty("--right", b + "px");
    stage
      .querySelectorAll("[role=separator]")
      .forEach((el) => el.setAttribute("aria-valuenow", el.dataset.side === "left" ? a : b));
  }
  const grip = (side) =>
    `<div tabindex="0" role="separator" aria-label="Resize ${side} panel" aria-orientation="vertical" aria-valuemin="0" aria-valuemax="460" data-side="${side}"></div>`;
  function tree(v) {
    const files = ["src/main.ts", "tests/main.test.ts", "TODO.md"];
    return `<section>${files
      .map(
        (file, i) =>
          `<details><summary>${icon("Files")} ${file}</summary><pre>${v.page === "Changes" ? '<span class="ok">+ </span>' : ""}${i === 2 ? projects[current].tasks.map((t) => `- [${t.done ? "x" : " "}] ${esc(t.text)}`).join("\n") : i === 0 ? 'const mode = "adaptive";' : 'expect(mode).toBe("adaptive");'}</pre></details>`,
      )
      .slice(0, v.page === "Changes" ? 2 : 3)
      .join("")}</section>`;
  }
  function renderPane(v) {
    const p = projects[current];
    const heading = (name, sub = "") =>
      `<div class="heading"><div class="name">${name}</div>${sub ? `<small>${sub}</small>` : ""}</div>`;
    if (v === sidebar) {
      v.el.innerHTML = `<div class="top">${heading("Projects")}${action("theme", paper ? "Use Kiln" : "Use Paper", paper ? "moon" : "sun")}</div><section>${projectList(v)}</section>${grip("left")}`;
    } else if (v === inspector) {
      const add =
        v.page === "Todo"
          ? action("add", v.adding ? "Cancel task" : "Add task", v.adding ? "down" : "plus")
          : "";
      const body = v.page === "Todo" ? notes(v, p) : v.page === "Status" ? status(p) : tree(v);
      v.el.innerHTML = `${grip("right")}<div class="top">${heading(v.page)}${add}${action("dismiss", "Close panel", "close")}</div>${body}`;
    } else {
      const shell = v.page === "Terminal";
      const tools = panels
        .map((name) => toggle("panel:" + name, "Show " + name, name, showRight && inspector.page === name))
        .join("");
      const swap = action(
        "swap",
        shell ? "Switch to chat" : "Switch to terminal",
        shell ? "Chat" : "terminal",
      );
      const split = shell
        ? toggle("split", state.split ? "Close split" : "Split terminal", "split", state.split)
        : "";
      const top = `<div class="top">${zen ? "" : toggle("sidebar", "Toggle projects", "sidebar", showLeft)}${heading(p.name, shell ? "Terminal" : p.agent + " · " + p.state)}${swap}${split}${zen ? "" : tools}${action("zen", zen ? "Exit Zen Mode" : "Enter Zen Mode", "zen")}</div>`;
      const log = splitLogs.get(current) || [];
      const second =
        state.split && shell
          ? `<div class="secondary"><section class="terminal"><pre><span class="ok">${p.name}</span>  main\n$ pwd\n~/projects/${p.name}\n${log.map(esc).join("\n")}\n$ ▍</pre></section>${form({ ...v, page: "split" }, "Second command", "Run sample command")}</div>`
          : "";
      v.el.innerHTML =
        top +
        `<div class="work"><div class="primary">${shell ? terminal(v, p) : chat(v, p)}</div>${second}</div>`;
    }
    adjust();
  }
  function submitSplit(formEl) {
    const text = formEl.querySelector("input").value.trim();
    if (!text) return;
    if (!splitLogs.has(current)) splitLogs.set(current, []);
    splitLogs
      .get(current)
      .push(
        "$ " +
          text +
          "\n" +
          (text === "pwd" ? "~/projects/" + projects[current].name : "Preview only · nothing executed"),
      );
    workspace.draft[current + "split"] = "";
    renderPane(workspace);
    const section = workspace.el.querySelector(".secondary section");
    section.scrollTop = section.scrollHeight;
    workspace.el.querySelector(".secondary input").focus();
  }
  function handle(a, key) {
    if (a === "size") {
      preset = key;
      location.hash = preset === "Phone" ? "phone" : "tablet";
      if (preset === "Portrait") narrowPanel = false;
    } else if (!state.active) return false;
    else if (a === "zen") zen = !zen;
    else if (a === "split") state.split = !state.split;
    else if (a === "sidebar") {
      left = !showLeft;
      if (!wide) narrowPanel = false;
    } else if (a === "panel" || a === "dismiss") {
      const open = a === "panel" && (!showRight || inspector.page !== key);
      if (wide) right = open;
      else narrowPanel = open;
      if (open) inspector.page = key;
    } else return false;
    refresh();
    return true;
  }
  function resize(side, x) {
    const rect = stage.getBoundingClientRect();
    widths[side] = Math.max(190, Math.min(460, side === "left" ? x - rect.left : rect.right - x));
    adjust();
  }
  stage.addEventListener("pointerdown", (e) => {
    if (e.target.dataset.side) e.target.setPointerCapture(e.pointerId);
  });
  stage.addEventListener("pointermove", (e) => {
    if (e.target.dataset.side && e.target.hasPointerCapture(e.pointerId))
      resize(e.target.dataset.side, e.clientX);
  });
  document.addEventListener("keydown", (e) => {
    if (!state.active) return;
    if (e.target.dataset.side && ["ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      const rect = e.target.getBoundingClientRect();
      resize(e.target.dataset.side, rect.left + rect.width / 2 + (e.key === "ArrowLeft" ? -16 : 16));
    } else if (e.key === "Escape" && zen) handle("zen");
    else if (e.ctrlKey && e.altKey && e.code === "KeyM") handle("zen");
    else if (e.ctrlKey && e.altKey && e.code === "Enter")
      workspace.el.querySelector("[data-act=swap]").click();
  });
  window.addEventListener("resize", () => {
    const next = Math.min(innerWidth, presets[preset]);
    if (next >= 600 !== state.active || (state.active && next >= 840 !== wide)) refresh();
    else if (state.active) {
      stage.style.setProperty("--extent", next + "px");
      adjust();
    }
  });
  return state;
})();
