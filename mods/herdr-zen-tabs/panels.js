import { checking, run } from "herdr";

export function findBlock(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findBlock(child, id);
    if (found) return found;
  }
  return null;
}

function savedPanels(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {}
  return {};
}

// Keep the Files and Changes panel behavior of Herdr's sheet-tabs layout.
export class ProjectPanels {
  constructor(key = "panels") {
    this.key = key;
  }

  save(space, value) {
    const stored = savedPanels(this.key);
    if (!checking() && stored[space] !== value) {
      localStorage.setItem(this.key, JSON.stringify({ ...stored, [space]: value }));
    }
  }

  show(value, cx) {
    const pending = { value };
    this.pending = pending;
    cx.timer.after(1000, cx => {
      if (this.pending !== pending) return;
      this.pending = null;
      cx.notify();
    });
    if (value) {
      run("layout.select", { stack: "panel-body", child: value });
      run("layout.show", { id: "panel" });
    } else run("layout.hide", { id: "panel" });
  }

  choose(space, value, cx) {
    if (space) this.save(space.id, value);
    this.show(value, cx);
  }

  sync(space, panel, selected, enabled, cx) {
    if (!space || !panel) return;
    const stored = savedPanels(this.key)[space.id];
    if (space.id !== this.space) {
      const switching = this.space !== undefined;
      this.space = space.id;
      this.pending = null;
      const wanted = enabled.includes(stored) ? stored : null;
      if (switching && wanted !== selected) {
        this.show(wanted, cx);
        return;
      }
    }
    if (this.pending && this.pending.value !== selected) return;
    this.pending = null;
    if (selected !== null || typeof stored !== "string" || enabled.includes(stored)) this.save(space.id, selected);
  }
}
