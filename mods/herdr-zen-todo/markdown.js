import { INBOX, MAX_CATEGORY, MAX_TASK } from "./model.js";

const heading = /^ {0,3}##[ \t]+(.+?)\s*$/;
const checkbox = /^([-+*][ \t]+\[)([ xX])(\][ \t]+)(\S.*)$/;
const nameOf = title => title.replace(/[ \t]+#+[ \t]*$/, "").trim();
const textOk = (value, limit) => typeof value === "string" && value.trim().length > 0
  && value.length <= limit && !/[\r\n\0]/.test(value);
const endsLine = text => /[\r\n]$/.test(text);

function scan(raw) {
  const source = raw ?? "# TODO\n\n";
  const eol = /\r\n|\n|\r/.exec(source)?.[0] ?? "\n";
  const rows = [...source.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/g)].filter(row => row[0]);
  const inbox = { id: INBOX, text: "Inbox", at: 0, heading: null, tasks: [] };
  const sections = [inbox];
  let current = inbox, fence = null, comment = false, titleSeen = false;
  const tasks = [];
  const frontEnd = rows[0]?.[1] === "---" ? rows.findIndex((row, i) => i > 0 && /^(?:---|\.\.\.)$/.test(row[1])) : -1;
  if (frontEnd >= 0) inbox.at = rows[frontEnd].index + rows[frontEnd][0].length;
  for (let i = frontEnd + 1; i < rows.length; i++) {
    const row = rows[i], line = row[1], end = row.index + row[0].length;
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      continue;
    }
    if (comment || /^ {0,3}<!--/.test(line)) {
      comment = !line.includes("-->");
      continue;
    }
    if (marker) { fence = marker[1]; continue; }
    if (!titleSeen && current === inbox && !tasks.length && /^ {0,3}#[ \t]+/.test(line)) {
      current.at = end;
      titleSeen = true;
    }
    const h = heading.exec(line);
    if (h && nameOf(h[1])) {
      // A real Inbox section absorbs the implicit tasks before the first heading.
      if (!inbox.heading && nameOf(h[1]).toLowerCase() === "inbox") current = inbox;
      else {
        current = { id: `c-${row.index}`, text: nameOf(h[1]), tasks: [] };
        sections.push(current);
      }
      current.heading = [row.index, end];
      current.at = end;
      continue;
    }
    const match = checkbox.exec(line);
    if (!match) continue;
    let last = i;
    // Keep an immediately indented continuation with its task when moved.
    while (last + 1 < rows.length && /^(?: {2,}|\t)\S/.test(rows[last + 1][1])) last++;
    const finish = rows[last].index + rows[last][0].length;
    const task = { id: `t-${row.index}`, text: match[4], done: match[2] !== " ", category: current.id,
      start: row.index, bodyEnd: row.index + line.length, end: finish,
      prefix: match[1], mark: match[2], suffix: match[3] };
    tasks.push(task);
    current.tasks.push(task);
    current.at = finish;
    i = last;
  }
  return { source, eol, sections, tasks, blockedEnd: Boolean(fence || comment) };
}

export function fileBoard(raw, isCollapsed = () => false) {
  const doc = scan(raw);
  return { version: 1,
    categories: doc.sections.map(({ id, text }) => ({ id, text, collapsed: isCollapsed(text) })),
    tasks: doc.tasks.map(({ id, text, category, done }) => ({ id, text, category, done })),
  };
}

function insert(doc, at, block) {
  const before = doc.source.slice(0, at);
  return [at, at, (before && !endsLine(before) ? doc.eol : "") + block + (endsLine(block) ? "" : doc.eol)];
}

function replace(source, edits) {
  for (const [from, to, text] of edits.sort((a, b) => b[0] - a[0] || b[1] - a[1])) {
    source = source.slice(0, from) + text + source.slice(to);
  }
  return source;
}

export function patchTodo(raw, action) {
  const doc = scan(raw);
  const { source, eol } = doc;
  const { id, category, type } = action;
  const text = typeof action.text === "string" ? action.text.trim() : "";
  const task = doc.tasks.find(item => item.id === id);
  const group = doc.sections.find(item => item.id === id);
  const to = doc.sections.find(item => item.id === category);
  const nameOk = textOk(text, MAX_CATEGORY) && nameOf(text) === text
    && !doc.sections.some(item => item !== group && item.text.toLowerCase() === text.toLowerCase());
  const append = (section, block) => insert(doc, section.at, block);
  let edits;
  switch (type) {
    case "toggle-task": {
      if (!task) return null;
      const pos = task.start + task.prefix.length;
      edits = [[pos, pos + 1, task.done ? " " : "x"]];
      break;
    }
    case "add-task":
      if (!to || !textOk(text, MAX_TASK)) return null;
      edits = [append(to, `- [ ] ${text}`)];
      break;
    case "edit-task": {
      if (!task || !to || !textOk(text, MAX_TASK)) return null;
      const label = task.prefix + task.mark + task.suffix + text;
      edits = task.category === category
        ? [[task.start, task.bodyEnd, label]]
        : [[task.start, task.end, ""], append(to, label + source.slice(task.bodyEnd, task.end))];
      break;
    }
    case "remove-task":
      if (!task) return null;
      edits = [[task.start, task.end, ""]];
      break;
    case "add-category":
      if (!nameOk || doc.blockedEnd) return null;
      edits = [insert(doc, source.length, `${eol}## ${text}`)];
      break;
    case "rename-category":
      if (!group || id === INBOX || !nameOk) return null;
      edits = [[...group.heading, `## ${text}${eol}`]];
      break;
    case "remove-category": {
      if (!group || id === INBOX) return null;
      edits = [[...group.heading, ""]];
      if (group.tasks.length) {
        const block = group.tasks.map(item => {
          const slice = source.slice(item.start, item.end);
          edits.push([item.start, item.end, ""]);
          return endsLine(slice) ? slice : slice + eol;
        }).join("");
        edits.push(append(doc.sections[0], block));
      }
      break;
    }
    default: return null;
  }
  return replace(source, edits);
}

export function importTodo(raw, board) {
  if (!board?.tasks.length) return null;
  const doc = scan(raw);
  if (doc.blockedEnd) return null;
  let hash = 2166136261;
  // The marker is derived from opaque local task IDs, not project names or text.
  for (const char of board.tasks.map(task => task.id).join(" ")) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  const marker = `<!-- zen-todo-import:${(hash >>> 0).toString(16)} -->`;
  if (doc.source.includes(marker)) return null;
  const lines = ["", marker];
  const edits = [];
  for (const category of board.categories) {
    const tasks = board.tasks.filter(task => task.category === category.id);
    if (!tasks.length) continue;
    const name = nameOf(category.text) || "Imported";
    const items = tasks.map(task => `- [${task.done ? "x" : " "}] ${task.text}`);
    const existing = doc.sections.find(group => group.text.toLowerCase() === name.toLowerCase());
    if (existing) edits.push(insert(doc, existing.at, items.join(doc.eol)));
    else lines.push("", `## ${name}`, ...items);
  }
  // Place the marker and new sections after any task insertion at the same offset.
  edits.unshift(insert(doc, doc.source.length, lines.join(doc.eol)));
  return replace(doc.source, edits);
}
