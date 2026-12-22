// Store only the unsent text and references to Herdr-managed attachments.
const key = chat => "zen.switch-draft.v1:" + chat;

export function saveDraft(storage, chat, text, images) {
  if (text || images.length) storage.setItem(key(chat), JSON.stringify({ text, images }));
  else storage.removeItem(key(chat));
}

export function restoreDraft(storage, chat, apply) {
  const raw = storage.getItem(key(chat));
  if (!raw) return;
  const draft = JSON.parse(raw);
  if (typeof draft?.text !== "string" || !Array.isArray(draft.images) ||
      !draft.images.every(image => typeof image?.path === "string")) return;
  apply(draft.text, draft.images);
  storage.removeItem(key(chat));
}
