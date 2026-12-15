const PROVIDERS = { codex: "Codex", claude: "Claude", cursor: "Cursor" };
const QUOTA_MAX_AGE = 6 * 60_000;

export function folderLabel(path, localHome) {
  if (!path) return null;
  const trimmed = path.replace(/[\\/]+$/, "");
  if (localHome && trimmed === localHome.replace(/[\\/]+$/, "")) return "~";
  return trimmed.split(/[\\/]/).at(-1) || path[0];
}

export function branchFor(paneBranch, space, cwd, machine) {
  return paneBranch ?? (cwd && cwd === space?.folder && machine === (space.machine ?? null) ? space.branch ?? null : null);
}

export function modelFromRows(agent, lines) {
  const pattern = agent === "codex"
    ? /^((?:gpt[-.][a-z0-9._-]{1,88}|o[134][a-z0-9._-]{0,88}))\s+(none|off|minimal|low|medium|high|xhigh|max|ultra)(?:\s*·|$)/i
    : agent === "pi"
      ? /^([a-z0-9][a-z0-9._:/-]{1,95})(?:\s+(none|off|minimal|low|medium|high|xhigh|max|ultra))?\s*·\s*(?:[↑↓]|~?\$|ctx\b)/i
      : null;
  if (!pattern) return null;
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = pattern.exec(lines[i].trim());
    if (match) return { name: match[1], effort: match[2]?.toLowerCase() ?? null };
  }
  return null;
}

// Porcelain v2 is stable across locale and quoting settings. The record
// after a rename is its old path, not another status (even if it starts "? ").
export function gitCounts(output) {
  const counts = { ahead: 0, behind: 0, staged: 0, modified: 0, untracked: 0, conflicts: 0 };
  const records = output.split("\0");
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    const tracking = /^# branch\.ab \+(\d+) -(\d+)$/.exec(r);
    if (tracking) {
      counts.ahead = Number(tracking[1]);
      counts.behind = Number(tracking[2]);
    } else if (r.startsWith("u ")) counts.conflicts++;
    else if (r.startsWith("? ")) counts.untracked++;
    else if (/^[12] [A-Z.]{2} /.test(r)) {
      if (r[2] !== ".") counts.staged++;
      if (r[3] !== ".") counts.modified++;
      if (r[0] === "2") i++;
    }
  }
  return counts;
}

export function quotaChips(snapshot, enabled, now) {
  const selected = Array.isArray(enabled) ? enabled : ["codex", "claude"];
  return Object.entries(PROVIDERS).flatMap(([provider, name]) => {
    if (!selected.includes(provider)) return [];
    const primary = quotaDetails({ [provider]: snapshot?.[provider] }, now)[0]?.windows[0];
    return primary ? [{ provider, name, ...primary }] : [];
  });
}

export function quotaDetails(snapshot, now) {
  return Object.entries(PROVIDERS).flatMap(([provider, name]) => {
    const record = snapshot?.[provider];
    if (record?.provider !== provider) return [];
    const detail = (state, windows = []) => [{ name, state, windows }];
    if (record.error || !Number.isFinite(record.updated)) return detail("unavailable");
    const age = now - record.updated * 1000;
    if (age > QUOTA_MAX_AGE || age < -60_000) return detail("stale");
    const windows = (Array.isArray(record.windows) ? record.windows.slice(0, 6) : []).flatMap(item => {
      if (typeof item?.label !== "string" || !/^(?:\d{1,3}[hd]|Current|Auto|Other|Total)$/.test(item.label)
        || !Number.isFinite(item.used) || item.used < 0) return [];
      const date = typeof item.reset === "number" ? new Date(item.reset * 1000).getTime()
        : typeof item.reset === "string" && item.reset.length < 48 ? Date.parse(item.reset) : NaN;
      return [{ label: item.label, left: Math.max(0, Math.round(100 - item.used)), reset: Number.isFinite(date) ? date : null }];
    });
    return windows.length ? detail("current", windows) : detail("unavailable");
  });
}
