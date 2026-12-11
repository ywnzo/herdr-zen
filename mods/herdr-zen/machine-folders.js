const rootFor = machine => machine ? `machine:${machine}` : "root";
const prefix = machine => `ssh-${encodeURIComponent(machine)}~`;
const idOK = id => /^[a-z0-9%._~-]{1,180}$/i.test(id) && !["__proto__", "constructor", "prototype"].includes(id);
const list = (tree, key) => Array.isArray(tree.children?.[key]) ? tree.children[key] : [];

// A Core stores only its own folders and bare project IDs, never a client's
// alias for this machine or the folder trees of its other connections.
export function machineFolders(tree, machine) {
  const children = { root: [] }, folders = {};
  const seen = new Set();
  const walk = (from, to, depth) => {
    if (depth > 64) return;
    for (const key of list(tree, from)) {
      if (typeof key !== "string" || seen.has(key) || seen.size >= 3000) continue;
      seen.add(key);
      if (key.startsWith("space:")) {
        const address = key.slice(6), remote = machine ? `${machine}/` : null;
        if (remote ? !address.startsWith(remote) : address.includes("/")) continue;
        const id = remote ? address.slice(remote.length) : address;
        if (idOK(id)) children[to].push(`space:${id}`);
      } else if (key.startsWith("folder:")) {
        const ref = key.slice(7);
        const id = machine && ref.startsWith(prefix(machine)) ? ref.slice(prefix(machine).length) : ref;
        const value = tree.folders?.[ref];
        if (!idOK(id) || Object.hasOwn(folders, id) || typeof value?.name !== "string" || !value.name.trim() || value.name.length > 240) continue;
        const child = `folder:${id}`;
        folders[id] = { name: value.name, color: typeof value.color === "string" ? value.color.slice(0, 40) : null, folded: Boolean(value.folded) };
        children[child] = [];
        children[to].push(child);
        walk(key, child, depth + 1);
      }
    }
  };
  walk(rootFor(machine), "root", 0);
  return { version: 1, children, folders };
}

export function replaceMachineFolders(tree, machine, value) {
  const document = machineFolders(value, null);
  const root = rootFor(machine);
  const old = new Set();
  const queue = [...list(tree, root)];
  for (let i = 0; i < queue.length; i++) {
    const child = queue[i];
    if (typeof child !== "string" || !child.startsWith("folder:") || old.has(child)) continue;
    old.add(child);
    queue.push(...list(tree, child));
  }
  const folders = Object.fromEntries(Object.entries(tree.folders).filter(([id]) => !old.has(`folder:${id}`)));
  const children = Object.fromEntries(Object.entries(tree.children).filter(([ref]) => !old.has(ref)));
  const idFor = id => machine ? prefix(machine) + id : id;
  const keyFor = key => key.startsWith("folder:") ? `folder:${idFor(key.slice(7))}`
    : machine ? `space:${machine}/${key.slice(6)}` : key;
  for (const [id, folder] of Object.entries(document.folders)) folders[idFor(id)] = folder;
  for (const [ref, entries] of Object.entries(document.children)) {
    const key = ref === "root" ? root : keyFor(ref);
    const branches = !machine && ref === "root" ? list(tree, root).filter(item => item.startsWith("machine:")) : [];
    children[key] = [...entries.map(keyFor), ...branches];
  }
  return { ...tree, folders, children };
}
