"""Bounded file operations for an already authorized workspace root."""
import difflib
import fcntl
import hashlib
import io
import os
import re
import secrets
import stat
import subprocess
from contextlib import contextmanager
from pathlib import Path


LIMIT = 48 * 1024
DIRECTORY = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
PRIVATE = re.compile(
    r"(^|[._-])(env|secrets?|credentials?|passwords?|tokens?|private[-_]?key|api[-_]?key)([._-]|$)"
    r"|^id_(rsa|dsa|ecdsa|ed25519)|\.(pem|key|p12|pfx|jks|keystore|kdbx|gpg|ppk|p8)(\.|$)"
    r"|^(kubeconfig|auth\.json|service[-_]?account.*\.json|local\.properties|gradle\.properties)$", re.I)


class FileError(ValueError):
    pass


def allowed(name):
    return (bool(name) and not name.startswith('.') and '\\' not in name
            and name.isprintable() and not PRIVATE.search(name))


def parts(path):
    if not isinstance(path, str) or len(path.encode()) > 4096:
        raise FileError("Invalid file path")
    names = path.split('/') if path else []
    if not all(map(allowed, names)):
        raise FileError("Invalid or private file path")
    return names


@contextmanager
def directory(root, names):
    # Pin every component, including the parent used for atomic replacement.
    fd = os.open(root, DIRECTORY)
    try:
        for name in names:
            child = os.open(name, DIRECTORY, dir_fd=fd)
            os.close(fd)
            fd = child
        yield fd
    finally:
        os.close(fd)


def regular(info):
    return stat.S_ISREG(info.st_mode) and info.st_nlink == 1


def browse(fd):
    rows = []
    with os.scandir(fd) as entries:
        for entry in entries:
            if not allowed(entry.name):
                continue
            try:
                info = entry.stat(follow_symlinks=False)
            except FileNotFoundError:
                continue
            folder = stat.S_ISDIR(info.st_mode)
            if folder or regular(info):
                if len(rows) == 500:
                    return dict(entries=sorted(rows, key=order), truncated=True)
                rows.append(dict(name=entry.name, directory=folder))
    return dict(entries=sorted(rows, key=order), truncated=False)


def order(row):
    return not row['directory'], row['name'].casefold()


def decode(raw):
    if len(raw) > LIMIT:
        raise FileError("File exceeds the text limit")
    text = raw.decode('utf8')
    if re.search(r'-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----', text):
        raise FileError("Private key material is not supported")
    if re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]', text):
        raise FileError("Only plain text files are supported")
    return text


def load(fd, name):
    if not regular(os.stat(name, dir_fd=fd, follow_symlinks=False)):
        raise FileError("Not a regular file")
    source = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
    with os.fdopen(source, 'rb') as stream:
        info = os.fstat(source)
        if not regular(info):
            raise FileError("Not a regular file")
        return decode(stream.read(LIMIT + 1)), info


def revision(root, path, text):
    return hashlib.sha256(os.fsencode(root / path) + b'\0' + text.encode()).hexdigest()


def save(root, path, fd, name, request):
    text = request.get('text')
    if not isinstance(text, str):
        raise FileError("Expected file text")
    raw = text.encode()
    decode(raw)
    fcntl.flock(fd, fcntl.LOCK_EX)
    original, before = load(fd, name)
    if request.get('revision') != revision(root, path, original):
        raise FileError("File changed; reopen before saving")
    draft = '.zen-' + secrets.token_hex(16)
    out = os.open(draft, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600, dir_fd=fd)
    try:
        with os.fdopen(out, 'wb') as stream:
            stream.write(raw)
            stream.flush()
            os.fchmod(out, before.st_mode & 0o777)
            os.fsync(out)
        current, after = load(fd, name)
        if (current != original or not os.path.samestat(before, after)
                or before.st_ctime_ns != after.st_ctime_ns):
            raise FileError("File changed; reopen before saving")
        os.replace(draft, name, src_dir_fd=fd, dst_dir_fd=fd)
    finally:
        try:
            os.unlink(draft, dir_fd=fd)
        except FileNotFoundError:
            pass
    return dict(ok=True, revision=revision(root, path, text))


def git(root, *args, unborn=False):
    # Read objects only: never ask Git to run worktree filters or diff drivers.
    command = ['git', '--no-optional-locks', '--literal-pathspecs', '--no-replace-objects',
               '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', *args]
    env = dict(PATH=os.defpath, GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL='/dev/null',
               GIT_ALLOW_PROTOCOL='', GIT_NO_LAZY_FETCH='1', GIT_DIR='.git')
    with subprocess.Popen(command, cwd=root, env=env, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as process:
        try:
            data = process.stdout.read(LIMIT + 1)
            if len(data) > LIMIT:
                raise FileError("Git content exceeds the text limit")
            status = process.wait()
            if status and not (unborn and status == 1):
                raise FileError("Git history unavailable")
            return data
        finally:
            if process.poll() is None:
                process.kill()


def diff(root, path, names):
    marker = (root / '.git').lstat()
    if not stat.S_ISDIR(marker.st_mode) and not regular(marker):
        raise FileError("Git history unavailable")
    try:
        with directory(root, names[:-1]) as fd:
            current, _ = load(fd, names[-1])
    except FileNotFoundError:
        current = None
    old = None
    if git(root, 'rev-parse', '--verify', '--quiet', 'HEAD', unborn=True):
        entry = git(root, 'ls-tree', '-z', 'HEAD', '--', path)
        if entry:
            mode, kind, oid = entry.split(b'\t', 1)[0].split()
            if mode not in (b'100644', b'100755') or kind != b'blob':
                raise FileError("Not a regular Git file")
            old = decode(git(root, 'cat-file', 'blob', oid.decode('ascii')))
    if current is None and old is None:
        raise FileError("File unavailable")
    # Git splits only at LF. Treating every CR as an unterminated line could
    # expand a small input into megabytes of missing-newline markers.
    lines = difflib.unified_diff(io.StringIO(old or '').readlines(), io.StringIO(current or '').readlines(),
                                 'a/' + path if old is not None else '/dev/null',
                                 'b/' + path if current is not None else '/dev/null')
    patch = ''.join(line if line.endswith('\n') else line + '\n\\ No newline at end of file\n'
                    for line in lines)
    if len(patch.encode()) > 4 * LIMIT:
        raise FileError("Diff exceeds the text limit")
    return dict(diff=patch)


def handle(root: Path, request: dict) -> dict:
    try:
        op = request.get('op')
        path = request.get('path', '')
        names = parts(path)
        if op == 'browse':
            with directory(root, names) as fd:
                return browse(fd)
        if not names:
            raise FileError("Expected a file path")
        if op == 'diff':
            return diff(root, path, names)
        with directory(root, names[:-1]) as fd:
            if op == 'open':
                text, _ = load(fd, names[-1])
                return dict(text=text, revision=revision(root, path, text))
            if op == 'save':
                return save(root, path, fd, names[-1], request)
        raise FileError("Unknown file operation")
    except FileError:
        raise
    except (OSError, ValueError, subprocess.SubprocessError):
        raise FileError("File unavailable or not valid UTF-8 text") from None
