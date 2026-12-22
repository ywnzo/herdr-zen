"""Resolve one local Linux Codex TUI without guessing by cwd or mtime."""
import json
import os
from pathlib import Path
import re
import sys


def identity(words, pid, start, argv=None):
    records = [w['record'] for w in words if w.get('record') and
               w['record'].get('owner') == {'pid': pid, 'start': start}]
    # Launch argv can name a different thread after an in-TUI switch.
    if len(records) != 1 or records[0].get('gone_since') is not None:
        return None
    args = records[0].get('argv')
    if (isinstance(args, list) and len(args) >= 3 and Path(args[0]).name == 'codex' and args[1] == 'resume'
            and re.fullmatch(r'[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}', args[2])):
        return args[2]


def rollout(root, uid):
    paths = list(root.glob(f'*/*/*/rollout-*-{uid}.jsonl'))
    if len(paths) != 1 or not paths[0].is_file() or paths[0].is_symlink():
        return None
    path = paths[0]
    with path.open('rb') as stream:
        header = json.loads(stream.readline(2**20))
        if header.get('type') != 'session_meta' or header['payload'].get('id') != uid:
            return None
        # Large resumed sessions can be hundreds of MB. Settings are optional.
        stream.seek(max(0, path.stat().st_size - 2**20))
        result = {'session': str(path)}
        for line in reversed(stream.read(2**20).splitlines()):
            if b'"turn_context"' not in line:
                continue
            try:
                entry = json.loads(line)
            except ValueError:
                continue
            if entry.get('type') == 'turn_context':
                ctx = entry['payload']
                if isinstance(ctx.get('model'), str):
                    result['model'] = 'openai/' + ctx['model']
                if isinstance(ctx.get('effort'), str):
                    result['thinking'] = ctx['effort']
                break
        return result


def stat(pid):
    # Linux proc stat fields after the parenthesized process name start at 3.
    return Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()


def resolve(address, root_pid):
    session = os.getenv('HC_SESSION') or 'default'
    state = Path(os.getenv('XDG_STATE_HOME') or Path.home() / '.local/state')
    terms = json.loads((state / 'herdr-core' / session / 'terminals.json').read_bytes())['terminals']
    term = next(t for t in terms.values() if t['address'] == address and t['pid'] == root_pid)
    pid = int(stat(root_pid)[5])  # controlling terminal's foreground process group
    if pid <= 1:
        return None
    proc = Path(f'/proc/{pid}')
    info = stat(pid)
    if (pid != root_pid and int(info[1]) != root_pid) or (proc / 'comm').read_text().strip() != 'codex':
        return None
    words = (term.get('resume') or {}).get('words', {}).values()
    uid = identity(words, pid, int(info[19]))
    if not uid:
        return None
    home = Path(os.getenv('CODEX_HOME') or Path.home() / '.codex')
    found = rollout(home / 'sessions', uid)
    if found and stat(pid)[19] == info[19] and int(stat(root_pid)[5]) == pid:
        # A shell can also own suspended jobs. Don't tear them down with the TUI.
        children = Path(f'/proc/{root_pid}/task/{root_pid}/children').read_text().split()
        return dict(found, pid=pid, start=info[19],
                    keepShell=pid != root_pid and any(int(c) != pid for c in children))


if __name__ == '__main__':
    try:
        print(json.dumps(resolve(sys.argv[1], int(sys.argv[2]))))
    except (OSError, ValueError, KeyError, TypeError, StopIteration, IndexError):
        print('null')
