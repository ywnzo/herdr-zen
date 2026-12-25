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
import time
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


def prompt_screen(address, state):
    screen = run("hc", "read", "--lines", "0", "--", address)[-64000:]
    if state == "blocked" or any(marker in screen for marker in (
            "Enter select • Esc cancel", "Enter confirm • Esc cancel", "Enter to submit • Esc to cancel")):
        return screen
    return ""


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
        project = dict(id=key, name=(space.get("name") or "").strip(),
                       folder=paths.get(key, ""), terminals=terminals)
        projects[key] = project
        for tab in space.get("tabs", []):
            for pane in panes(tab["root"]):
                content = pane.get("content") or {}
                address = content.get("terminal")
                is_chat = content.get("mod") in ("chat", "herdr-zen-chat")
                if is_chat:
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
                terminal = dict(address=address, name=name, agent=agent, state=status.get("state") or "live")
                if is_chat:
                    terminal["chat"] = True
                if row.get("status_ms"):
                    terminal["updated"] = row["status_ms"]
                terminals.append(terminal)
        if not project["name"]:
            # The stored space name is often empty: desktop derives a label from the running cwd.
            ordered_tabs = sorted(terminals, key=lambda t: not t.get("chat"))
            names = (Path(live[t["address"]].get("cwd") or "").name for t in ordered_tabs)
            project["name"] = (next((n for n in names if n), "") or
                               Path(space.get("folder") or "").name or
                               next((t["name"] for t in terminals if t["name"] != t["address"]), key))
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
    comment = False
    category = ""
    positions = {"": at}
    for number, raw in enumerate(lines[at:], at + 1):
        line = raw.rstrip("\r\n")
        marker = re.match(r"^ {0,3}(`{3,}|~{3,})(.*)", line)
        if fence:
            if marker and marker[1].startswith(fence) and not marker[2].strip():
                fence = None
            continue
        if comment or re.match(r"^ {0,3}<!--", line):
            comment = "-->" not in line
        elif marker:
            fence = marker[1]
        elif re.match(r"^ {0,3}#[ \t]+", line):
            category = ""
            positions[category] = number
        elif re.match(r"^ {0,3}##[ \t]+\S", line):
            title = re.sub(r"[ \t]+#+$", "", line.strip()[2:].strip())
            category = "" if title.lower() == "inbox" else title
            positions[category] = number
        elif match := CHECKBOX.match(line):
            tasks.append(dict(line=number, text=match[3], done=match[2] != " "))
            if category:
                tasks[-1]["category"] = category
            positions[category] = task_end(lines, number - 1)
    return lines, tasks, positions, bool(comment or fence)


def units(text):
    # The desktop Markdown limits count JavaScript UTF-16 code units.
    return len(text.encode("utf-16-le")) // 2


@contextmanager
def todo_directory(root, request):
    path = request.get("todoPath", TODO)
    if not isinstance(path, str) or re.search(r"[\x00-\x1f\\]", path):
        raise BridgeError("Invalid TODO.md path")
    parts = path.split("/")
    if parts[-1] != TODO or any(part in ("", ".", "..") for part in parts):
        raise BridgeError("Expected a relative path ending in TODO.md")
    # Pin each parent without following links; never change the process cwd.
    flags = os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY
    directory = os.open(root, flags)
    try:
        for part in parts[:-1]:
            try:
                child = os.open(part, flags, dir_fd=directory)
            except OSError as exc:
                raise BridgeError("Choose an existing project folder without symlinks") from exc
            os.close(directory)
            directory = child
        yield directory, path
    finally:
        os.close(directory)


def todo_snapshot(root, request):
    with todo_directory(root, request) as (directory, path):
        source, _ = load(directory)
    _, tasks, positions, _ = scan(source or "")
    return dict(tasks=tasks, revision=revision(root / path, source),
                categories=[name for name in positions if name], todoPath=path)


