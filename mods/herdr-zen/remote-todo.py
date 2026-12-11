"""Run on the owning Unix Core. Request text comes in on stdin, not argv."""

import fcntl
import hashlib
import json
import os
import stat
import sys
import tempfile
from pathlib import Path


class Conflict(Exception):
    pass


def write(request):
    path = Path(request["path"])
    expected = request["expected"]
    content = request["text"]
    if not path.is_absolute() or path.name != "TODO.md" or not isinstance(content, str):
        raise ValueError()
    if len(content) > 250_000 or (expected is not None and not isinstance(expected, str)):
        raise ValueError()
    encoded = content.encode("utf8")
    expected = None if expected is None else expected.encode("utf8")
    uid = os.getuid()
    locks = Path(tempfile.gettempdir()) / f"herdr-zen-todo-{uid}"
    locks.mkdir(mode=0o700, exist_ok=True)
    info = locks.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != uid or (info.st_mode & 0o077):
        raise OSError()
    key = hashlib.sha256(os.fsencode(path.parent.resolve(strict=True) / path.name)).hexdigest()
    lock = os.open(locks / key, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)

    def compare():
        try:
            fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        except FileNotFoundError:
            if expected is None:
                return None
            raise Conflict()
        with os.fdopen(fd, "rb") as file:
            info = os.fstat(file.fileno())
            if not stat.S_ISREG(info.st_mode):
                raise OSError()
            if expected is None or file.read(len(expected) + 1) != expected:
                raise Conflict()
            return info

    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        before = compare()
        fd, draft = tempfile.mkstemp(prefix=".zen-todo-", dir=path.parent)
        try:
            with os.fdopen(fd, "wb") as file:
                if before:
                    os.fchmod(file.fileno(), before.st_mode & 0o777)
                file.write(encoded)
                file.flush()
                os.fsync(file.fileno())
            after = compare()
            if before is None:
                try:
                    os.link(draft, path)
                except FileExistsError:
                    raise Conflict()
            elif (before.st_dev, before.st_ino, before.st_mtime_ns) != (after.st_dev, after.st_ino, after.st_mtime_ns):
                raise Conflict()
            else:
                os.replace(draft, path)
        finally:
            Path(draft).unlink(missing_ok=True)
    finally:
        os.close(lock)


try:
    write(json.load(sys.stdin))
except Conflict:
    sys.exit(3)
except (OSError, ValueError, UnicodeError, KeyError, TypeError):
    sys.exit(2)
