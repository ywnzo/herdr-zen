import assert from "node:assert/strict";
import test from "node:test";
import { ProjectDrag } from "./mods/herdr-zen/drag.js";

const event = (x, y, local_y) => ({
  position: { x, y }, pressed_button: "left", local_position: { x: 0, y: local_y }, bounds: { height: 28 },
});
const ctx = { notify() {}, timer: { after(_ms, fn) { this.finished = fn; } } };

test("clicks remain clicks, and a drag commits relative to the release point", () => {
  const drops = [];
  const drag = new ProjectDrag(() => true, (...args) => drops.push(args));
  drag.press("a", { x: 0, y: 0 });
  drag.hover("space:b", event(2, 1, 0), ctx);
  drag.release("space:b", event(2, 1, 0), ctx);
  assert.deepEqual(drops, []);
  assert.equal(drag.suppressClick, false);

  drag.press("a", { x: 0, y: 0 });
  drag.hover("space:b", event(6, 8, 3), ctx);
  assert.deepEqual(drag.target, { key: "space:b", side: "before" });
  drag.clearAfterRelease(ctx);
  drag.release("space:b", event(6, 22, 21), ctx);
  ctx.timer.finished(ctx);
  assert.deepEqual(drops, [["a", "space:b", "after"]]);
  assert.equal(drag.suppressClick, true);
});

test("releasing outside the sidebar clears the highlight without dropping", () => {
  const drops = [];
  const drag = new ProjectDrag(() => true, (...args) => drops.push(args));
  drag.press("a", { x: 0, y: 0 });
  drag.hover("folder:b", event(20, 7, 7), ctx);
  assert.deepEqual(drag.target, { key: "folder:b", side: "into" });
  drag.clearAfterRelease(ctx);
  ctx.timer.finished(ctx);
  assert.equal(drag.target, null);
  assert.deepEqual(drops, []);
});

test("expands a folder only if the pointer stays on it", () => {
  const opened = [];
  const drag = new ProjectDrag(() => true, () => {}, id => opened.push(id));
  const timers = [];
  const context = { notify() {}, timer: { after(ms, callback) { timers.push({ ms, callback }); } } };
  drag.press("a", { x: 0, y: 0 });
  drag.hover("folder:b", event(20, 7, 7), context);
  drag.leave("folder:b", context);
  timers.shift().callback(context);
  assert.deepEqual(opened, []);
  drag.hover("folder:c", event(20, 8, 8), context);
  const pending = timers.shift();
  assert.equal(pending.ms, 550);
  pending.callback(context);
  assert.deepEqual(opened, ["c"]);
});
