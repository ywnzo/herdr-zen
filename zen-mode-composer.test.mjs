import test from "node:test";
import assert from "node:assert/strict";
import { replyTarget, lastPrompt, nativePrompt, nativeReply, terminalPrompt, draftImages, snapshotDraft, codexScreenTurn } from "./mods/herdr-zen-mode/model.js";
import * as mode from "./mods/herdr-zen-mode/model.js";

test("an idle handoff sends to the native terminal instead of its paused chat host", () => {
  const session = { address: "t1", terminal: "t2", host: true, handoff: true, status: "done" };
  assert.deepEqual(replyTarget(session, { phase: "handoff" }, true), { kind: "terminal", address: "t2" });
  assert.deepEqual(replyTarget(session, { phase: "handoff" }, true, true), { kind: "terminal", address: "t2" });
  assert.equal(replyTarget({ ...session, status: "blocked" }, null, false), null);
});

test("native terminal cards can send image-only replies and keep multiline text with attachments", () => {
  const session = { terminal: "t2", host: false, status: "idle" };
  assert.deepEqual(replyTarget(session, null, false, true), { kind: "terminal", address: "t2" });
  const paths = ["/home/user/App Data/screenshot.png"];
  const attachment = 'Open and view the attached image files:\n- "/home/user/App Data/screenshot.png"';
  assert.equal(terminalPrompt("", paths), attachment);
  assert.equal(terminalPrompt("First line\nSecond line", paths), `First line\nSecond line\n\n${attachment}`);
  assert.equal(terminalPrompt("No attachment", []), "No attachment");
});

test("Zen prompt previews omit the generated attachment instructions and keep the prompt text", () => {
  const prompt = "Fix this layout [Image #1]\nKeep the current colors.";
  const paths = ["/home/user/App Data/screenshot.png", '/tmp/image "two".png'];
  const submitted = terminalPrompt(prompt, paths);
  assert.equal(mode.displayPrompt(submitted), prompt);
  assert.equal(mode.displayPrompt(submitted.replace("screenshot.png", "screen\nshot.png")), prompt);
  assert.equal(mode.displayPrompt(terminalPrompt("", paths)), "Image attachment");
  assert.equal(mode.displayPrompt(""), "");
  const literal = 'Open and view the attached image files:\n- "relative.png"\nThen summarize them.';
  assert.equal(mode.displayPrompt(literal), literal);
});

test("Zen rejoins soft-wrapped Codex prompts while retaining paragraphs and list items", () => {
  const wrapped = "make the reply and prompt input the same width as before\n  but allow the title to be wider.\n\n- First\n- Second";
  assert.equal(mode.displayPrompt(wrapped, true), "make the reply and prompt input the same width as before but allow the title to be wider.\n\n- First\n- Second");
  assert.equal(mode.displayPrompt(wrapped), wrapped);
  const folded = 'and now the prompt is broken [Image #1] Open and view the attached image files: - "/home/user/App Data/screen…';
  assert.equal(mode.displayPrompt(folded, true), "and now the prompt is broken [Image #1]");
  const screen = [`› ${folded}`, "     11 +const TITLE_WIDTH = 1040;", "        ⋮", "    + Show details",
    "    ⌕ 6 tool calls · Searched for a theme", "• I verified the layout.", "› Ask Codex to do anything"].join("\n");
  const turn = codexScreenTurn(screen);
  assert.equal(turn.prompt, folded);
  assert.equal(turn.reply, "I verified the layout.");
});

test("Zen lets list continuations reflow without joining distinct items or changing code", () => {
  const prompt = [
    "Here is the proposal:", "", "1. Fetch the sender logo and cache", "   the result for six hours.",
    "2. Use a fallback if the first lookup fails.", "   Keep the existing avatar if both fail.", "",
    "# Example", "```text", "the first line", "the second line", "```", "",
    "Then check the result", "   at small widths.",
  ].join("\n");
  assert.equal(mode.displayPrompt(prompt, true), [
    "Here is the proposal:", "", "1. Fetch the sender logo and cache the result for six hours.",
    "2. Use a fallback if the first lookup fails. Keep the existing avatar if both fail.", "",
    "# Example", "```text", "the first line", "the second line", "```", "", "Then check the result at small widths.",
  ].join("\n"));
  assert.equal(mode.displayPrompt(prompt), prompt);
});

