export function noticeKey(item) {
  if (item.kind !== "notice") return null;
  if (item.source !== "notify" && (item.source !== "compaction" || item.level !== "info")) return null;
  const text = item.text ?? (item.spans ?? []).map(span => span.text).join("");
  return JSON.stringify([item.source, item.level, text]);
}
