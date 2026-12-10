import { TextareaState } from "gpui-base";
import { appHome, exec, hc, home, openOverlay, run, terminalRows } from "herdr";
import os from "os";
import { Connection } from "./chat/connection.js";
import { DialogCard } from "./chat/dialogs.js";
import { openFile } from "./chat/files.js";
import { activeTranscript } from "./chat/native-session.js";
import { Store } from "./chat/store.js";
import { answerArgs, cardState, codexScreenTurn, displayPrompt, draftImages, lastPrompt, lastReplyInfo, matchedScreenMarkdown, nativePrompt, nativeReplyInfo, replyLink, replyTarget, snapshotDraft, terminalPrompt, terminalStatus, visibleReply } from "./model.js";

const TERMINAL_KEYS = new Set(["up", "down", "enter", "esc"]);
const steerTurns = globalThis[Symbol.for("herdr-zen-mode.steer-turns")] ??= new Map();
const imageDirectory = () => `${appHome()}/data/herdr-zen-mode/images`;
const oneLine = text => (text ?? "").replace(/\s+/g, " ").trim();

function readCodexMessages(path) {
  // Filter before taking the tail so large tool outputs don't displace the user prompt.
  const messages = '"type":"message"[^}]*"role":"(assistant|user)"|"type":"(agent_message|user_message)"';
  return exec("sh", ["-c", 'rg --color never --no-filename -e "$1" -- "$2" | tail -c 524288', "sh", messages, path], { timeout: 3500 });
}

function tail(text, blocked) {
  return String(text).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .trimEnd().split("\n").map(line => blocked ? line.trimEnd() : line.trim())
    .filter(line => !line || !/^[─━╼◆·│╭╮╰╯\s]+$|^(?:└\s*)?Tip:|^[›❯]\s*Ask Codex to do anything/.test(line))
    .slice(blocked ? -20 : -14).map(line => line.slice(0, 700)).join("\n");
}

export function openSession(info, provider = info.provider) {
  if (info.host && !info.handoff) {
    openOverlay({ mod: "herdr-zen-chat", kind: "dialog", width: 0.8, height: 0.84,
      props: { chat: info.chat, peek: info.address, provider } });
  } else run("terminal.peek", { terminal: info.terminal });
}

export class Session {
  constructor(info, cx, transferredDraft) {
    this.info = info;
    this.store = new Store();
    this.expanded = new Set();
    this.inputFocused = false;
    this.input = TextareaState.new({ placeholder: "Reply…", rows: 1 });
    this.input.set_auto_grow(1, 6);
    this.draftKey = `herdr-zen-mode:draft:${info.id}`;
    this.imageAttachments = new Map();
    this.nextImage = 0;
    const storedDraft = transferredDraft ?? this.storedDraft();
    if (storedDraft) this.restoreDraft(storedDraft);
    this.input.on("change", (_event, cx) => {
      if (this.closed) return;
      this.saveDraft();
      cx.notify();
    });
    this.input.on("focus", (_event, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_event, cx) => { this.inputFocused = false; cx.notify(); });
    this.input.on("paste_other", (_event, cx) => this.pasteImage(cx));
    this.dialog = new DialogCard(cx => cx?.notify(), () => {});
    if (info.host) {
      this.connection = new Connection({
        chat: info.chat, expectedTerminal: info.address, attachOnly: true,
        onRecord: (record, cx) => this.record(record, cx),
        onChange: cx => {
          if (!this.connected) {
            this.store.loaded = false;
            this.dialog.sync(null);
          }
          cx.notify();
        },
      });
      this.connection.start(cx);
    }
  }

  get connected() {
    return this.connection?.status === "connected" && this.store.loaded;
  }

  get state() {
    return cardState(this.info, this.store.state, this.connected);
  }

  get images() {
    return draftImages(this.input.tokens(), this.imageAttachments);
  }

  takeDraft() {
    const draft = { content: this.input.content(), attachments: this.imageAttachments, nextImage: this.nextImage };
    this.imageAttachments = new Map();
    this.draftTransferred = true;
    return draft;
  }

