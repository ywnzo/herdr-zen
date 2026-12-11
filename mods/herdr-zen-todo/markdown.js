import { INBOX, MAX_CATEGORY, MAX_TASK } from "./model.js";
import { TODO_FILE_LIMIT } from "./file-session.js";

const heading = /^ {0,3}##[ \t]+(.+?)\s*$/;
const checkbox = /^([-+*][ \t]+\[)([ xX])(\][ \t]+)(\S.*)$/;
const nameOf = title => title.replace(/[ \t]+#+[ \t]*$/, "").trim();
const textOk = (value, limit) => typeof value === "string" && value.trim().length > 0
  && value.length <= limit && !/[\r\n\0]/.test(value);
const endsLine = text => /[\r\n]$/.test(text);
const detailLine = line => /^(?: {2,}|\t)\S/.test(line) && !/^ {0,3}(?:#{1,6}(?:[ \t]|$)|`{3,}|~{3,}|<!--)/.test(line);

function scan(raw) {
  const source = raw ?? "# TODO\n\n";
  const eol = /\r\n|\n|\r/.exec(source)?.[0] ?? "\n";
  const rows = [...source.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/g)].filter(row => row[0]);
  const inbox = { id: INBOX, text: "Inbox", at: 0, heading: null, tasks: [] };
  const sections = [inbox];
  let current = inbox, fence = null, comment = false;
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
    if (/^ {0,3}#[ \t]+/.test(line)) {
      current = inbox;
      current.at = end;
      continue;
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
    let last = i, next = i + 1;
    // Leave neighboring Markdown blocks alone; only consume blank lines that
    // lead into another indented part of this task.
    while (next < rows.length) {
      if (detailLine(rows[next][1])) last = next;
      else if (rows[next][1].trim()) break;
      next++;
    }
    const finish = rows[last].index + rows[last][0].length;
    const details = rows.slice(i + 1, last + 1).map(row => row[1].trim() ? row[1].replace(/^(?: {2}|\t)/, "") : "");
    const task = { id: `t-${row.index}`, text: match[4], details, done: match[2] !== " ", category: current.id,
      start: row.index, bodyEnd: row.index + line.length, end: finish,
      prefix: match[1], mark: match[2], suffix: match[3] };
    tasks.push(task);
    current.tasks.push(task);
    current.at = finish;
    i = last;
  }
  return { source, eol, sections, tasks, frontMatter: frontEnd >= 0, blockedEnd: Boolean(fence || comment) };
}

export function fileBoard(raw, isCollapsed = () => false) {
  const doc = scan(raw);
  return { version: 1,
    categories: doc.sections.map(({ id, text }) => ({ id, text, collapsed: isCollapsed(text) })),
    tasks: doc.tasks.map(({ id, text, details, category, done }) => ({ id, text, details, category, done })),
  };
}

function insert(doc, at, block) {
  const before = doc.source.slice(0, at);
  return [at, at, (before && !endsLine(before) ? doc.eol : "") + block + (endsLine(block) ? "" : doc.eol)];
}

function replace(source, edits) {
  const chunks = [];
  let end = source.length;
  for (const [from, to, text] of edits.sort((a, b) => b[0] - a[0] || b[1] - a[1])) {
    chunks.push(source.slice(to, end), text);
    end = from;
  }
  chunks.push(source.slice(0, end));
  return chunks.reverse().join("");
}

function clearEdits(doc) {
  const edits = doc.tasks.map(task => [task.start, task.end, ""]);
  const sections = doc.sections.filter(section => section.heading).sort((a, b) => a.heading[0] - b.heading[0]);
  sections.forEach((section, index) => {
    const [start, bodyStart] = section.heading;
    const end = sections[index + 1]?.heading[0] ?? doc.source.length;
    let cursor = bodyStart;
    const prose = section.tasks.some(task => {
      if (task.start < bodyStart) return false;
      const hasText = Boolean(doc.source.slice(cursor, task.start).trim());
      cursor = task.end;
      return hasText;
    }) || Boolean(doc.source.slice(cursor, end).trim());
    // Demote headings that still label notes so they stop being categories
    // without making the surviving prose lose its heading.
    edits.push([start, bodyStart, prose ? doc.source.slice(start, bodyStart).replace("##", "###") : ""]);
  });
  return edits;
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
    case "clear-all":
      return raw == null ? null : replace(source, clearEdits(doc));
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
    case "move-task": {
      if (!task) return null;
      const { target, side } = action;
      const adjacent = side === "before" || side === "after" ? doc.tasks.find(item => item.id === target) : null;
      const section = side === "into" ? doc.sections.find(item => item.id === target) : null;
      const at = section?.at ?? (side === "before" ? adjacent?.start : adjacent?.end);
      if (at === undefined) return null;
      if (at >= task.start && at <= task.end) return source;
      edits = [[task.start, task.end, ""], insert(doc, at, source.slice(task.start, task.end))];
      break;
    }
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

export function clipboardImport(raw, incoming) {
  if (typeof incoming !== "string" || !incoming.trim()) return { status: "empty" };
  if (incoming.includes("\0")) return { status: "invalid" };
  if ((raw?.length ?? 0) + incoming.length > TODO_FILE_LIMIT) return { status: "too-large" };
  const copied = scan(incoming);
  const target = raw ? scan(raw) : null;
  if (copied.blockedEnd || target?.blockedEnd) return { status: "unclosed" };
  if (target && copied.frontMatter) return { status: "front-matter" };
  const boundary = target ? `${target.eol}# Imported TODO${target.eol}${target.eol}` : "";
  if (raw === incoming || (target && raw.endsWith(boundary + incoming))) return { status: "duplicate" };
  const text = target ? raw + (endsLine(raw) ? "" : target.eol) + boundary + incoming : incoming;
  if (text.length > TODO_FILE_LIMIT) return { status: "too-large" };
  return { status: "ready", text, tasks: copied.tasks.length, categories: copied.sections.length - 1 };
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
