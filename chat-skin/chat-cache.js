const recentChats = new Map();
const MAX_CHATS = 6;
const MAX_ITEMS = 250;

// Reserve room for the ancestors of each retained event. A child without
// its agent card is invisible, even when it is the latest event.
function recentItems(items) {
  if (items.length <= MAX_ITEMS) return items.slice();
  const byId = new Map(items.map(item => [item.id, item]));
  const keep = new Set();
  for (let i = items.length - 1; i >= 0 && keep.size < MAX_ITEMS; i--) {
    const chain = new Set();
    let item = items[i];
    while (item && !keep.has(item) && !chain.has(item)) {
      chain.add(item);
      if (chain.size + keep.size > MAX_ITEMS) break;
      if (!item.parent) break;
      item = byId.get(item.parent);
    }
    if (!item || chain.size + keep.size > MAX_ITEMS) continue;
    for (const member of chain) keep.add(member);
  }
  return items.filter(item => keep.has(item));
}

// Only the renderer's copy is cached, in memory. A fresh host snapshot
// still owns the timeline, and old interaction state cannot replay.
export function rememberChat(chat, store) {
  if (!store.loaded || !store.items.length) return;
  const { model, thinking, cwd, sessionFile } = store.state;
  recentChats.delete(chat);
  recentChats.set(chat, {
    items: recentItems(store.items),
    state: { phase: "starting", dialog: null, editorText: null, model, thinking, cwd, sessionFile },
  });
  if (recentChats.size > MAX_CHATS) recentChats.delete(recentChats.keys().next().value);
}

export function takeChat(chat) {
  const snapshot = recentChats.get(chat) ?? null;
  recentChats.delete(chat);
  return snapshot;
}