  restoreDraft(draft) {
    this.imageAttachments = new Map(draft.attachments);
    this.nextImage = draft.nextImage;
    this.input.set_value(draft.content);
  }

  storedDraft() {
    const raw = sessionStorage.getItem(this.draftKey);
    return raw ? JSON.parse(raw) : null;
  }

  saveDraft() {
    const draft = snapshotDraft(this.input.content(), this.imageAttachments, this.nextImage);
    if (draft) sessionStorage.setItem(this.draftKey, JSON.stringify(draft));
    else sessionStorage.removeItem(this.draftKey);
    return draft;
  }

  get target() {
    return replyTarget(this.info, this.store.state, this.connected, this.images.length > 0);
  }

  get steerTarget() {
    return replyTarget(this.info, this.store.state, this.connected, this.images.length > 0, "steer");
  }

  get prompt() {
    const turn = steerTurns.get(this.info.id);
    if (turn) return turn.initial;
    const stored = lastPrompt(this.store.items);
    if (this.info.handoff || !this.info.host) {
      const transcriptPrompt = this.transcript?.terminal === this.info.terminal ? this.nativeLastPrompt : "";
      const screenPrompt = this.currentScreenTurn?.prompt;
      const samePrompt = transcriptPrompt && oneLine(screenPrompt) === oneLine(transcriptPrompt);
      return this.sentPrompt || (samePrompt ? transcriptPrompt : screenPrompt) || transcriptPrompt || stored;
    }
    return this.sentPrompt || stored;
  }

  get promptDisplay() {
    const turn = steerTurns.get(this.info.id);
    if (turn?.initialDisplay !== undefined) return turn.initialDisplay;
    const prompt = this.prompt;
    const softWrapped = this.info.terminalProvider === "codex" && prompt !== this.nativeLastPrompt
      && (turn || (!this.sentPrompt && prompt === this.currentScreenTurn?.prompt));
    return displayPrompt(prompt, Boolean(softWrapped));
  }

  get steers() {
    return steerTurns.get(this.info.id)?.messages ?? [];
  }

  record(record, cx) {
    if (this.closed) return;
    const previousPrompt = this.sentPrompt ? lastPrompt(this.store.items) : "";
    if (record.t === "snapshot") this.store.snapshot(record);
    else if (record.t === "patch") {
      if (!this.store.patch(record)) {
        this.store.loaded = false;
        this.dialog.sync(null);
        this.connection.resync();
        cx.notify();
        return;
      }
    } else if (record.t === "toast") {
      if (record.level !== "info") this.error = record.text;
      cx.notify();
      return;
    } else return;
    const dialog = this.store.state.dialog;
    this.checkSteers(lastPrompt(this.store.items));
    if (this.sentPrompt && previousPrompt !== lastPrompt(this.store.items)) this.sentPrompt = "";
    if (this.dialog.sync(dialog, cx)) this.expanded.clear();
    this.revealReply();
    cx.notify();
  }

  preview() {
    if (this.state === "blocked") return this.terminalText || "";
    return visibleReply(this.latestReply(), this.waitingForReply);
  }

  latestReply() {
    if (this.info.host && !this.info.handoff) return lastReplyInfo(this.store.items);
    if (this.transcriptReply) return this.nativeLastReply;
    const turn = this.currentScreenTurn;
    if (turn) {
      const rich = this.linkedScreenTurn;
      const text = rich?.key === turn.key && rich.reply === turn.reply ? rich.markdown : turn.reply;
      return text ? { key: turn.key, text } : null;
    }
    if (this.info.terminalProvider === "codex") return null;
    if (this.state === "working" || (this.waitingForReply && !this.waitingForReply.sawWork)) return null;
    return this.terminalText ? { key: this.info.terminal, text: this.terminalText } : null;
  }

  revealReply() {
    if (this.waitingForReply && visibleReply(this.latestReply(), this.waitingForReply)) this.waitingForReply = null;
  }

  get currentScreenTurn() {
    return this.screenTurn?.terminal === this.info.terminal ? this.screenTurn : null;
  }

