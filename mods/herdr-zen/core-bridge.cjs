const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const prefix = "herdr-zen-core-";
const output = value => process.stdout.write(JSON.stringify(value));
function stageDir(directory) {
  const temp = fs.realpathSync(os.tmpdir());
  if (typeof directory !== "string" || path.dirname(directory) !== temp || !/^herdr-zen-core-[a-zA-Z0-9]+$/.test(path.basename(directory))) throw Error("stage");
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077)))) throw Error("stage");
  return directory;
}
function cleanup(directory) {
  const dir = stageDir(directory);
  try { fs.unlinkSync(path.join(dir, "request.json")); } catch (error) { if (error.code !== "ENOENT") throw error; }
  fs.rmdirSync(dir);
}
function rpc(requests) {
  return new Promise((resolve, reject) => {
    const child = spawn("hc", ["connect"], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    const timer = setTimeout(() => { child.kill(); reject(Error("timeout")); }, 14000);
    let buffer = "", bytes = 0;
    const replies = new Map();
    child.stdout.setEncoding("utf8").on("data", chunk => {
      buffer += chunk;
      bytes += chunk.length;
      if (bytes > 3_000_000) { child.kill(); reject(Error("large")); return; }
      const lines = buffer.split("\n");
      buffer = lines.pop();
      try {
        for (const line of lines) {
          if (!line.trim()) continue;
          const reply = JSON.parse(line);
          if (Number.isSafeInteger(reply.id) && reply.id > 0 && reply.id <= requests.length) replies.set(reply.id, reply);
        }
      } catch (error) { child.kill(); reject(error); return; }
      if (replies.size === requests.length) child.stdin.end();
    });
    child.stdin.on("error", () => {});
    child.on("error", error => { clearTimeout(timer); reject(error); });
    child.on("close", () => {
      clearTimeout(timer);
      if (replies.size !== requests.length) reject(Error("Missing Core reply"));
      else resolve(requests.map((_request, index) => replies.get(index + 1)));
    });
    // Keep stdin open until remote work replies; hc connect can cancel work at EOF.
    child.stdin.write(requests.map((request, index) => JSON.stringify({ jsonrpc: "2.0", id: index + 1, ...request })).join("\n") + "\n");
  });
}
const docName = value => typeof value === "string" && /^zen-(?:folders-v1|todo-[a-z0-9-]{1,22})$/.test(value);
const machineName = value => value == null || typeof value === "string" && /^[a-z0-9_.-]{1,48}$/i.test(value);
async function main() {
  const [operation, argument] = process.argv.slice(2);
  if (operation === "stage") return output(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), prefix)));
  if (operation === "clean") { cleanup(argument); return output(true); }
  if (operation === "get") {
    const items = JSON.parse(argument);
    if (!Array.isArray(items) || items.length < 1 || items.length > 32 || !items.every(item => docName(item?.name) && machineName(item?.on))) throw Error("args");
    return output(await rpc(items.map(params => ({ method: "doc.get", params }))));
  }
  if (operation !== "send") throw Error("operation");
  const file = path.join(stageDir(argument), "request.json");
  let request;
  try { request = JSON.parse(fs.readFileSync(file, "utf8")); }
  finally { cleanup(argument); }
  if (request.method === "doc.set" && docName(request.params?.name) && machineName(request.params?.on)) {
    return output((await rpc([request]))[0]);
  }
  if (request.method !== "todo.write" || !request.params?.on || !machineName(request.params.on)) throw Error("method");
  const { on, ...payload } = request.params;
  const code = fs.readFileSync(path.join(__dirname, "remote-todo.py"), "utf8");
  const [reply] = await rpc([{ method: "machine.exec", params: {
    on, argv: ["python3", "-c", code], input: Buffer.from(JSON.stringify(payload)).toString("base64"), timeout: 8,
  } }]);
  // Only return a status, never the remote process's output or the task text.
  const codeResult = reply.result?.code ?? reply.result?.exit_code;
  if (codeResult === 0) return output({ result: true });
  return output({ error: { data: { kind: codeResult === 3 ? "conflict" : "unavailable" } } });
}
main().catch(() => { process.exitCode = 1; });
