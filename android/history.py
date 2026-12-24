"""Read-only, stateless history pages for a Core-verified live terminal."""
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import stat


HERE = Path(__file__).resolve().parent
SCAN = 8 * 1024 * 1024
PAGE = 480_000


def _proc(pid):
    return Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()


def _fresh(path, start):
    # Reject metadata left by a previous occupant of a recycled PID.
    boot = int(re.search(r"^btime (\d+)", Path("/proc/stat").read_text(), re.M)[1])
    if path.is_symlink() or not path.is_file() or path.stat().st_mtime < boot + int(start) / os.sysconf("SC_CLK_TCK"):
        raise ValueError
    with path.open("rb") as stream:
        return json.loads(stream.read(65536))


def _host(row, provider, pid, chat):
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", chat) or row["labels"].get("herdr-chat.role") not in ("host", "zen-host"):
        return None
    info = _proc(pid)
    argv = Path(f"/proc/{pid}/cmdline").read_bytes().decode().split("\0")
    if (int(info[5]) != pid or Path(argv[1]).name != "main.js" or argv[2] != "serve"
            or argv[argv.index("--chat") + 1] != chat):
        return None
    state = Path(argv[argv.index("--state-dir") + 1])
    if not state.is_absolute():
        return None
    meta = _fresh(state / "chats" / (chat + ".json"), info[19])
    if meta.get("provider") != provider:
        return None
    path = Path(meta["sessionFile"])
    lock = _fresh(Path(str(path) + ".herdr-chat.lock"), info[19])
    if all(d.get("pid") == pid and d.get("chat") == chat and d.get("terminal") == row["address"]
           for d in (meta, lock)) and _proc(pid)[19] == info[19]:
        return path