  get transcriptReply() {
    const path = this.transcript?.path;
    const prompt = this.currentScreenTurn?.prompt;
    if (prompt && oneLine(prompt) !== oneLine(this.nativeLastPrompt)) return "";
    return ["ready", "working"].includes(this.state) && path && this.transcript.terminal === this.info.terminal &&
      path === this.nativeLastReply?.path ? this.nativeLastReply.text : "";
  }

  readCodexScreen(text, terminal) {
    const next = codexScreenTurn(text);
    if (!next) return false;
    const previous = this.currentScreenTurn;
    const prompt = next.prompt || previous?.prompt || "";
    const samePrompt = oneLine(prompt) === oneLine(previous?.prompt);
    const keepPreviousReply = (!next.prompt && !next.reply) || (next.toolsOnly && samePrompt && !this.waitingForReply);
    const reply = keepPreviousReply ? previous?.reply || "" : next.reply;
    if (prompt === previous?.prompt && reply === previous.reply && next.activity === previous.activity) return false;
    const newTurn = !previous || !samePrompt || (previous.reply && !reply);
    if (newTurn && next.prompt) {
      this.checkSteers(prompt);
      if (previous?.prompt || oneLine(this.sentPrompt) === oneLine(prompt)) this.sentPrompt = "";
    }
    if (newTurn) this.screenTurnId = (this.screenTurnId ?? 0) + 1;
    this.screenTurn = {
      terminal, prompt, reply, activity: next.activity,
      key: `screen:${terminal}:${this.screenTurnId}`,
    };
    return true;
  }

  async readTerminal(cx) {
    const address = this.info.terminal;
    const codex = this.info.terminalProvider === "codex";
    if (!codex) this.readNativePrompt(cx);
    if (this.state === "working") {
      if (this.waitingForReply) this.waitingForReply.sawWork = true;
      if (!codex) return;
    }
    // Codex prompt and reply parsing must see the same source with or without a terminal peek.
    const buffer = codex ? null : terminalRows(address, 0, 0);
    const screen = buffer && terminalRows(address, Math.max(0, buffer.total - 24), 24);
    let text;
    if (screen) text = screen.rows.map(row => row.cells.map(cell => cell.text || " ").join("")).join("\n");
    else {
      const result = await hc(["read", "--lines", "0", address]);
      if (result.code !== 0) return;
      text = result.stdout;
    }
    if (!this.closed && this.info.terminal === address) {
      const preview = tail(text, this.state === "blocked");
      const screenChanged = codex && this.state !== "blocked" && this.readCodexScreen(text, address);
      if (screenChanged || this.terminalText !== preview) {
        this.terminalText = preview;
        this.revealReply();
        cx.notify();
      }
      if (codex) this.readNativePrompt(cx);
    }
  }

  async linkCodexScreen(cx) {
    const turn = this.currentScreenTurn;
    const anchor = turn?.prompt.split("\n").find(line => line.trim().length >= 5)?.trim().slice(0, 100);
    const now = Date.now();
    const attempt = this.screenLinkAttempt;
    if (!anchor || !turn.reply || now - (attempt?.at ?? 0) < 2500) return;
    if (attempt?.key === turn.key && attempt.reply === turn.reply && (attempt.matched || now - attempt.at < 15000)) return;
    this.screenLinkAttempt = { key: turn.key, reply: turn.reply, at: now };
    const files = await exec("find", [`${home()}/.codex/sessions`, "-type", "f", "-name", "rollout-*.jsonl",
      "-mtime", "-7", "-print"], { timeout: 3000 });
    const paths = files.stdout.trim().split("\n").filter(Boolean);
    if (files.code !== 0 || !paths.length) return;
    const matched = await exec("rg", ["--files-with-matches", "--fixed-strings", "--color", "never", "--",
      JSON.stringify(anchor).slice(1, -1), ...paths], { timeout: 3500 });
    if (matched.code > 1 || this.closed || this.currentScreenTurn?.key !== turn.key) return;
    let markdown = null;
    for (const path of matched.stdout.trim().split("\n").filter(Boolean)) {
      const current = await readCodexMessages(path);
      if (current.code !== 0) continue;
      const candidate = matchedScreenMarkdown(current.stdout, turn, this.state === "working");
      if (!candidate) continue;
      if (markdown) {
        markdown = null;
        break;
      }
      markdown = candidate;
    }
    if (this.closed || this.currentScreenTurn?.key !== turn.key || this.currentScreenTurn?.reply !== turn.reply) return;
    if (markdown) {
      this.screenLinkAttempt.matched = true;
      this.linkedScreenTurn = { key: turn.key, reply: turn.reply, markdown };
      cx.notify();
    }
  }

