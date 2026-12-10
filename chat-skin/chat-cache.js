const recentChats = new Map();
const MAX_CHATS = 6;
const MAX_ITEMS = 250;

// Only the renderer's copy is cached, in memory. A fresh host snapshot
// still owns the timeline, and old interaction state cannot replay.
export function rememberChat(chat, store) {
  if (!store.loaded || !store.items.length) return;
  const { model, thinking, cwd, sessionFile } = store.state;
  recentChats.delete(chat);
  recentChats.set(chat, {
    items: store.items.slice(-MAX_ITEMS),
    state: { phase: "starting", dialog: null, editorText: null, model, thinking, cwd, sessionFile },
  });
  if (recentChats.size > MAX_CHATS) recentChats.delete(recentChats.keys().next().value);
}

export function takeChat(chat) {
  const snapshot = recentChats.get(chat) ?? null;
  recentChats.delete(chat);
  return snapshot;
}
