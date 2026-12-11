import { machines, notify, setShared, shared, window } from "herdr";
import { coreDocuments, setCoreDocument } from "./core-bridge.js";
import { FOLDERS_KEY } from "./folders.js";
import { loadFolders } from "./editor.js";
import { machineFolders, replaceMachineFolders } from "./machine-folders.js";

const DOC = "zen-folders-v1";
const BACKUP = "herdr-zen.folder-sync-backup";
const METADATA = "herdr-zen.folder-sync-baselines";
function signature(value) {
  const text = JSON.stringify(value);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return `${text.length}:${hash >>> 0}`;
}
const empty = { version: 1, folders: {}, children: { root: [] } };
const nonempty = document => document.children.root.length > 0;

export class FolderSync {
  adopt(machine, version, text) {
    const key = machine ?? "";
    const old = shared(METADATA) ?? {};
    if (old[key]?.version !== version || old[key]?.text !== text) {
      setShared(METADATA, { ...old, [key]: { version, text } });
    }
  }

  backup(machine, document) {
    if (!nonempty(document)) return;
    setShared(BACKUP, { ...(shared(BACKUP) ?? {}), [machine ?? ""]: document });
  }

  fetch(cx) {
    if (this.busy || window()?.visible === false) return;
    this.busy = true;
    cx.spawn(async () => {
      try {
        const hosts = [...new Set([null, ...machines().filter(host => host.layout === "ready").map(host => host.name)])].slice(0, 32);
        const replies = await coreDocuments(hosts.map(on => ({ name: DOC, on })));
        for (let i = 0; i < hosts.length; i++) {
          const remote = replies[i]?.result;
          if (!Number.isSafeInteger(remote?.version) || remote.value != null && remote.value.version !== 1) continue;
          await this.reconcile(hosts[i], remote);
        }
      } catch { /* Older Core or no local Node: retain the desktop tree. */ }
      finally { this.busy = false; }
    });
  }

  async reconcile(machine, remote) {
    const tree = loadFolders();
    const local = machineFolders(tree, machine);
    const here = signature(local);
    const server = machineFolders(remote.value ?? empty, null);
    const there = signature(server);
    const previous = shared(METADATA)?.[machine ?? ""];
    const localChanged = previous && previous.text !== here;
    const publish = !remote.version && !previous && nonempty(local)
      || localChanged && previous.version === remote.version && previous.text === there;
    if (publish && here !== there) {
      const answer = await setCoreDocument(DOC, machine, remote.version, local);
      if (Number.isSafeInteger(answer?.result?.version)) {
        this.adopt(machine, answer.result.version, here);
      }
      // A stale doc version is re-read next poll; never overwrite it blindly.
      return;
    }
    if (here !== there) {
      if (localChanged || !previous && nonempty(local)) {
        this.backup(machine, local);
        notify({ title: "Folder tree changed on another Herdr client", body: "The previous local tree was kept as a backup.", timeout: 3500 });
      }
      setShared(FOLDERS_KEY, replaceMachineFolders(tree, machine, server));
    }
    this.adopt(machine, remote.version, there);
  }
}