  readNativePrompt(cx) {
    const { terminal, terminalProvider } = this.info;
    const provider = ["claude-code", "claude_code"].includes(terminalProvider) ? "claude" : terminalProvider;
    if (!["pi", "claude", "codex"].includes(provider) || this.historyBusy || Date.now() < (this.historyDue ?? 0)) return;
    this.historyDue = Date.now() + (this.state === "working" ? 1000 : 4000);
    this.historyBusy = true;
    cx.spawn(async cx => {
      try {
        if (this.transcript?.terminal !== terminal || Date.now() >= this.transcript.expires) {
          const path = await activeTranscript(terminal, provider);
          this.transcript = { terminal, path, expires: Date.now() + (path ? 45000 : 15000) };
        }
        if (this.closed || this.info.terminal !== terminal) return;
        if (!this.transcript.path) {
          if (provider === "codex") await this.linkCodexScreen(cx);
          return;
        }
        const path = this.transcript.path;
        let result = await exec("tail", ["-c", "524288", "--", path]);
        const screenPrompt = this.currentScreenTurn?.prompt;
        if (provider === "codex" && result.code === 0 && screenPrompt &&
          oneLine(screenPrompt) !== oneLine(this.nativeLastPrompt) && !nativePrompt(result.stdout)) {
          const messages = await readCodexMessages(path);
          if (messages.code === 0 && messages.stdout.trim()) result = messages;
        }
        if (this.closed || this.info.terminal !== terminal) return;
        if (result.code !== 0) return;
        const prompt = nativePrompt(result.stdout);
        const reply = nativeReplyInfo(result.stdout, this.state === "working");
        let changed = false;
        if (prompt && prompt !== this.nativeLastPrompt) {
          if (!this.currentScreenTurn?.prompt || oneLine(prompt) === oneLine(this.currentScreenTurn.prompt)) {
            this.checkSteers(prompt);
            if (this.nativeLastPrompt || this.sentPrompt === prompt) this.sentPrompt = "";
          }
          this.nativeLastPrompt = prompt;
          changed = true;
        }
        if (path !== this.nativeLastReply?.path || reply?.key !== this.nativeLastReply.key || (reply?.text ?? "") !== this.nativeLastReply.text) {
          this.nativeLastReply = { path, key: reply?.key, text: reply?.text ?? "" };
          this.revealReply();
          changed = true;
        }
        if (changed) cx.notify();
      } catch {
        this.historyDue = Date.now() + 15000;
      } finally {
        this.historyBusy = false;
      }
    });
  }

  pasteImage(cx) {
    if (this.action || this.images.length >= 20) return;
    const connection = this.connection;
    this.transact(cx, async () => {
      let attachment;
      if (os.platform() === "linux") {
        const helper = `${appHome()}/mods/herdr-zen-mode/clipboard.cjs`;
        const result = await exec("node", [helper, imageDirectory()], { timeout: 15000 });
        if (result.code !== 0 || !result.stdout) throw new Error(result.stderr.trim() || "Could not read the clipboard image.");
        attachment = { path: result.stdout, local: true };
      } else if (this.connected && !this.info.handoff) {
        const image = await connection.req("clipboard_image", {});
        if (!image?.path) throw new Error("The clipboard has no image.");
        attachment = { path: image.path };
      } else {
        throw new Error("Image paste into terminal cards is available on Linux.");
      }
      if (this.closed) {
        this.discardImage(attachment);
        return;
      }
      this.insertImage(attachment);
    });
  }