test("inline image tokens determine attachment order and removing a token removes it from the send", () => {
  const first = { path: "first.png" }, second = { path: "second.png" }, deleted = { path: "deleted.png" };
  const attachments = new Map([["image-1", first], ["image-2", second], ["image-3", deleted]]);
  const token = (id, start) => ({ token: { id }, range: { start } });
  assert.deepEqual(draftImages([token("image-1", 23), token("image-2", 0), token("unknown", 12)], attachments),
    [second, first]);
  assert.deepEqual(draftImages([], attachments), []);
});

test("a parked draft preserves text, inline tokens and only referenced attachments", () => {
  const token = { token: { id: "zen-image-3", text: "[Image #3]" }, range: { start: 6, end: 16 } };
  const content = { text: "Draft [Image #3]\nSecond line", tokens: [token] };
  const image = { path: "/images/three.png", local: true };
  const attachments = new Map([["zen-image-2", { path: "/images/deleted.png" }], ["zen-image-3", image]]);
  const stored = JSON.parse(JSON.stringify(snapshotDraft(content, attachments, 3)));
  assert.deepEqual(stored, { content, attachments: [["zen-image-3", image]], nextImage: 3 });
  assert.equal(snapshotDraft({ text: "", tokens: [] }, attachments, 3), null);
});

test("Codex screen updates use the submitted prompt and latest reply from that terminal", () => {
  const screen = [
    "› First prompt",
    "• Old answer",
    "  Worked for 5s • 12:45 PM",
    "› Check the Mac build on",
    "  the native runner",
    "• Here is the current finding.",
    "  It spans two lines.",
    "  ▸ 6 tool calls",
    '• ::browser-complete{title="Internal status"}',
    "• Checking logs (1m 30s • esc to interrupt)",
    "  └ Tip: ignored",
    "› An unsent draft",
    "  GPT-6.1-Sol medium · project",
  ].join("\n");
  assert.deepEqual(codexScreenTurn(screen), {
    prompt: "Check the Mac build on\nthe native runner", reply: "Here is the current finding.\nIt spans two lines.", activity: "Checking logs",
  });
  assert.deepEqual(codexScreenTurn("› Old prompt\n• Old reply\n› New prompt\n› Ask Codex to do anything"), {
    prompt: "New prompt", reply: "",
  });
  assert.deepEqual(codexScreenTurn("› Real prompt\n• Old answer\n› <hc from=\"t45\">Report</hc>\n• New answer\n› Ask Codex to do anything"), {
    prompt: "Real prompt", reply: "New answer",
  });
  assert.equal(lastPrompt([{ kind: "user", text: "My prompt" }, { kind: "user", text: '<hc from="t45">Report</hc>' }]), "My prompt");
  assert.deepEqual(codexScreenTurn("› a co takhle nejake animace v hero?\n• V hero Výhledu se odhalí fotky.\n› Ask Codex to do anything"), {
    prompt: "a co takhle nejake animace v hero?", reply: "V hero Výhledu se odhalí fotky.",
  });
});

test("Codex activity with trailing shortcuts stays out of the reply", () => {
  const chrome = "Reviewing approval request (8m 29s • esc to interrupt) · 1 background terminal running · /ps to view · /stop to close";
  assert.deepEqual(codexScreenTurn(`• An actual update.\n• ${chrome}\n› Ask Codex to do anything`), {
    prompt: "", reply: "An actual update.", activity: "Working",
  });
  assert.deepEqual(codexScreenTurn(`• ${chrome}\n› Ask Codex to do anything`), {
    prompt: "", reply: "", activity: "Working",
  });
});

test("Codex edit cards and tool details stay out of Zen replies", () => {
  const toolRows = [
    "• Edited mods/herdr-zen-mode/session.js (+6 -2) 241- if (!anchor)",
    "  242+ return next;",
    "  • Show details",
    "• Ran node --test",
    "  └ Tests passed",
    "• Show details",
  ];
  const parse = lines => codexScreenTurn([...lines, "› Ask Codex to do anything"].join("\n"));
  const prompt = "Fix the preview";
  assert.deepEqual(parse([`› ${prompt}`, "• Edited the settings to preserve your layout.", ...toolRows]), {
    prompt, reply: "Edited the settings to preserve your layout.",
  });
  assert.deepEqual(parse([`› ${prompt}`, ...toolRows]), { prompt, reply: "", toolsOnly: true });
  assert.deepEqual(parse([`› ${prompt}`, ...toolRows, "• The preview is ready."]), {
    prompt, reply: "The preview is ready.",
  });
});

