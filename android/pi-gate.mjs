// Installed alongside Pi's existing permission check. Never inject terminal keys.
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { lstatSync, mkdirSync } from "node:fs";

export async function zenDecision(ctx, command, select) {
    const terminal = process.env.HC_TERMINAL_ID;
    const session = ctx.sessionManager.getSessionFile();
    if (!terminal || !session || process.platform !== "linux" || process.env.HERDR_CHAT_HOST)
        return select();
    const id = randomUUID();
    const controller = new AbortController();
    let decision, peer, closed = false;
    const server = createServer(socket => {
        socket.on("error", () => {});
        socket.setTimeout(3000, () => socket.destroy());
        if (closed || decision) return socket.destroy();
        socket.write(JSON.stringify({id, terminal, session, command}) + "\n");
        let text = "";
        socket.on("data", chunk => {
            text += chunk;
            if (text.length > 512 || closed || decision) return socket.destroy();
            if (!text.includes("\n")) return;
            let answer;
            try { answer = JSON.parse(text); } catch { return socket.destroy(); }
            if (answer.id !== id || !["Yes", "No"].includes(answer.choice) || ctx.signal?.aborted)
                return socket.destroy();
            peer = socket;
            decision = answer.choice;
            controller.abort();
        });
    });
    try {
        const dir = homedir() + "/.local/share/herdr-zen/gates";
        mkdirSync(dir, {recursive:true, mode:0o700});
        const info = lstatSync(dir);
        if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077))
            return select();
        await new Promise((ok, fail) => {
            server.once("error", fail);
            server.listen(dir + "/" + process.pid, ok);
        });
    } catch {
        return select();
    }
    try {
        const local = await select(controller.signal);
        if (ctx.signal?.aborted) return undefined;
        if (decision && local == null) {
            peer.end('{"ok":true}\n');
            return decision;
        }
        return local;
    } finally {
        closed = true;
        server.close();
    }
}