  insertImage(attachment) {
    const number = ++this.nextImage;
    const id = `zen-image-${number}`;
    const text = `[Image #${number}]`;
    this.imageAttachments.set(id, attachment);
    try {
      this.input.replace_with_token({ id, text });
    } catch (error) {
      this.imageAttachments.delete(id);
      this.discardImage(attachment);
      throw error;
    }
    this.saveDraft();
  }

  discardImage({ path, local, sent }) {
    if (sent) return;
    if (local) exec("rm", ["-f", "--", path]).catch(() => {});
    else this.connection?.req("detach_image", { path }).catch(() => {});
  }

  async sendToTerminal(address, text, images, mode) {
    const paths = [];
    for (const image of images) {
      if (!address.includes("/")) {
        paths.push(image.path);
        continue;
      }
      if (image.remote?.address !== address) {
        const copy = await hc(["put", "--json", "--", address, image.path]);
        if (copy.code !== 0) throw new Error(copy.stderr.trim() || "Could not send the image to the terminal.");
        const { path } = JSON.parse(copy.stdout);
        if (!path) throw new Error("The terminal didn't return a path for the image.");
        image.remote = { address, path };
      }
      paths.push(image.remote.path);
    }
    const current = await hc(["get", address, "--json"]);
    const status = current.code === 0 && terminalStatus(JSON.parse(current.stdout).status);
    const expected = mode === "steer" ? ["working"] : ["idle", "done"];
    if (this.closed || this.info.terminal !== address || !expected.includes(status)) {
      throw new Error(mode === "steer" ? "The agent is no longer working. Your prompt is still here." :
        "The agent is no longer ready. Your prompt is still here.");
    }
    // The core's --if guard accepts idle and working, but has no done value.
    const guard = status === "done" ? [] : ["--if", status];
    const submitted = terminalPrompt(text, paths);
    const result = await hc(["send", ...guard, "--", address, submitted]);
    if (result.code !== 0) throw new Error(result.stderr.trim() || "Could not send the reply to the terminal.");
    return submitted;
  }

  send(cx, mode = "auto") {
    const text = this.input.value().trim();
    const images = [...this.images];
    const target = mode === "steer" ? this.steerTarget : this.target;
    if ((!text && !images.length) || !target || this.action) return;
    const initialPrompt = this.prompt;
    const initialDisplay = this.promptDisplay;
    const submittedContent = JSON.stringify(this.input.content());
    const draft = text || "Image attachment";
    const previouslyHeld = this.waitingForReply;
    const wasExpanded = this.replyExpanded;
    if (target.mode !== "followUp") {
      this.waitingForReply = { ...this.latestReply(), sawWork: false };
      this.replyExpanded = false;
    }
    this.sendingImages = images;
    this.transact(cx, async () => {
      let sent = false;
      let submitted = draft;
      try {
        if (target.kind === "chat") {
          const paths = images.map(image => image.path);
          await this.connection.req("send", { text, mode: target.mode, ...(paths.length ? { images: paths } : {}) }, { timeout: 90000 });
        } else {
          submitted = await this.sendToTerminal(target.address, text, images, target.mode);
        }
        sent = true;
        for (const image of images) image.sent = true;
        if (target.mode === "steer") {
          const turn = steerTurns.get(this.info.id) ?? { initial: initialPrompt, initialDisplay, messages: [] };
          turn.messages.push({ text: draft, submitted });
          steerTurns.set(this.info.id, turn);
        } else if (target.mode !== "followUp") {
          steerTurns.delete(this.info.id);
        }
        if (!this.closed) {
          if (target.mode === "auto" || target.mode === undefined) this.sentPrompt = draft;
          if (JSON.stringify(this.input.content()) === submittedContent) {
            this.input.set_value("");
            for (const image of this.imageAttachments.values()) this.discardImage(image);
            this.imageAttachments.clear();
            this.nextImage = 0;
            this.saveDraft();
          }
        } else if (JSON.stringify(this.storedDraft()?.content) === submittedContent) {
          sessionStorage.removeItem(this.draftKey);
        }
      } finally {
        if (!sent && target.mode !== "followUp") {
          this.waitingForReply = previouslyHeld;
          this.replyExpanded = wasExpanded;
        }
        this.sendingImages = null;
        if (this.closed && !sent && !this.draftTransferred) {
          for (const image of images) {
            if (!this.parkedImages?.has(image)) this.discardImage(image);
          }
        }
      }
    });
  }

