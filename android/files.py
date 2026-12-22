"""Bounded file operations for an already authorized workspace root."""
import difflib
import fcntl
import hashlib
import io
import os
import re
import secrets
import selectors
import signal
import time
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


def mutate_file(root, path, fd, name, request):
    if request.get('confirm') is not True:
        raise FileError("Confirmation required")
    fcntl.flock(fd, fcntl.LOCK_EX)
    if request['op'] == 'create':
        os.close(os.open(name, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW,
                         0o600, dir_fd=fd))
        return dict(ok=True)
    text, _ = load(fd, name)
    if request.get('revision') != revision(root, path, text):
        raise FileError("File changed; reopen before continuing")
    if request['op'] == 'rename':
        destination = request.get('name')
        if len(parts(destination)) != 1:
            raise FileError("Expected a file name")
        # Same directory only. Unlike rename(), link never clobbers a destination.
        os.link(name, destination, src_dir_fd=fd, dst_dir_fd=fd, follow_symlinks=False)
    os.unlink(name, dir_fd=fd)
    return dict(ok=True)


def git(root, *args, unborn=False, data=None, network=False):
    command = ['git', '--no-optional-locks', '--literal-pathspecs', '--no-replace-objects',
               '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null',
               '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'credential.helper=',
               '-c', 'core.askPass=/bin/false', '-c', 'submodule.recurse=false', *args]
    env = dict(PATH=os.defpath, GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL='/dev/null',
               GIT_ALLOW_PROTOCOL='ssh:https' if network else '', GIT_NO_LAZY_FETCH='1',
               GIT_DIR='.git', GIT_TERMINAL_PROMPT='0', GIT_ASKPASS='/bin/false',
               GIT_SSH_COMMAND='ssh -F /dev/null -oBatchMode=yes -oStrictHostKeyChecking=yes')
    if network and 'SSH_AUTH_SOCK' in os.environ:
        env['SSH_AUTH_SOCK'] = os.environ['SSH_AUTH_SOCK']
    deadline = time.monotonic() + (10 if network else 4)
    with subprocess.Popen(command, cwd=root, env=env, start_new_session=True,
                          stdin=subprocess.DEVNULL if data is None else subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as process:
        try:
            if data is not None:
                # Only small, fixed-output plumbing commands take stdin.
                output, _ = process.communicate(data, timeout=4)
            else:
                output = bytearray()
                with selectors.DefaultSelector() as selector:
                    selector.register(process.stdout, selectors.EVENT_READ)
                    while selector.select(deadline - time.monotonic()):
                        chunk = os.read(process.stdout.fileno(), 8192)
                        if not chunk:
                            break
                        output.extend(chunk)
                        if len(output) > LIMIT:
                            raise FileError("Git content exceeds the text limit")
                    else:
                        raise FileError("Git timed out")
                process.wait(timeout=deadline - time.monotonic())
            if process.returncode and not (unborn and process.returncode == 1):
                raise FileError("Git operation failed")
            return bytes(output)
        finally:
            if process.returncode is None:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass


def git_file(root, path, names, action, head):
    try:
        with directory(root, names[:-1]) as fd:
            text, info = load(fd, names[-1])
            mode = '100755' if info.st_mode & stat.S_IXUSR else '100644'
    except FileNotFoundError:
        text, mode = None, None
    index = git(root, 'ls-files', '--stage', '-z', '--', path)
    tree = git(root, 'ls-tree', '-z', head, '--', path) if head else b''
    for entry in (index, tree):
        if entry:
            header, name = entry.rstrip(b'\0').split(b'\t', 1)
            if (name != path.encode() or header.split()[0] not in (b'100644', b'100755')
                    or (entry == index and not header.endswith(b' 0'))):
                raise FileError("Expected one regular Git file")
    if not index and not tree and text is None:
        raise FileError("File unavailable")
    if action == 'stage' and text is not None:
        if not index and not git(root, 'ls-files', '--others', '--exclude-standard', '-z', '--', path):
            raise FileError("Ignored file")
        attr = git(root, 'check-attr', '-z', 'filter', '--', path).split(b'\0')
        if attr[2] not in (b'unspecified', b'unset'):
            raise FileError("Git filters are not supported")
    return index, tree, text, mode


def update_index(root, path, action, state):
    index, tree, text, mode = state
    if action == 'unstage' and tree:
        mode, _, oid = tree.split(b'\t', 1)[0].decode().split()
    elif action == 'stage' and text is not None:
        oid = git(root, 'hash-object', '-w', '--no-filters', '--stdin', data=text.encode()).decode().strip()
    else:
        if not index:
            raise FileError("No index entry")
        mode, oid = '0', '0' * len(index.split()[1])
    git(root, 'update-index', '-z', '--index-info', data=f'{mode} {oid}\t{path}\0'.encode())


def staged_files(root):
    raw = git(root, 'diff', '--cached', '--raw', '--no-abbrev', '--no-renames',
              '--no-ext-diff', '--no-textconv', '-z', '--')
    entries = raw.split(b'\0')[:-1]
    if not entries or len(entries) > 100:
        raise FileError("Expected 1 to 50 staged files")
    rows = []
    for header, name in zip(entries[::2], entries[1::2]):
        old, new, _, oid, status = header[1:].split()
        path = name.decode()
        if (not parts(path) or status not in (b'A', b'M', b'D')
                or any(mode not in (b'000000', b'100644', b'100755') for mode in (old, new))):
            raise FileError("Unsupported staged change")
        if status != b'D':
            decode(git(root, 'cat-file', 'blob', oid.decode()))
        rows.append(f'{status.decode()}  {path}')
    return raw, '\n'.join(rows)


def identity_options(root):
    # Keep global Git configuration disabled; import only missing identity fields.
    options = []
    home = Path.home()
    for key in ('user.name', 'user.email'):
        if git(root, 'config', '--get', key, unborn=True).strip():
            continue
        for source in (home / '.gitconfig', home / '.config/git/config'):
            if not source.is_file():
                continue
            value = git(root, 'config', '--file', str(source), '--no-includes', '--get', key,
                        unborn=True).decode().strip()
            if value and value.isprintable():
                options.extend(['-c', key + '=' + value])
                break
        else:
            raise FileError("Configure a Git identity on the host")
    return options


def remote_state(root, action):
    # Only the trusted project's single origin, never a caller-provided URL,
    # refspec, transport helper, credential command or remote shell command.
    keys = git(root, 'config', '--local', '--includes', '--name-only', '--list', '-z').lower().split(b'\0')
    for key in keys:
        if (key.startswith((b'url.', b'http.', b'credential.', b'filter.', b'protocol.',
                            b'include.', b'includeif.', b'submodule.', b'merge.', b'pack.'))
                or key.endswith((b'.mergeoptions', b'.worktree', b'.alternaterefscommand',
                                 b'.worktreeconfig', b'.sshcommand', b'.gitproxy'))
                or (key.startswith(b'remote.') and not key.endswith((b'.url', b'.fetch')))):
            raise FileError("Unsupported Git configuration")
    url = git(root, 'config', '--get-all', 'remote.origin.url').decode().removesuffix('\n')
    if not re.fullmatch(r'(?:(?:https://|ssh://(?:git@)?)[\w.-]+(?::\d+)?/|git@[\w.-]+:)[\w./-]+', url, re.ASCII):
        raise FileError("Unsupported origin")
    if action == 'pull':
        if git(root, 'status', '--porcelain', '-z', '--ignore-submodules=all'):
            raise FileError("Pull requires a clean working tree")
    return url


def git_action(root, path, names, request):
    action = request.get('action')
    if action not in ('stage', 'unstage', 'commit', 'push', 'pull'):
        raise FileError("Unknown Git action")
    if bool(names) != (action in ('stage', 'unstage')):
        raise FileError("Unexpected Git path")
    if not stat.S_ISDIR((root / '.git').lstat().st_mode):
        raise FileError("Expected a trusted standalone repository")
    if any((root / '.git' / marker).exists() for marker in
           ('MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-apply', 'rebase-merge', 'sequencer')):
        raise FileError("Finish the current Git operation first")
    branch = git(root, 'symbolic-ref', 'HEAD').decode().strip()
    if not branch.startswith('refs/heads/') or not branch.isprintable():
        raise FileError("Expected a local branch")
    head = git(root, 'rev-parse', '--verify', '--quiet', 'HEAD', unborn=True).decode().strip()
    summary = branch.removeprefix('refs/heads/') + ' · ' + (head[:12] or 'new branch')
    if names:
        state = git_file(root, path, names, action, head)
        if ('fileRevision' in request and request['fileRevision'] !=
                revision(root, path, state[2] if state[2] is not None else '\0')):
            raise FileError("File changed; reopen before continuing")
        if state[2] is None:
            summary += '\nDeleted from working tree'
    elif action == 'commit':
        state, rows = staged_files(root)
        summary += '\nAll staged changes:\n' + rows
    else:
        if not head:
            raise FileError("Expected a commit")
        state = remote_state(root, action)
        summary += '\norigin · ' + state
    token = revision(root, path, repr((action, branch, head, state)))
    if request.get('preview') is True:
        return dict(summary=summary, revision=token)
    if request.get('confirm') is not True or request.get('revision') != token:
        raise FileError("Confirm the current Git revision")
    if names:
        update_index(root, path, action, state)
    elif action == 'commit':
        message = request.get('message')
        if not isinstance(message, str) or not message.strip() or len(message.encode()) > 4096:
            raise FileError("Expected a short commit message")
        decode(message.encode())
        tree = git(root, 'write-tree').decode().strip()
        if staged_files(root)[0] != state:
            raise FileError("Staged changes changed")
        parent = ['-p', head] if head else []
        oid = git(root, *identity_options(root), 'commit-tree', tree, *parent, '--no-gpg-sign',
                  data=(message.strip() + '\n').encode()).decode().strip()
        git(root, 'update-ref', branch, oid, head or '0' * len(oid))
    elif action == 'push':
        git(root, 'push', '--no-follow-tags', '--no-signed', '--recurse-submodules=no',
            'origin', head + ':' + branch, network=True)
    else:
        git(root, 'fetch', '--no-tags', '--no-recurse-submodules', '--refmap=',
            'origin', branch, network=True)
        if (git(root, 'symbolic-ref', 'HEAD').decode().strip() != branch
                or git(root, 'rev-parse', 'HEAD').decode().strip() != head
                or remote_state(root, action) != state):
            raise FileError("Repository changed during fetch")
        git(root, 'merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore',
            '--no-gpg-sign', 'FETCH_HEAD')
    return dict(ok=True)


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
    return dict(diff=patch, revision=revision(root, path, current if current is not None else '\0'))


def handle(root: Path, request: dict) -> dict:
    try:
        op = request.get('op')
        path = request.get('path', '')
        names = parts(path)
        if op == 'browse':
            with directory(root, names) as fd:
                return browse(fd)
        if op == 'git':
            with directory(root, []) as fd:
                fcntl.flock(fd, fcntl.LOCK_EX)
                return git_action(root, path, names, request)
        if not names:
            raise FileError("Expected a file path")
        if op == 'diff':
            return diff(root, path, names)
        with directory(root, names[:-1]) as fd:
            if op in ('create', 'rename', 'deleteFile'):
                return mutate_file(root, path, fd, names[-1], request)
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