test("Codex browser tool cards do not replace the agent reply", () => {
  const parse = lines => codexScreenTurn([...lines, "› Ask Codex to do anything"].join("\n"));
  assert.deepEqual(parse(["› Check the reference", "• I’ll verify the details.", "• Opened https://example.com/reference"]), {
    prompt: "Check the reference", reply: "I’ll verify the details.",
  });
  assert.deepEqual(parse(["› Check the reference", "• Opened https://example.com/reference"]), {
    prompt: "Check the reference", reply: "", toolsOnly: true,
  });
  assert.equal(parse(["• Opened the reference and found the answer."]).reply, "Opened the reference and found the answer.");
});

test("a terminal peek preserves the entire reply and only matching transcript text supplies links", () => {
  const prompt = "jaka je cesta k tomu projektu lokalne?";
  const screen = [
    `› ${prompt}                 │`,
    "                                       │",
    "• Lokální složka webu je prezentace.   │",
    "                                       │",
    "  Přímo můžeš otevřít index.html.      │",
    "  Worked for 3s • 5:43 PM             │",
    "›                                      │",
    "  GPT-6.2-Sol high · project           │",
    "                                       │ esc close · c copy path",
  ].join("\n");
  const turn = codexScreenTurn(screen);
  assert.deepEqual(turn, { prompt, reply: "Lokální složka webu je prezentace.\n\nPřímo můžeš otevřít index.html." });
  const rich = "Lokální složka webu je [prezentace](/project/prezentace).\n\nPřímo můžeš otevřít [index.html](/project/prezentace/index.html).";
  const log = (user, reply) => [
    { type: "response_item", payload: { role: "user", content: user } },
    { type: "response_item", payload: { role: "assistant", phase: "final_answer", content: reply } },
  ].map(row => JSON.stringify(row)).join("\n");
  assert.equal(mode.matchedScreenMarkdown(log(prompt, rich), turn), rich);
  assert.equal(mode.matchedScreenMarkdown(log("A different prompt", rich), turn), null);
  assert.equal(mode.matchedScreenMarkdown(log(prompt, "A different reply"), turn), null);
});

test("rendered Codex list bullets and hidden metadata still match the original download links", () => {
  const prompt = "make it as a new release";
  const markdown = ["[Release is live](https://example.com/releases/v1).", "",
    "- [Download Linux](https://example.com/linux). Replace the executable.",
    "- [Download Android](https://example.com/android). **Keep your data.**", "",
    "**Suggested next prompt**", "", "> Test the updater.", "",
    "<oai-mem-citation>", "<citation_entries>", "Example metadata", "</citation_entries>", "</oai-mem-citation>"].join("\n");
  const screen = [`› ${prompt}`, "• Release is live.", "", "  • Download Linux. Replace the executable.",
    "  • Download Android. Keep your data.", "", "  Suggested next prompt", "", "  > Test the updater.",
    "› Ask Codex to do anything"].join("\n");
  const log = [
    { type: "response_item", payload: { role: "user", content: prompt } },
    { type: "response_item", payload: { role: "assistant", phase: "final_answer", content: markdown } },
  ].map(row => JSON.stringify(row)).join("\n");
  const turn = codexScreenTurn(screen);
  assert.equal(mode.matchedScreenMarkdown(log, turn), markdown);
  assert.equal(mode.matchedScreenMarkdown(log, { ...turn, prompt: "Different prompt" }), null);
  assert.equal(mode.matchedScreenMarkdown(log, { ...turn, reply: turn.reply.replace("executable", "library") }), null);
  assert.match(mode.replyMarkdown(markdown), /\[Download Android\]\(https:\/\/example\.com\/android\)/);
  assert.doesNotMatch(mode.replyMarkdown(markdown), /Suggested next prompt|Example metadata/);
});

test("working chat replies queue behind the current turn, and decisions protect their inputs", () => {
  const session = { address: "t1", terminal: "t1", host: true };
  const working = { phase: "working", capabilities: { followUp: true } };
  assert.deepEqual(replyTarget(session, working, true), { kind: "chat", mode: "followUp" });
  assert.equal(replyTarget(session, { ...working, dialog: { method: "permission" } }, true), null);
  assert.equal(replyTarget(session, working, false), null);
  assert.equal(replyTarget(session, { phase: "idle", capabilities: { images: false } }, true, true), null);
});

