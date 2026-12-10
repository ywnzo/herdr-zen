export function stripReplyMetadata(text) {
  if (typeof text !== "string" || !text.includes("<oai-mem-citation>")) return text;
  const visible = [];
  let fence = "";
  let metadata = false;
  let removed = false;
  for (const line of text.split("\n")) {
    if (metadata) {
      if (/^ {0,3}<\/oai-mem-citation>\s*$/.test(line)) metadata = false;
      continue;
    }
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = "";
    }
    if (!fence && /^ {0,3}<oai-mem-citation>\s*$/.test(line)) {
      removed = metadata = true;
      continue;
    }
    visible.push(line);
  }
  return removed ? visible.join("\n").trimEnd() : text;
}
