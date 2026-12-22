"""One Android SSH request per process. Project paths come only from local Core."""
import fcntl
import hashlib
import json
import os
import re
import runpy
import signal
import stat
import subprocess
import sys
import tempfile
from collections import defaultdict
from contextlib import contextmanager
from pathlib import Path


class BridgeError(Exception):
    pass


def timeout(*_):
    raise BridgeError("Bridge timed out; refresh before retrying")


@contextmanager
def child(*args, interactive=False):
    with subprocess.Popen(args, stdin=subprocess.PIPE if interactive else subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as process:
        try:
            yield process
        finally:
            if process.poll() is None:
                process.kill()


def run(*args, limit=1_000_000, optional=False):
    with child(*args) as process:
        data = process.stdout.read(limit + 1)
        if len(data) > limit or process.wait():
            if optional:
                return ""
            raise BridgeError(f"{args[0]} {args[1]} failed or returned too much data")
        return data.decode("utf8", "replace")


def snapshot():
    # Core may cancel outstanding requests on EOF. Keep stdin open through the replies.
    replies = {}
    with child("hc", "connect", interactive=True) as process:
        for i, name in enumerate(("herdr-app", "zen-folders-v1", None), 1):
            request = dict(jsonrpc="2.0", id=i, method="doc.get" if name else "terminal.list",
                           params={"name": name} if name else {})
            process.stdin.write(json.dumps(request).encode() + b"\n")
        process.stdin.flush()
        remaining = 8_000_000
        while len(replies) < 3:
            line = process.stdout.readline(remaining + 1)
            remaining -= len(line)
            if not line or remaining < 0:
                raise BridgeError("Incomplete or oversized Core snapshot")
            reply = json.loads(line)
            if reply.get("id") in (1, 2, 3):
                if "result" not in reply:
                    raise BridgeError("Core query failed")
                replies[reply["id"]] = reply["result"]
    return replies[1].get("value") or {}, replies[2].get("value") or {}, replies[3]["terminals"]


def folder_paths(doc):
    paths, seen = {}, set()

    def visit(key, parts):
        if key in seen or len(parts) > 64:
            return
        seen.add(key)
        for entry in doc.get("children", {}).get(key, []):
            kind, _, ident = entry.partition(":")
            if kind == "space":
                paths.setdefault(ident, "/".join(parts))
            elif kind == "folder" and ident in doc.get("folders", {}):
                visit(entry, parts + [doc["folders"][ident]["name"]])

    visit("root", [])
    return paths


def panes(node):
    if node.get("type") == "block":
        yield node
    for item in node.get("children", []):
        yield from panes(item)


def inventory():
    layout, folders, rows = snapshot()
    paths = folder_paths(folders)
    live, spaces, owners = {}, {}, {}
    chats = defaultdict(list)
    for row in rows:
        address = row["address"]
        if (row.get("state") != "live" or row.get("machine") or row.get("on")
                or not re.fullmatch(r"t[0-9a-z]+", address)):
            continue
        if address in live:
            raise BridgeError("Ambiguous terminal")
        live[address] = row
        chat = (row.get("labels") or {}).get("herdr-chat.chat")
        if chat:
            chats[chat].append(address)

    projects = {}
    for space in layout.get("spaces", []):
        if space.get("machine") or space.get("on") or "/" in space["id"]:
            continue
        key = space["id"]
        if key in spaces:
            raise BridgeError("Ambiguous project")
        spaces[key] = space
        terminals = []
        projects[key] = dict(id=key, name=space["name"], folder=paths.get(key, ""), terminals=terminals)
        for tab in space.get("tabs", []):
            for pane in panes(tab["root"]):
                content = pane.get("content") or {}
                address = content.get("terminal")
                if content.get("mod") in ("chat", "herdr-zen-chat"):
                    matches = chats.get((content.get("props") or {}).get("chat"), [])
                    if len(matches) != 1:
                        continue
                    address = matches[0]
                if address not in live or content.get("machine") or content.get("on"):
                    continue
                if address in owners:
                    if owners[address] != key:
                        raise BridgeError("Ambiguous terminal ownership")
                    continue
                owners[address] = key
                row = live[address]
                status = row.get("status") or {}
                name = pane.get("title") or row.get("name") or tab.get("name") or address
                agent = status.get("app") or (row.get("foreground") or {}).get("name") or ""
                terminals.append(dict(address=address, name=name, agent=agent, state=status.get("state") or "live"))
    ordered = [projects[k] for k in dict.fromkeys([*paths, *projects]) if k in projects]
    return ordered, spaces, owners, live


def git(*args):
    try:
        return run("git", "--no-optional-locks", "-c", "core.fsmonitor=false", *args, optional=True)
    except FileNotFoundError:
        return ""


def project_files(root):
    if (root / ".git").exists():
        names = git("ls-files", "-co", "--exclude-standard", "-z")
        return names.split("\0", 500)[:-1]
    names = []
    with os.scandir(root) as entries:
        for entry in entries:
            if not entry.name.startswith(".") and entry.is_file(follow_symlinks=False):
                names.append(entry.name)
                if len(names) == 500:
                    break
    return sorted(names)


def project_root(space):
    folder = Path(space.get("folder") or "")
    if not folder.is_absolute():
        raise BridgeError("No project directory")
    os.chdir(folder)
    folder = Path.cwd()
    root = Path(git("rev-parse", "--show-toplevel").rstrip("\n") or folder)
    if root == Path("/") or (root != folder and root not in folder.parents):
        raise BridgeError("Invalid project root")
    os.chdir(root)
    return Path.cwd()


TODO = "TODO.md"
CHECKBOX = re.compile(r"^([-+*][ \t]+\[)([ xX])\][ \t]+(\S.*)$")


def scan(source):
    # Keep physical, one-based line numbers and all original Markdown bytes.
    lines = re.findall(r"[^\r\n]*(?:\r\n?|\n)|[^\r\n]+$", source)
    at = 0
    if lines and lines[0].rstrip("\r\n") == "---":
        at = next((i for i, line in enumerate(lines[1:], 2) if line.rstrip("\r\n") in ("---", "...")), 0)
    tasks = []
    fence = None
    comment = explicit = detail = False
    inbox = True
    for number, raw in enumerate(lines[at:], at + 1):
        line = raw.rstrip("\r\n")
        marker = re.match(r"^ {0,3}(`{3,}|~{3,})(.*)", line)
        if fence:
            if marker and marker[1].startswith(fence) and not marker[2].strip():
                fence = None
            continue
        if comment or re.match(r"^ {0,3}<!--", line):
            comment = "-->" not in line
            detail = False
        elif marker:
            fence, detail = marker[1], False
        elif re.match(r"^ {0,3}#[ \t]+", line):
            inbox, at, detail = True, number, False
        elif re.match(r"^ {0,3}##[ \t]+\S", line):
            title = re.sub(r"[ \t]+#+$", "", line.strip()[2:].strip())
            inbox = not explicit and title.lower() == "inbox"
            if inbox:
                explicit, at = True, number
            detail = False
        elif match := CHECKBOX.match(line):
            tasks.append(dict(line=number, text=match[3], done=match[2] != " "))
            detail = inbox
            if inbox:
                at = number
        elif detail and re.match(r"^(?: {2,}|\t)\S", line) and not re.match(r"^ {0,3}#{1,6}(?:\s|$)", line):
            at = number
        elif line.strip():
            detail = False
    return lines, tasks, at


def units(text):
    # The desktop Markdown limits count JavaScript UTF-16 code units.
    return len(text.encode("utf-16-le")) // 2


def load():
    try:
        fd = os.open(TODO, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return None, None
    with os.fdopen(fd, "rb") as file:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise BridgeError("Not a regular TODO.md")
        source = file.read(1_000_001).decode("utf8")
        if units(source) > 250_000:
            raise BridgeError("TODO.md too large")
        return source, info


def revision(root, source):
    return hashlib.sha256(os.fsencode(root) + b"\0" + (b"-" if source is None else b"+" + source.encode())).hexdigest()


def update(root, request):
    # Share the desktop remote-todo.py lock and compare again before publication.
    uid = os.getuid()
    locks = Path(tempfile.gettempdir()) / f"herdr-zen-todo-{uid}"
    locks.mkdir(mode=0o700, exist_ok=True)
    info = locks.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != uid or info.st_mode & 0o077:
        raise BridgeError("Unsafe lock directory")
    key = hashlib.sha256(os.fsencode(root / TODO)).hexdigest()
    fd = os.open(locks / key, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "r+b") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        source, before = load()
        if request.get("revision") != revision(root, source):
            raise BridgeError("TODO.md changed; refresh first")
        raw = "# TODO\n\n" if source is None else source
        lines, tasks, at = scan(raw)
        if request["op"] == "toggle":
            line = request.get("line")
            if type(line) is not int or not any(task["line"] == line for task in tasks):
                raise BridgeError("Invalid task line")
            row = lines[line - 1]
            pos = CHECKBOX.match(row.rstrip("\r\n")).start(2)
            lines[line - 1] = row[:pos] + ("x" if row[pos] == " " else " ") + row[pos + 1:]
        else:
            text = request["text"].strip()
            if not text or units(text) > 280 or re.search(r"[\r\n\0]", request["text"]):
                raise BridgeError("Expected a single task of 1–280 characters")
            ending = re.search(r"\r\n?|\n", raw)
            eol = ending[0] if ending else "\n"
            prefix = eol if at and not lines[at - 1].endswith(("\r", "\n")) else ""
            lines.insert(at, prefix + "- [ ] " + text + eol)
        result = "".join(lines)
        if units(result) > 250_000:
            raise BridgeError("TODO.md too large")
        fd, draft = tempfile.mkstemp(prefix=".zen-todo-", dir=".")
        try:
            with os.fdopen(fd, "wb") as file:
                if before:
                    os.fchmod(fd, before.st_mode & 0o777)
                file.write(result.encode())
                file.flush()
                os.fsync(fd)
            current, after = load()
            if current != source or (before and (before.st_dev, before.st_ino, before.st_mtime_ns) !=
                                     (after.st_dev, after.st_ino, after.st_mtime_ns)):
                raise BridgeError("TODO.md changed; refresh first")
            if before:
                os.replace(draft, TODO)
            else:
                os.link(draft, TODO)
        finally:
            Path(draft).unlink(missing_ok=True)
    return {"ok": True}


HELPERS = Path(__file__).resolve().parent


def history(row):
    # Reuse the desktop's exact Linux owner checks. Never search by project path.
    provider = (row.get("status") or {}).get("app") or (row.get("foreground") or {}).get("name")
    if provider not in ("pi", "codex"):
        return []
    try:
        resolve = runpy.run_path(str(HELPERS / (provider + "-session.py")))["resolve"]
        args = [row["address"], int(row["pid"])]
        if provider == "pi":
            args.extend([(row.get("labels") or {})["herdr-chat.session"], False])
        owner = resolve(*args)
        if owner:
            preview = runpy.run_path(str(HELPERS / "history-preview.py"))["preview"]
            return preview(provider, Path(owner["session"]))
    except (OSError, ValueError, TypeError, KeyError, AttributeError, IndexError, StopIteration, RecursionError):
        pass
    return []


def handle(request):
    op = request.get("op")
    if op not in ("list", "read", "send", "toggle", "add"):
        raise BridgeError("Unknown operation")
    projects, spaces, owners, live = inventory()
    if op == "list":
        return dict(projects=projects)
    key, address = request.get("project"), request.get("terminal")
    if key not in spaces or address not in owners or owners[address] != key:
        raise BridgeError("Terminal no longer live in this project")
    if op == "send":
        text = request.get("text")
        if not isinstance(text, str) or not text.strip() or "\0" in text:
            raise BridgeError("Expected message text")
        run("hc", "send", "--", address, text)
        return {"ok": True}
    root = project_root(spaces[key])
    if op != "read":
        return update(root, request)
    source, _ = load()
    row = live[address]
    cwd = (row.get("foreground") or {}).get("cwd") or row.get("cwd") or str(root)
    return dict(messages=history(row), screen=run("hc", "read", "--lines", "150", "--", address)[-64000:],
                branch=git("branch", "--show-current").strip(), cwd=cwd,
                tasks=scan(source or "")[1], revision=revision(root, source),
                files=project_files(root),
                changes=git("status", "--porcelain").splitlines()[:500])


if __name__ == "__main__":
    signal.signal(signal.SIGALRM, timeout)
    signal.alarm(15)
    # Never resolve executables relative to a project after chdir.
    paths = os.environ.get("PATH", os.defpath).split(os.pathsep) + [str(Path.home() / ".local/bin")]
    os.environ["PATH"] = os.pathsep.join(path for path in paths if os.path.isabs(path))
    try:
        data = sys.stdin.buffer.read(65537)
        if len(data) > 65536:
            raise BridgeError("Request too large")
        output = json.dumps(handle(json.loads(data)), ensure_ascii=False).encode()
        if len(output) > 1_000_000:
            raise BridgeError("Response too large")
    except BridgeError as error:
        output = json.dumps(dict(error=str(error))).encode()
    except Exception:
        output = b'{"error":"Invalid request or unavailable host data"}'
    signal.alarm(0)
    sys.stdout.buffer.write(output + b"\n")