test("steering only targets a connected working host that supports it", () => {
  const session = { address: "t1", terminal: "t1", host: true };
  const working = { phase: "working", capabilities: { steer: true, followUp: true } };
  const steer = (state, connected = true, info = session) => replyTarget(info, state, connected, false, "steer");
  assert.deepEqual(steer(working), { kind: "chat", mode: "steer" });
  assert.deepEqual(replyTarget(session, working, true), { kind: "chat", mode: "followUp" });
  assert.equal(steer({ ...working, phase: "compacting" }), null);
  assert.equal(steer({ ...working, dialog: { method: "permission" } }), null);
  assert.equal(steer({ ...working, capabilities: { steer: false } }), null);
  assert.equal(steer(working, false), null);
  assert.equal(steer(working, true, { ...session, handoff: true, status: "done" }), null);
});

test("working Codex and Claude terminals accept an explicit steer through their own input", () => {
  const session = { terminal: "t2", host: false, status: "working", terminalProvider: "codex" };
  const steer = info => replyTarget(info, null, false, false, "steer");
  assert.deepEqual(steer(session), { kind: "terminal", address: "t2", mode: "steer" });
  assert.deepEqual(steer({ ...session, terminalProvider: "claude-code" }), { kind: "terminal", address: "t2", mode: "steer" });
  assert.equal(steer({ ...session, terminalProvider: "unknown" }), null);
  assert.equal(steer({ ...session, status: "blocked" }), null);
});

test("last prompt skips messages from tools, extensions, and child agents", () => {
  assert.equal(lastPrompt([
    { kind: "user", text: "First" },
    { kind: "user", text: "My latest\nwith a second line", source: "composer" },
    { kind: "user", text: "Internal update", source: "extension" },
    { kind: "user", text: "Child input", parent: "a1" },
  ]), "My latest\nwith a second line");
});

test("terminal history recognizes a Codex request, and keeps Pi image-only prompts", () => {
  const log = [
    { type: "event_msg", payload: { type: "user_message", message: "Show my last prompt" } },
    { type: "event_msg", payload: { type: "user_message", message: "The following is the Codex agent history added since your last approval assessment." } },
    { type: "response_item", payload: { role: "user", content: [{ type: "input_text", text: "<subagent_notification>done</subagent_notification>" }] } },
  ].map(item => JSON.stringify(item)).join("\n");
  assert.equal(nativePrompt(log), "Show my last prompt");
  assert.equal(nativePrompt(JSON.stringify({ type: "message", message: { role: "user", content: [{ type: "image" }] } })), "Image attachment");
});

test("native reply uses the current turn's actual answer and skips Codex commentary", () => {
  const prompt = message => ({ type: "event_msg", payload: { type: "user_message", message } });
  const answer = (message, phase) => ({ type: "event_msg", payload: { type: "agent_message", message, phase } });
  const history = rows => rows.map(row => JSON.stringify(row)).join("\n");
  assert.equal(nativeReply(history([
    prompt("First"), answer("Older reply", "final_answer"), prompt("Latest"),
    answer("Checking the logs.", "commentary"), answer("## Fixed\n\n- One\n- Two", "final_answer"),
  ])), "## Fixed\n\n- One\n- Two");
  assert.equal(nativeReply(history([answer("Old answer", "final_answer"), prompt("New turn"), answer("Working…", "commentary")])), "");
  assert.equal(nativeReply(history([
    answer("Old answer", "final_answer"), prompt("New turn"),
    answer("I found the cause.", "commentary"), { type: "event_msg", payload: { type: "tool_call", message: "Reading files" } },
  ]), true), "I found the cause.");
  assert.equal(nativeReply(history([answer("Old answer", "final_answer"), prompt("New turn")]), true), "Old answer");
});

test("native reply keeps Claude and Pi text blocks and ignores reasoning", () => {
  const message = { role: "assistant", content: [
    { type: "thinking", thinking: "Internal notes" },
    { type: "text", text: "First paragraph." },
    { type: "text", text: "Second paragraph." },
  ] };
  for (const type of ["assistant", "message"]) {
    assert.equal(nativeReply(JSON.stringify({ type, message })), "First paragraph.\n\nSecond paragraph.");
  }
});
