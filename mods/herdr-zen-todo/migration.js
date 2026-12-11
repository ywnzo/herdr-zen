import { clipboardImport } from "./markdown.js";

export function migrationPreview(source, destination) {
  if (!source || !destination || source.state !== "ready" || destination.state !== "ready") return { status: "unavailable" };
  if (source.path === destination.path) return { status: "same-file" };
  const plan = clipboardImport(destination.raw, source.raw);
  return { ...plan, source: source.raw, destination: destination.raw };
}

export async function migrateTodo(source, destination, preview) {
  if ((preview.status !== "ready" && preview.status !== "duplicate") || source.path === destination.path) return "invalid";
  await Promise.all([source.refresh(), destination.refresh()]);
  if (source.state !== "ready" || destination.state !== "ready") return "unavailable";
  if (source.raw !== preview.source || destination.raw !== preview.destination) return "conflict";
  if (preview.status === "duplicate") return "saved";
  return destination.save(preview.destination, () => preview.text);
}
