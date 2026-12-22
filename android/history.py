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
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", chat) or row["labels"].get("herdr-chat.role") != "host":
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


def _parts(role, content):
    if role not in ("user", "assistant"):
        return []
    if isinstance(content, str):
        return [(role, content)] if content.strip() else []
    result, texts = [], []
    for part in content if isinstance(content, list) else []:
        if not isinstance(part, dict):
            continue
        kind, text = part.get("type"), part.get("text")
        if kind in ("text", "Text", "input_text", "output_text") and isinstance(text, str) and text.strip():
            texts.append(text)
        elif role == "assistant" and kind in ("toolCall", "tool_use", "server_tool_use"):
            if texts:
                result.append((role, "\n".join(texts)))
                texts.clear()
            result.append(_tool(part))
    if texts:
        result.append((role, "\n".join(texts)))
    return result


def _tool(part):
    name = part.get("name")
    return "tools", name if isinstance(name, str) and re.fullmatch(r"[\w.-]{1,96}", name) else "tool"


def _codex(row, pair, rollback):
    payload = row.get("payload")
    if not isinstance(payload, dict):
        return [], pair, rollback
    kind = payload.get("type")
    response = row.get("type") == "response_item"
    if response and kind in ("function_call", "custom_tool_call", "web_search_call", "local_shell_call"):
        return ([] if rollback else [_tool(payload)]), "", rollback
    if response and kind == "message":
        parts = _parts(payload.get("role"), payload.get("content"))
        if parts and parts[0][0] == "user" and parts[0][1].startswith(("<environment_context>", "# AGENTS.md instructions", "<turn_aborted>")):
            return [], pair, rollback
    elif row.get("type") == "event_msg":
        if kind == "thread_rolled_back":
            return [], "", rollback + int(payload["num_turns"])
        if kind == "item_completed":
            item = payload.get("item") or {}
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
    role, text = parts[0]
    key = _hash(role + text)
    if pair == str(int(not response)) + key:
        return [], "", rollback
    pair = str(int(response)) + key
    if rollback:
        return [], pair, rollback - (role == "user")
    return parts, pair, rollback


def _tree(row, provider, parent):
    key, link = ("id", "parentId") if provider == "pi" else ("uuid", "parentUuid")
    if (not row.get(key) or row.get("isSidechain") or row.get("type") == "session"
            or (parent and _hash(row[key]) != parent)):
        return [], parent
    ancestor = row.get(link)
    if provider == "claude" and not ancestor:
        ancestor = row.get("logicalParentUuid")
    parent = _hash(ancestor) if ancestor else "root"
    message = row.get("message") or {}
    if row.get("isMeta") or row.get("isCompactSummary") or not isinstance(message, dict):
        return [], parent
    return _parts(message.get("role"), message.get("content")), parent


def _page(stream, provider, session, size, cursor):
    end, parent, rollback, index, length = size, "", 0, 0, 0
    # Numeric offsets and hashes only: never accept a file or session path.
    # For Codex, parent carries the mirror key instead of a branch link.
    if cursor is not None and cursor != "":
        match = re.fullmatch(r"([a-f0-9]{32}):(\d{1,19}):([a-f0-9]{0,33}):(\d{1,10}):(\d{1,9}):(\d{1,9})", cursor)
        if not match or match[1] != session or int(match[2]) > size:
            raise ValueError
        end, parent, rollback, index, length = int(match[2]), match[3], *map(int, match.groups()[3:])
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
            parts, next_parent, next_rollback = _codex(row, parent, rollback)
        else:
            parts, next_parent = _tree(row, provider, parent)
            next_rollback = 0
        if index:
            parts = parts[:index]
            if length:
                parts[-1] = parts[-1][0], parts[-1][1][:length]
        index = length = 0
        while parts:
            kind, text = parts[-1]
            text = text.encode("utf8", "replace").decode()
            if len(messages) >= 100 or budget < 512:
                index = len(parts)
                length = len(text)
                break
            cost = len(json.dumps(text)) + 48
            if cost > budget:
                index, length = len(parts), len(text)
                if messages:
                    break
                # Even an astral character costs at most 12 escaped JSON bytes.
                length -= (PAGE - 50) // 12
                text = text[length:]
            if kind == "tools" and messages and messages[-1]["kind"] == "tools":
                messages[-1]["text"] = text + ", " + messages[-1]["text"]
            else:
                messages.append(dict(kind=kind, text=text))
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
            return _page(stream, provider, session, info.st_size, cursor)
    except (OSError, ValueError, TypeError, KeyError, AttributeError, IndexError, StopIteration, RecursionError, OverflowError):
        return empty