def _claude(root):
    pid = int(_proc(root)[5])
    if pid <= 1:
        return None
    info = _proc(pid)
    if ((pid != root and int(info[1]) != root) or Path(f"/proc/{pid}/comm").read_text().strip() != "claude"):
        return None
    base = Path(os.getenv("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")
    meta = _fresh(base / "sessions" / f"{pid}.json", info[19])
    uid = meta["sessionId"]
    if meta.get("pid", pid) != pid or not re.fullmatch(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}", uid, re.I):
        return None
    # Exact ID only. Neither cwd nor launch --resume tracks in-process switches.
    path, = (base / "projects").glob(f"*/{uid}.jsonl")
    if not path.parent.is_symlink() and _proc(pid)[19] == info[19] and int(_proc(root)[5]) == pid:
        return path


def _resolve(row, provider):
    pid = int(row["pid"])
    if (pid <= 1 or row.get("state", "live") != "live" or row.get("machine") or row.get("on")
            or not re.fullmatch(r"t[0-9a-z]+", row["address"])):
        return None
    labels = row.get("labels") or {}
    if labels.get("herdr-chat.chat"):
        return _host(row, provider, pid, labels["herdr-chat.chat"])
    if provider == "claude":
        return _claude(pid)
    helper = HERE / (provider + "-session.py")
    if not helper.is_file():
        helper = HERE.parent / "chat-skin" / helper.name
    resolve = runpy.run_path(str(helper))["resolve"]
    extra = (labels["herdr-chat.session"], False) if provider == "pi" else ()
    owner = resolve(row["address"], pid, *extra)
    return Path(owner["session"]) if owner else None


def _hash(value):
    return hashlib.sha256(value.encode("utf8", "replace")).hexdigest()[:32]


def _records(stream, end):
    # Reverse block reads. Keep only the unfinished record between blocks.
    pos = end
    if pos:
        stream.seek(pos - 1)
        pos -= stream.read(1) == b"\n"
    pieces = []
    found = False
    while pos:
        size = min(pos, 131072)
        pos -= size
        stream.seek(pos)
        block = stream.read(size)
        right = len(block)
        while (cut := block.rfind(b"\n", 0, right)) >= 0:
            start = pos + cut + 1
            found = True
            yield start, b"".join([block[cut + 1:right], *reversed(pieces)])
            pieces.clear()
            right = cut
        pieces.append(block[:right])
        if pos and end - pos >= SCAN:
            # Retry a straddling record from its end on the next page. Allow
            # one extra window only if not even one record fits this page.
            if found:
                return
            if end - pos >= 2 * SCAN:
                yield pos, b""
                return
    yield 0, b"".join(reversed(pieces))


_CONTROL = re.compile(
    r"\s*(?:<(?:hc|subagent_notification|environment_context|turn_aborted|system-reminder|"
    r"local-command-(?:caveat|stdout|stderr)|command-(?:name|message|args)|developer_instructions|"
    r"user_instructions|permissions instructions|collaboration_mode|hook_context)(?:\s|>)|"
    r"\[acp_delegate (?:completed|FAILED[^\]]*)\]|# AGENTS\.md instructions\b|"
    r"The following is the Codex agent history added since your last approval assessment\b)",
    re.I,
)


def _prompt(text):
    # Pi may store the expanded skill before the user's Markdown.
    text = re.sub(r'^<acp tokens="[^"]+" type="text" time="[^"]+">m\d+</acp>\r?\n?', '', text)
    if re.match(r'^<skill name="[^"]+" location="[^"]+">\r?\n', text):
        end = re.search(r'\n</skill>(?:\r?\n\r?\n|\s*\Z)', text)
        text = text[end.end():] if end else ""
    # Context and the actual prompt can share one text block.
    text = re.sub(r"^\s*<(system-reminder|environment_context)>.*?</\1>\r?\n\r?\n", "", text, flags=re.S)
    return "" if _CONTROL.match(text) else text


def _reply(text):
    # Match the desktop reply-metadata.js rules, including unfinished footers.
    if "<oai-mem-citation>" not in text:
        return text
    visible, fence = [], ""
    hidden = removed = False
    for line in text.split("\n"):
        if hidden:
            if re.fullmatch(r" {0,3}</oai-mem-citation>\s*", line):
                hidden = False
            continue
        marker = re.match(r" {0,3}(`{3,}|~{3,})(.*)", line)
        if marker:
            if not fence:
                fence = marker[1]
            elif marker[1].startswith(fence) and not marker[2].strip():
                fence = ""
        if not fence and re.fullmatch(r" {0,3}<oai-mem-citation>\s*", line):
            hidden = removed = True
            continue
        visible.append(line)
    return "\n".join(visible).rstrip() if removed else text


def _parts(role, content):
    if role not in ("user", "assistant"):
        return []
    if isinstance(content, str):
        content = [dict(type="text", text=content)]
    if not isinstance(content, list):
        return []
    result, texts = [], []

    def flush():
        text = "\n".join(texts)
        texts.clear()
        if role == "assistant":
            text = _reply(text)
        if text.strip():
            result.append((role, text))

    for part in content:
        if not isinstance(part, dict):
            continue
        kind, text = part.get("type"), part.get("text")
        if role == "user" and kind in ("tool_result", "toolResult"):
            return []
        if kind in ("text", "Text", "input_text", "output_text") and isinstance(text, str) and text.strip():
            if role == "user":
                text = _prompt(text)
            if text:
                texts.append(text)
        elif role == "assistant" and kind in ("toolCall", "tool_use", "server_tool_use"):
            flush()
            result.append(_tool(part))
    flush()
    return result


def _tool(part):
    name = part.get("name")
    if not isinstance(name, str) or not re.fullmatch(r"[\w.-]{1,96}", name):
        name = "tool"
    return "tools", name, _call_key(part.get("call_id") or part.get("id"))


def _call_key(value):
    return _hash(value) if isinstance(value, str) and value else None


def _result(results, call_id, item):
    key = _call_key(call_id)
    if not key:
        return
    failed = (item.get("isError") or item.get("is_error") or item.get("error")
              or item.get("success") is False or item.get("exit_code") not in (None, 0)
              or item.get("status") in ("failed", "error", "cancelled", "aborted"))
    # Codex can write both an output and a completion event, in either order.
    if failed:
        results[key] = "error"
    else:
        results.setdefault(key, "done")


def _internal(row):
    return row.get("isMeta") or row.get("isSidechain") or row.get("isCompactSummary") or "toolUseResult" in row


def _codex(row, pair, rollback, results):
    payload = row.get("payload")
    if not isinstance(payload, dict) or _internal(row) or _internal(payload):
        return [], pair, rollback
    kind = payload.get("type")
    response = row.get("type") == "response_item"
    if response and kind in ("function_call", "custom_tool_call", "web_search_call", "local_shell_call"):
        if not rollback and payload.get("status") in ("completed", "failed", "error"):
            _result(results, payload.get("call_id") or payload.get("id"), payload)
        return ([] if rollback else [_tool(payload)]), "", rollback
    if not rollback and ((response and kind in ("function_call_output", "custom_tool_call_output"))
                         or (row.get("type") == "event_msg" and kind in (
                             "exec_command_end", "patch_apply_end", "mcp_tool_call_end", "web_search_end"))):
        _result(results, payload.get("call_id"), payload)
        return [], pair, rollback
    if response and kind == "message":
        parts = _parts(payload.get("role"), payload.get("content"))
    elif row.get("type") == "event_msg":
        if kind == "thread_rolled_back":
            return [], "", rollback + int(payload["num_turns"])
        if kind == "item_completed":
            item = payload.get("item")
            if not isinstance(item, dict) or _internal(item):
                return [], pair, rollback
            role = {"UserMessage": "user", "AgentMessage": "assistant"}.get(item.get("type"))
            parts = _parts(role, item.get("content"))
        else:
            role = {"user_message": "user", "agent_message": "assistant"}.get(kind)
            parts = _parts(role, payload.get("message"))
    else:
        return [], pair, rollback
    if not parts:
        return [], pair, rollback
    # Codex writes both a UI event and a model response, in either order.
    role, text = parts[0][:2]
    key = _hash(role + text)
    if pair == str(int(not response)) + key:
        return [], "", rollback
    pair = str(int(response)) + key
    if rollback:
        return [], pair, rollback - (role == "user")
    return parts, pair, rollback


def _tree(row, provider, parent, results):
    key, link = ("id", "parentId") if provider == "pi" else ("uuid", "parentUuid")
    if (not row.get(key) or row.get("isSidechain") or row.get("type") == "session"
            or (parent and _hash(row[key]) != parent)):
        return [], parent
    ancestor = row.get(link)
    if provider == "claude" and not ancestor:
        ancestor = row.get("logicalParentUuid")
    parent = _hash(ancestor) if ancestor else "root"
    message = row.get("message") or {}
    if not isinstance(message, dict):
        return [], parent
    role = message.get("role")
    if row.get("type") != ("message" if provider == "pi" else role):
        return [], parent
    if role == "user" and "extension" in (row.get("source"), message.get("source")):
        return [], parent
    content = message.get("content")
    # Claude's toolUseResult marks a hidden row, but its result IDs still count.
    if provider == "pi" and role == "toolResult":
        _result(results, message.get("toolCallId"), message)
    elif provider == "claude" and isinstance(content, list):
        for part in content:
            if not isinstance(part, dict):
                continue
            kind = part.get("type")
            if role == "user" and kind == "tool_result":
                _result(results, part.get("tool_use_id"), part)
            elif role == "assistant" and isinstance(kind, str) and kind.endswith("_tool_result"):
                _result(results, part.get("tool_use_id"), part)
    if _internal(row) or _internal(message):
        return [], parent
    return _parts(role, content), parent


def _page(stream, provider, session, size, cursor, working):
    results = {}
    latest = working and not cursor
    end, parent, rollback, index, length = size, "", 0, 0, 0
    # Numeric offsets and hashes only: never accept a file or session path.
    # For Codex, parent carries the mirror key instead of a branch link.
    if cursor is not None and cursor != "":
        match = re.fullmatch(r"([a-f0-9]{32}):(\d{1,19}):([a-f0-9]{0,33}):(\d{1,10}):(\d{1,9}):(\d{1,9})"
                             r"((?::[01][a-f0-9]{32}){0,128})", cursor)
        if not match or match[1] != session or int(match[2]) > size:
            raise ValueError
        end, parent, rollback, index, length = int(match[2]), match[3], *map(int, match.groups()[3:6])
        for entry in match[7].split(":")[1:]:
            results[entry[1:]] = "error" if entry[0] == "1" else "done"
    messages = []
    budget = PAGE
    for start, raw in _records(stream, end):
        if len(messages) >= 100 or budget < 512:
            break
        try:
            row = json.loads(raw)
        except (ValueError, RecursionError):
            # Oversized Pi tool results put the branch links before the body.
            # Only follow a link when looking for this exact parent, never
            # select a partial write as the leaf of the current branch.
            prefix = raw[:2048].partition(b'"message":')[0].rstrip(b' ,')
            if provider != "pi" or not parent or len(prefix) == len(raw):
                end = start
                continue
            try:
                row = json.loads(prefix + b"}")
            except (ValueError, RecursionError):
                end = start
                continue
        if not isinstance(row, dict):
            end = start
            continue
        if provider == "codex":
            parts, next_parent, next_rollback = _codex(row, parent, rollback, results)
        else:
            parts, next_parent = _tree(row, provider, parent, results)
            next_rollback = 0
        if index:
            parts = parts[:index]
            if length and parts[-1][0] != "tools":
                parts[-1] = parts[-1][0], parts[-1][1][:length]
        index = length = 0
        while parts:
            kind, text = parts[-1][:2]
            text = text.encode("utf8", "replace").decode()
            if len(messages) >= 100 or budget < 512:
                index = len(parts)
                length = len(text)
                break
            cost = len(json.dumps(text)) + (72 if kind == "tools" else 48)
            if cost > budget:
                index, length = len(parts), len(text)
                if messages:
                    break
                # Even an astral character costs at most 12 escaped JSON bytes.
                length -= (PAGE - 50) // 12
                text = text[length:]
            if kind == "tools":
                state = results.pop(parts[-1][2], "running" if latest else "unknown")
                if messages and messages[-1]["kind"] == "tools":
                    messages[-1]["text"] = text + ", " + messages[-1]["text"]
                    messages[-1]["states"].insert(0, state)
                else:
                    messages.append(dict(kind=kind, text=text, states=[state]))
            else:
                messages.append(dict(kind=kind, text=text))
            latest = False
            budget -= cost
            if index:
                break
            parts.pop()
        if index:
            break
        end, parent, rollback = start, next_parent, next_rollback
        if parent == "root":
            end = 0
            break
    older = f"{session}:{end}:{parent}:{rollback}:{index}:{length}" if end else ""
    if older:
        # Bound cross-page evidence; never serialize raw IDs or result payloads.
        for key in list(results)[-128:]:
            older += f":{int(results[key] == 'error')}{key}"
    return dict(messages=messages[::-1], cursor=older, session=session)


def history(row, cursor=None):
    empty = dict(messages=[], cursor="", session="")
    try:
        provider = (row.get("status") or {}).get("app") or (row.get("foreground") or {}).get("name")
        if provider in ("claude-code", "claude_code"):
            provider = "claude"
        if provider not in ("pi", "codex", "claude"):
            return empty
        path = _resolve(row, provider)
        if not path or not path.is_absolute() or path.suffix != ".jsonl":
            return empty
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode):
                return empty
            header = stream.readline(65536)
            identity = hashlib.sha256(header).hexdigest() if header.endswith(b"\n") else ""
            session = _hash(f"{provider}:{path}:{info.st_dev}:{info.st_ino}:{identity}")
            working = (row.get("status") or {}).get("state") == "working"
            return _page(stream, provider, session, info.st_size, cursor, working)
    except (OSError, ValueError, TypeError, KeyError, AttributeError, IndexError, StopIteration, RecursionError, OverflowError):
        return empty