  checkSteers(prompt) {
    const turn = steerTurns.get(this.info.id);
    if (!turn || !prompt) return;
    const displayed = oneLine(displayPrompt(prompt, this.info.terminalProvider === "codex"));
    if (displayed !== oneLine(turn.initialDisplay ?? displayPrompt(turn.initial)) &&
      !turn.messages.some(message => oneLine(displayPrompt(message.submitted)) === displayed || oneLine(message.text) === displayed)) {
      this.forgetSteers();
    }
  }

  forgetSteers() {
    steerTurns.delete(this.info.id);
  }

  openLink(raw, cx) {
    const cwd = this.store.state.cwd || this.info.cwd;
    const link = replyLink(raw, cwd);
    if (!link) return;
    if (link.web) return cx.open_url(link.web);
    cx.spawn(async cx => {
      try {
        if (this.info.terminal.includes("/")) throw new Error("Open this file on the session's machine.");
        const platform = os.platform();
        const directory = ["linux", "darwin"].includes(platform) && !link.url && !link.line
          && (await exec("test", ["-d", link.path])).code === 0;
        if (link.url || directory || /\.html?$/i.test(link.path) || !this.info.tab || !this.info.space) {
          const opener = platform === "darwin" ? "open" : "xdg-open";
          const result = await exec(opener, [link.url ?? link.path]);
          if (result.code !== 0) throw new Error(result.stderr.trim() || "Could not open the file.");
        } else {
          await openFile({ path: link.path, line: link.line, cwd, tab: this.info.tab, space: this.info.space });
        }
      } catch (error) {
        if (this.closed) return;
        this.error = String(error?.message ?? error);
        cx.notify();
      }
    });
  }

  answer(id, kind, value, cx) {
    if (!this.connected || this.action) return;
    const args = answerArgs(this.store.state.dialog, id, kind, value, this.dialog.value());
    if (args) this.transact(cx, () => this.connection.req("dialog_answer", args));
  }

  terminalKey(key, cx) {
    if (this.state !== "blocked" || this.action || !TERMINAL_KEYS.has(key)) return;
    const address = this.info.terminal;
    this.transact(cx, async () => {
      const current = await hc(["get", address, "--json"]);
      if (current.code !== 0 || this.closed || this.info.terminal !== address ||
        terminalStatus(JSON.parse(current.stdout).status) !== "blocked") {
        throw new Error("The terminal's prompt changed. Check the latest output.");
      }
      const result = await hc(["keys", address, key]);
      if (result.code !== 0) throw new Error(result.stderr.trim() || "Could not send this key.");
      await this.readTerminal(cx);
    });
  }

  transact(cx, action) {
    this.action = true;
    this.error = null;
    cx.notify();
    cx.spawn(async cx => {
      try {
        await action();
      } catch (error) {
        if (!this.closed) this.error = String(error?.message ?? error);
      } finally {
        this.action = false;
        if (!this.closed) cx.notify();
      }
    });
  }

  open() {
    openSession(this.info, this.info.provider ?? this.store.state.provider);
  }

  close({ keepDraft = false } = {}) {
    if (this.closed) return;
    const draft = keepDraft ? this.saveDraft() : null;
    if (!keepDraft && !this.draftTransferred) sessionStorage.removeItem(this.draftKey);
    this.parkedImages = new Set(draft?.attachments.map(([, image]) => image));
    this.closed = true;
    for (const image of this.imageAttachments.values()) {
      if (!this.parkedImages.has(image) && !this.sendingImages?.includes(image)) this.discardImage(image);
    }
    this.connection?.close();
    this.dialog.sync(null);
    this.input.release?.();
  }
}
