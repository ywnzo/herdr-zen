const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const formats = new Map([
  ["image/png", "png"], ["image/jpeg", "jpg"], ["image/webp", "webp"], ["image/gif", "gif"],
]);
const readers = [
  process.env.WAYLAND_DISPLAY && ["wl-paste", ["--list-types"], type => ["--no-newline", "--type", type]],
  process.env.DISPLAY && ["xclip", ["-selection", "clipboard", "-t", "TARGETS", "-o"], type => ["-selection", "clipboard", "-t", type, "-o"]],
].filter(Boolean);

function capture(directory) {
  let available = false;
  for (const [command, typesArgs, readArgs] of readers) {
    let types;
    try {
      types = execFileSync(command, typesArgs, { timeout: 2500, maxBuffer: 64 * 1024, stdio: ["ignore", "pipe", "ignore"] })
        .toString().split(/\s+/);
    } catch (error) {
      available ||= error.code !== "ENOENT";
      continue;
    }
    available = true;
    const type = [...formats.keys()].find(format => types.includes(format));
    if (!type) continue;
    let bytes;
    try {
      bytes = execFileSync(command, readArgs(type), { timeout: 4000, maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      throw new Error("Could not read the clipboard image. Try copying it again.");
    }
    if (!bytes.length) continue;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const path = join(directory, `image-${randomUUID()}.${formats.get(type)}`);
    writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
    return path;
  }
  if (!available) throw new Error("Image paste needs wl-paste on Wayland or xclip on X11.");
  throw new Error("The clipboard has no supported image.");
}

try {
  process.stdout.write(capture(process.argv[2]));
} catch (error) {
  process.stderr.write(error.message);
  process.exitCode = 1;
}
