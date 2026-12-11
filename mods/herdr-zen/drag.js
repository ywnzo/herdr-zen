const THRESHOLD = 5;

export class ProjectDrag {
  constructor(canDrop, commit, expandFolder, dropSide) {
    this.canDrop = canDrop;
    this.commit = commit;
    this.expandFolder = expandFolder;
    this.dropSide = dropSide;
    this.suppressUntil = 0;
  }

  press(id, position) {
    this.pending = { id, position };
    this.active = false;
    this.target = null;
    this.suppressUntil = 0;
  }

  track(event, cx) {
    if (!this.pending) return;
    if (event.pressed_button !== "left") {
      this.cancel(cx);
      return;
    }
    const { x, y } = this.pending.position;
    if (!this.active && Math.hypot(event.position.x - x, event.position.y - y) >= THRESHOLD) {
      this.active = true;
      cx.notify();
    }
  }

  side(key, event) {
    if (this.dropSide) return this.dropSide(key, event);
    if (!key.startsWith("space:")) return "into";
    return (event.local_position?.y ?? 0) < (event.bounds?.height ?? 31) / 2 ? "before" : "after";
  }

  hover(key, event, cx) {
    this.track(event, cx);
    if (!this.active) return;
    const side = this.side(key, event);
    if (this.target?.key === key && this.target.side === side) return;
    const over = this.canDrop(this.pending.id, key, side) ? { key, side } : null;
    if (over || this.target) { this.target = over; cx.notify(); }
    if (over && key.startsWith("folder:") && this.expandFolder) {
      cx.timer.after(550, () => {
        if (this.target === over) this.expandFolder(key.slice(7));
      });
    }
  }

  leave(key, cx) {
    if (this.target?.key === key) { this.target = null; cx.notify(); }
  }

  release(key, event, cx) {
    if (!this.active) return;
    const id = this.pending.id;
    this.cancel(cx);
    const side = this.side(key, event);
    this.commit?.(id, key, side);
    return { id, key, side };
  }

  clearAfterRelease(cx) {
    const pending = this.pending;
    if (!pending) return;
    cx.timer.after(1, context => {
      if (this.pending === pending) this.cancel(context);
    });
  }

  cancel(cx) {
    const wasDragging = this.active;
    this.pending = null;
    this.active = false;
    this.target = null;
    if (wasDragging) {
      this.suppressUntil = Date.now() + 180;
      cx.notify();
    }
  }

  get suppressClick() {
    return this.active || Date.now() < this.suppressUntil;
  }
}