def load(directory):
    try:
        fd = os.open(TODO, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    except FileNotFoundError:
        return None, None
    except OSError as exc:
        raise BridgeError("Choose a readable TODO.md file, not a symlink") from exc
    with os.fdopen(fd, "rb") as file:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise BridgeError("Not a regular TODO.md")
        source = file.read(1_000_001).decode("utf8")
        if units(source) > 250_000:
            raise BridgeError("TODO.md too large")
        return source, info


def revision(path, source):
    return hashlib.sha256(os.fsencode(path) + b"\0" + (b"-" if source is None else b"+" + source.encode())).hexdigest()


def task_end(lines, start):
    end = start + 1
    # Blank lines belong to a task only when another detail follows.
    for index in range(end, len(lines)):
        line = lines[index]
        if not line.strip():
            continue
        if not re.match(r"^(?: {2,}|\t)\S", line) or re.match(
                r"^ {0,3}(?:#{1,6}(?:\s|$)|`{3,}|~{3,}|<!--)", line):
            break
        end = index + 1
    return end


def mutate(lines, tasks, positions, blocked, raw, request):
    op = request["op"]
    if op in ("add", "edit"):
        text = request.get("text")
        if not isinstance(text, str) or not text.strip() or units(text) > 280 or re.search(r"[\r\n\0]", text):
            raise BridgeError("Expected a single task of 1–280 characters")
        text = text.strip()
    ending = re.search(r"\r\n?|\n", raw)
    eol = ending[0] if ending else "\n"

    def insert(at, block):
        if at and not lines[at - 1].endswith(("\r", "\n")):
            block = eol + block
        if not block.endswith(("\r", "\n")):
            block += eol
        lines.insert(at, block)

    if op == "category":
        name = request.get("text")
        if (not isinstance(name, str) or not name.strip() or units(name) > 48
                or re.search(r"[\r\n\0]", name) or re.search(r"\s#+$", name.strip())
                or name.strip().casefold() in {"inbox", *(key.casefold() for key in positions)}):
            raise BridgeError("Expected a unique category of 1–48 characters")
        if blocked:
            raise BridgeError("Close the Markdown fence or comment first")
        insert(len(lines), (eol if lines else "") + "## " + name.strip())
        return
    if op == "add":
        insert(positions[""], "- [ ] " + text)
        return
    line = request.get("line")
    valid = {task["line"] for task in tasks}
    if type(line) is not int or line not in valid:
        raise BridgeError("Invalid task line")
    i = line - 1
    row = lines[i]
    body = row.rstrip("\r\n")
    match = CHECKBOX.match(body)
    if op == "toggle":
        pos = match.start(2)
        lines[i] = row[:pos] + ("x" if row[pos] == " " else " ") + row[pos + 1:]
    elif op == "edit":
        lines[i] = body[:match.start(3)] + text + row[len(body):]
    elif op == "delete":
        del lines[i:task_end(lines, i)]
    elif op == "drop":
        target = request.get("text")
        if not isinstance(target, str) or ":" not in target:
            raise BridgeError("Invalid drop target")
        side, value = target.split(":", 1)
        if side == "into" and value in positions:
            at = positions[value]
        elif side in ("before", "after") and value in {str(n) for n in valid}:
            at = int(value) - 1
            if side == "after":
                at = task_end(lines, at)
        else:
            raise BridgeError("Invalid drop target")
        end = task_end(lines, i)
        if i <= at <= end:
            return
        block = "".join(lines[i:end])
        del lines[i:end]
        insert(at if at < i else at - (end - i), block)
    elif op == "move":
        other = request.get("text")
        if not isinstance(other, str) or other not in {str(n) for n in valid if n != line}:
            raise BridgeError("Invalid second task")
        a, b = sorted((i, int(other) - 1))
        x, y = task_end(lines, a), task_end(lines, b)
        first, second = lines[a:x], lines[b:y]
        if not second[-1].endswith(("\n", "\r")):
            second[-1] += eol
            first[-1] = first[-1].rstrip("\r\n")
        lines[a:y] = second + lines[x:b] + first
    else:
        raise BridgeError("Unknown task operation")


def update(root, request):
    # Share the desktop remote-todo.py lock and compare again before publication.
    uid = os.getuid()
    locks = Path(tempfile.gettempdir()) / f"herdr-zen-todo-{uid}"
    locks.mkdir(mode=0o700, exist_ok=True)
    info = locks.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != uid or info.st_mode & 0o077:
        raise BridgeError("Unsafe lock directory")
    with todo_directory(root, request) as (directory, path):
        return update_todo(directory, root / path, locks, request)


def update_todo(directory, path, locks, request):
    key = hashlib.sha256(os.fsencode(path.absolute())).hexdigest()
    fd = os.open(locks / key, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "r+b") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        source, before = load(directory)
        if request.get("revision") != revision(path, source):
            raise BridgeError("TODO.md changed; refresh first")
        raw = "# TODO\n\n" if source is None else source
        lines, tasks, positions, blocked = scan(raw)
        mutate(lines, tasks, positions, blocked, raw, request)
        result = "".join(lines)
        if units(result) > 250_000:
            raise BridgeError("TODO.md too large")
        draft = ".zen-todo-" + os.urandom(16).hex()
        fd = os.open(draft, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600, dir_fd=directory)
        try:
            with os.fdopen(fd, "wb") as file:
                if before:
                    os.fchmod(fd, before.st_mode & 0o777)
                file.write(result.encode())
                file.flush()
                os.fsync(fd)
            current, after = load(directory)
            if current != source or (before and (before.st_dev, before.st_ino, before.st_mtime_ns) !=
                                     (after.st_dev, after.st_ino, after.st_mtime_ns)):
                raise BridgeError("TODO.md changed; refresh first")
            if before:
                os.replace(draft, TODO, src_dir_fd=directory, dst_dir_fd=directory)
                draft = None
            else:
                os.link(draft, TODO, src_dir_fd=directory, dst_dir_fd=directory)
        finally:
            if draft:
                os.unlink(draft, dir_fd=directory)
    return {"ok": True}


HELPERS = Path(__file__).resolve().parent


def agy_windows(groups):
    values = []
    for group in groups:
        label = {"Gemini Models": "Gemini", "Claude and GPT models": "Claude/GPT"}.get(group["name"])
        for bucket in group["buckets"]:
            window = {"weekly": "7d", "5h": "5h"}.get(bucket.get("window"))
            left = bucket.get("remaining_fraction")
            if (label and window and not bucket.get("disabled")
                    and type(left) in (float, int) and 0 <= left <= 1):
                values.append(f"Antigravity {label} {window} · {int(100 * left + .5)}% left")
    return values


def agy_usage():
    # Bridge processes are short lived. Cache only the formatted readings, not CLI output.
    try:
        folder = Path.home() / ".cache/herdr-zen"
        folder.mkdir(parents=True, mode=0o700, exist_ok=True)
        cache = folder / "agy-usage.json"
        fd = os.open(cache, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
        with os.fdopen(fd, "r+") as stream:
            st = os.fstat(fd)
            if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid() or st.st_nlink != 1:
                return []
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if st.st_size and st.st_size < 4096 and 0 <= time.time() - st.st_mtime < 120:
                values = json.load(stream)
                return values if isinstance(values, list) and all(isinstance(v, str) for v in values) else []
            values = []
            try:
                raw = subprocess.check_output(["agy", "usage", "--json"], cwd=Path.home(),
                    stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=3)
                doc = json.loads(raw)
                if doc["status"] == "SUCCESS":
                    values = agy_windows(doc["command"]["data"]["groups"])
            except (OSError, subprocess.SubprocessError, KeyError, ValueError, TypeError, AttributeError):
                pass
            stream.seek(0)
            stream.truncate()
            json.dump(values, stream)
            return values
    except (OSError, ValueError):
        return []


def usage():
    path = Path(os.getenv("XDG_CONFIG_HOME") or Path.home() / ".config") / "herdr-app/shared.json"
    values = agy_usage()
    try:
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 1_000_000:
            return values
        snapshot = json.loads(path.read_bytes()).get("usage-bar.snapshot", {})
        for provider in ("codex", "claude", "cursor"):
            record = snapshot.get(provider) or {}
            if record.get("provider") != provider or record.get("error"):
                continue
            if not -60 <= time.time() - record["updated"] <= 360:
                continue
            for window in record["windows"][:6]:
                label, used = window["label"], window["used"]
                if re.fullmatch(r"\d{1,3}[hd]|Current|Auto|Other|Total", label) and 0 <= used <= 100:
                    values.append(f"{provider.title()} {label} · {int(100.5 - used)}% left")
    except (OSError, KeyError, ValueError, TypeError, AttributeError):
        pass
    return values


def conversation(row, cursor=None):
    helper = HELPERS / "history.py"
    if not helper.is_file():
        return dict(messages=[], session="", cursor="")
    return runpy.run_path(str(helper))["history"](row, cursor)


def attach(project, terminal):
    _, spaces, owners, live = inventory()
    if (live.get(terminal, {}).get("labels") or {}).get("herdr-chat.chat"):
        raise BridgeError("Chat host logs are not interactive terminals")
    if project not in spaces or owners.get(terminal) != project or not re.fullmatch(r"t[0-9a-z]+", terminal):
        raise BridgeError("Terminal no longer live in this project")
    signal.alarm(0)
    os.execvp("hc", ["hc", "attach", "--history", "500", "--", terminal])


def handle(request):
    op = request.get("op")
    if op == "manage":
        try:
            return runpy.run_path(str(HELPERS / "manage.py"))["handle"](request)
        except ValueError as exc:
            raise BridgeError(str(exc)) from exc
    file_ops = ("browse", "open", "save", "diff", "create", "rename", "deleteFile", "git")
    if op not in ("list", "read", "send", "stop", "toggle", "add", "edit", "delete", "move", "category", "drop", "agent", "history", *file_ops):
        raise BridgeError("Unknown operation")
    projects, spaces, owners, live = inventory()
    if op == "list":
        return dict(projects=projects)
    key, address = request.get("project"), request.get("terminal")
    if key not in spaces or address not in owners or owners[address] != key:
        raise BridgeError("Terminal no longer live in this project")
    if op == "agent":
        try:
            return runpy.run_path(str(HELPERS / "agent.py"))["handle"](live[address], request)
        except ValueError as exc:
            raise BridgeError(str(exc)) from exc
    if op == "history":
        row = live[address]
        state = (row.get("status") or {}).get("state") or "live"
        result = dict(**conversation(row, request.get("cursor")), state=state)
        if state in ("blocked", "working") and not (row.get("labels") or {}).get("herdr-chat.chat"):
            result["screen"] = prompt_screen(address, state)
        return result
    if op in ("send", "stop"):
        text = request.get("text")
        if op == "send" and (not isinstance(text, str) or not text.strip() or "\0" in text):
            raise BridgeError("Expected message text")
        row = live[address]
        if (row.get("labels") or {}).get("herdr-chat.chat"):
            try:
                return runpy.run_path(str(HELPERS / "agent.py"))["handle"](row, dict(
                    action="stop" if op == "stop" else "message", text=text, session=request.get("session")))
            except ValueError as exc:
                raise BridgeError("Chat unavailable or awaiting approval; refresh before retrying") from exc
        state = (row.get("status") or {}).get("state")
        if state == "blocked" or (op == "send" and state == "working" and prompt_screen(address, state)):
            raise BridgeError("Review the pending terminal prompt before sending")
        if not request.get("session") or conversation(row).get("session") != request["session"]:
            raise BridgeError("Agent session changed; refresh first")
        if op == "stop":
            if (row.get("status") or {}).get("state") != "working":
                raise BridgeError("Agent is no longer working")
            result = json.loads(run("hc", "interrupt", "--timeout", "3", "--json", "--", address))
            if result.get("outcome") not in ("stopped", "exited"):
                raise BridgeError("Stop not confirmed; check the terminal")
        else:
            run("hc", "send", "--", address, text)
        return {"ok": True}
    root = project_root(spaces[key])
    if op in file_ops:
        try:
            return runpy.run_path(str(HELPERS / "files.py"))["handle"](root, request)
        except ValueError as exc:
            raise BridgeError(str(exc)) from exc
    if op != "read":
        return update(root, request)
    row = live[address]
    cwd = (row.get("foreground") or {}).get("cwd") or row.get("cwd") or str(root)
    state = (row.get("status") or {}).get("state")
    screen = (prompt_screen(address, state) if state in ("blocked", "working") else
              run("hc", "read", "--lines", "150", "--", address)[-64000:])
    return dict(**conversation(row), usage=usage(), screen=screen,
                branch=git("branch", "--show-current").strip(), cwd=cwd,
                **todo_snapshot(root, request),
                files=project_files(root),
                changes=git("status", "--porcelain").splitlines()[:500])


if __name__ == "__main__":
    signal.signal(signal.SIGALRM, timeout)
    signal.alarm(15)
    # Never resolve executables relative to a project after chdir.
    paths = os.environ.get("PATH", os.defpath).split(os.pathsep) + [str(Path.home() / ".local/bin")]
    os.environ["PATH"] = os.pathsep.join(path for path in paths if os.path.isabs(path))
    try:
        if len(sys.argv) == 4 and sys.argv[1] == "attach":
            attach(sys.argv[2], sys.argv[3])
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
