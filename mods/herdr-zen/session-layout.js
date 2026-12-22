import { createdFolderProject } from "./folder-project.js";

function firstRow(root) {
  return Number.isInteger(root) ? root : firstRow(root.children[0]);
}

export async function restoreLayout(saved, machine, context, { spaces, panes, run, launch }) {
  const rows = saved.rows.map(row => launch(row));
  const tabs = saved.tabs?.length ? saved.tabs : rows.map((_, root) => ({ root }));
  if (!tabs.length) return;

  async function waitFor(label, find) {
    for (let i = 0; i < 100; i++) {
      await context.sleep(180);
      const result = find();
      if (result) return result;
    }
    throw Error(`Could not locate the reopened ${label}`);
  }

  const first = rows[firstRow(tabs[0].root)];
  const previous = new Set(spaces().map(s => s.id));
  const mark = `Reopening ${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  run("space.new", { name: saved.name, ...(first.mod ? {} : first), tab: mark, machine: machine ?? "" });
  const project = await waitFor("project", () => createdFolderProject(spaces(), previous, machine, mark));
  const space = project.space.id;

  function spec(index) {
    const row = rows[index];
    return row.mod === "herdr-zen-todo" ? { ...row, props: { ...row.props, spaceId: space } } : row;
  }

  const inTab = tab => panes().filter(p => p.tab === tab);
  function newPane(tab, before = new Set()) {
    return waitFor("pane", () => {
      const added = inTab(tab).filter(p => !before.has(p.pane));
      if (added.length > 1) throw Error("Ambiguous reopened pane");
      return added[0]?.pane;
    });
  }

  async function restoreTree(tab, root, pane) {
    if (Number.isInteger(root)) {
      const name = saved.rows[root].title;
      if (name) run("pane.rename", { pane, name });
      return;
    }
    // Split siblings first, while each subtree still occupies a single pane.
    const anchors = [pane];
    for (const child of root.children.slice(1)) {
      const row = spec(firstRow(child));
      const before = new Set(inTab(tab).map(p => p.pane));
      const content = row.mod ? row : row.argv ? { argv: row.argv } : {};
      run("pane.split", { pane: anchors.at(-1), direction: root.direction, ...content });
      anchors.push(await newPane(tab, before));
    }
    for (const [i, child] of root.children.entries()) await restoreTree(tab, child, anchors[i]);
  }

  let active;
  for (const [i, tab] of tabs.entries()) {
    const index = firstRow(tab.root);
    const row = spec(index);
    let id = project.tab;
    if (i || first.mod) {
      const name = `${mark}-${i}`;
      run("tab.new", { space, name, ...row, focus: false });
      id = await waitFor("tab", () => {
        const matches = spaces().find(s => s.id === space)?.tabs.filter(t => t.name === name);
        if (matches?.length === 1) return matches[0].id;
      });
    }
    run("tab.rename", { id, name: tab.name ?? (saved.rows[index].title || row.argv?.[0] || "") });
    await restoreTree(id, tab.root, await newPane(id));
    if (!active || tab.active) active = id;
  }
  run("tab.select", { id: active });
  if (first.mod) run("tab.close", { id: project.tab });
}
