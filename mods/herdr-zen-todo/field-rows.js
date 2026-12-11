import { groups, INBOX } from "./model.js";

export function fieldRows(board, snapshot, form, showDone) {
  const rows = [];
  const completed = [];
  const independent = form?.type === "add-category" || (form?.type === "add-task" && form.category === INBOX);
  const stale = form && !independent && form.expected !== snapshot;
  const active = stale ? null : form;
  let attached = false;
  const editor = () => {
    attached = true;
    return { kind: "editor", form: active };
  };
  const taskRow = task => active?.type === "edit-task" && active.id === task.id ? editor() : { kind: "task", task };

  for (const group of groups(board)) {
    const adding = active?.type === "add-task" && active.category === group.id;
    const editing = active?.type === "edit-task" && group.tasks.some(task => task.id === active.id && !task.done);
    const expanded = !group.collapsed || adding || editing;
    rows.push(active?.type === "rename-category" && active.id === group.id
      ? editor() : { kind: "category", group, expanded });
    if (expanded) rows.push(...group.tasks.filter(task => !task.done).map(taskRow));
    if (adding) rows.push(editor());
    completed.push(...group.tasks.filter(task => task.done));
  }

  if (active?.type === "add-category") rows.push(editor());
  if (completed.length) {
    const open = showDone || (active?.type === "edit-task" && completed.some(task => task.id === active.id));
    rows.push({ kind: "completed", count: completed.length, open });
    if (open) rows.push(...completed.map(taskRow));
  }
  if (form && !attached) rows.push({ kind: "editor", form, stale: true });
  return rows;
}
