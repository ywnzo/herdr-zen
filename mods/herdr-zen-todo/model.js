export const INBOX = "inbox";
export const MAX_TASK = 280;
export const MAX_CATEGORY = 48;
const TASK_LIMIT = 2000;
const CATEGORY_LIMIT = 60;
const idOk = id => typeof id === "string" && /^[a-z0-9-]{1,48}$/.test(id);
const clean = value => typeof value === "string" ? value.trim().replace(/\s+/gu, " ") : "";
const textOk = (value, limit) => value === clean(value) && typeof value === "string" && value.length > 0 && value.length <= limit;
const categoryExists = (board, id) => board.categories.some(group => group.id === id);
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

export function emptyBoard() {
  return { version: 1, categories: [{ id: INBOX, text: "Inbox", collapsed: false }], tasks: [] };
}

export function readBoard(raw) {
  if (raw == null) return emptyBoard();
  try {
    const board = JSON.parse(raw);
    if (board?.version !== 1 || !Array.isArray(board.categories) || !Array.isArray(board.tasks)
      || board.categories.length > CATEGORY_LIMIT || board.tasks.length > TASK_LIMIT
      || board.categories[0]?.id !== INBOX || board.categories[0].text !== "Inbox") return null;
    const categories = new Set(), names = new Set(), tasks = new Set();
    for (const group of board.categories) {
      if (!idOk(group?.id) || categories.has(group.id) || !textOk(group.text, MAX_CATEGORY)
        || names.has(group.text.toLowerCase()) || typeof group.collapsed !== "boolean") return null;
      categories.add(group.id);
      names.add(group.text.toLowerCase());
    }
    for (const task of board.tasks) {
      if (!idOk(task?.id) || tasks.has(task.id) || !textOk(task.text, MAX_TASK)
        || !categories.has(task.category) || typeof task.done !== "boolean") return null;
      tasks.add(task.id);
    }
    return board;
  } catch {
    return null;
  }
}

export function changeBoard(board, action) {
  const { type, id, category } = action;
  const text = clean(action.text);
  const task = id && board.tasks.find(item => item.id === id);
  const group = id && board.categories.find(item => item.id === id);
  const editTask = next => ({ ...board, tasks: board.tasks.map(item => item === task ? next : item) });
  const editGroup = next => ({ ...board, categories: board.categories.map(item => item === group ? next : item) });
  const categoryNameOk = textOk(text, MAX_CATEGORY)
    && !board.categories.some(item => item !== group && sameName(item.text, text));

  switch (type) {
    case "add-task":
      return idOk(id) && !task && textOk(text, MAX_TASK) && categoryExists(board, category) && board.tasks.length < TASK_LIMIT
        ? { ...board, tasks: [...board.tasks, { id, text, category, done: false }] } : board;
    case "edit-task":
      return task && textOk(text, MAX_TASK) && categoryExists(board, category)
        ? editTask({ ...task, text, category }) : board;
    case "toggle-task":
      return task ? editTask({ ...task, done: !task.done }) : board;
    case "remove-task":
      return task ? { ...board, tasks: board.tasks.filter(item => item !== task) } : board;
    case "add-category":
      return idOk(id) && !group && categoryNameOk && board.categories.length < CATEGORY_LIMIT
        ? { ...board, categories: [...board.categories, { id, text, collapsed: false }] } : board;
    case "rename-category":
      return group && id !== INBOX && categoryNameOk ? editGroup({ ...group, text }) : board;
    case "toggle-category":
      return group ? editGroup({ ...group, collapsed: !group.collapsed }) : board;
    case "remove-category":
      return group && id !== INBOX ? {
        ...board,
        categories: board.categories.filter(item => item !== group),
        tasks: board.tasks.map(item => item.category === id ? { ...item, category: INBOX } : item),
      } : board;
    default: return board;
  }
}

export function groups(board) {
  const byCategory = new Map(board.categories.map(group => [group.id, { ...group, tasks: [] }]));
  for (const task of board.tasks) byCategory.get(task.category)?.tasks.push(task);
  for (const group of byCategory.values()) group.tasks.sort((a, b) => Number(a.done) - Number(b.done));
  return [...byCategory.values()];
}
