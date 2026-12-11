import { appHome, exec, writeTextFile } from "herdr";

const helper = () => `${appHome()}/mods/herdr-zen/core-bridge.cjs`;
async function call(operation, data) {
  const args = data === undefined ? [helper(), operation] : [helper(), operation, data];
  const result = await exec("node", args, { timeout: 17000 });
  if (result.code !== 0) throw new Error("Core bridge unavailable");
  return JSON.parse(result.stdout);
}

export function coreDocuments(items) {
  return call("get", JSON.stringify(items));
}

async function send(method, params) {
  const directory = await call("stage");
  try {
    await writeTextFile(`${directory}/request.json`, JSON.stringify({ method, params }), null);
    return await call("send", directory);
  } catch (error) {
    await call("clean", directory).catch(() => {});
    throw error;
  }
}

export function setCoreDocument(name, on, version, value) {
  return send("doc.set", { name, on, version, value });
}

export async function writeRemoteTodo(on, path, text, expected) {
  const reply = await send("todo.write", { on, path, text, expected });
  if (reply.result !== true) throw new Error(reply.error?.data?.kind ?? "Remote file write failed");
}
