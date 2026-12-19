"""Runs on the owning Unix host. Only return typed session references, never
Core's environment, tokens, arbitrary command lines, or terminal contents.
"""
import fcntl
import json
import os
import re
import sys
import tempfile
import time
from pathlib import Path

UUID = re.compile(r'[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}', re.I)
FLAGS = {'pi': '--session', 'codex': 'resume', 'claude': '--resume'}


def reference(term):
    fg = term.get('foreground') or {}
    app = (term.get('status') or {}).get('app') or fg.get('name')
    if not app and not term.get('reported') and term.get('argv') and term.get('pid'):
        # A recovered shell can retain the original argv. Never infer a live
        # agent from that stale command unless the process itself matches.
        try:
            app = Path(f"/proc/{int(term['pid'])}/comm").read_text().strip()
        except (ValueError, OSError):
            return None
    if app in ('claude-code', 'claude_code'):
        app = 'claude'
    if app not in FLAGS:
        return None
    cwd = fg.get('cwd') or term.get('cwd')
    # Mirror Core 0.1.23's OSC 7577 choice: outermost reporter, latest offset.
    words = [w for w in (term.get('resume') or {}).get('words', {}).values() if w.get('record')]
    roots = [w for w in words if not any(other['record']['owner'] in w['record']['ancestors'] for other in words)]
    rec = max(roots, key=lambda w: w['offset'])['record'] if roots else {}
    argv = rec.get('argv') or fg.get('argv') or term.get('argv') or []
    value = None
    if len(argv) >= 3 and os.path.basename(argv[0]) == app and argv[1] == FLAGS[app]:
        value = argv[2]
        if rec:
            cwd = rec.get('reported_cwd') or rec.get('owner_cwd') or cwd
    if app == 'pi':
        path = (term.get('labels') or {}).get('herdr-chat.session')
        if path and os.path.isabs(path) and path.endswith('.jsonl') and (not value or value in path):
            value = path
    if app == 'claude':
        base = Path(os.getenv('CLAUDE_CONFIG_DIR') or Path.home() / '.claude')
        pid = fg.get('pid') or term['pid']
        try:
            meta = json.loads((base / 'sessions' / f'{int(pid)}.json').read_text())
            value = meta.get('sessionId') or value
            cwd = meta.get('cwd') or cwd
        except (OSError, ValueError, TypeError):
            pass
    if not isinstance(value, str) or not isinstance(cwd, str) or not os.path.isabs(cwd):
        return None
    if not UUID.fullmatch(value) and not (app == 'pi' and os.path.isabs(value) and value.endswith('.jsonl')):
        return None
    return {'app': app, 'value': value, 'folder': cwd}


def identity(row):
    value = row['value']
    if row['app'] == 'pi':
        match = UUID.search(os.path.basename(value))
        if match:
            value = match[0]
    return row['app'], value


def launch(row):
    app, value = row['app'], row['value']
    if not os.path.isdir(row['folder']):
        return None
    if app == 'pi' and os.path.isabs(value):
        if not value.endswith('.jsonl') or not os.path.isfile(value) or os.path.exists(value + '.herdr-chat.lock'):
            return None
    elif not UUID.fullmatch(value):
        return None
    return dict(title=row['title'], folder=row['folder'], argv=[app, FLAGS[app], value])


def update(request, history, live, now):
    current = {project['id'] for project in request['projects']}
    active = {address: reference(term) for address, term in live.items()}
    busy = {identity(ref) for ref in active.values() if ref}
    result = []
    if request['action'] == 'save':
        for project in request['projects']:
            key = project['id']
            previous = history.get(key, {})
            old = {r['address']: r for r in previous.get('rows', [])}
            rows = []
            for pane in project['rows']:
                address = pane['address']
                term = live.get(address)
                prior = old.get(address)
                if not term or term['created_ms'] != pane['created'] or (term.get('labels') or {}).get('herdr.space') != key:
                    continue
                if prior and prior['created'] != pane['created']:
                    prior = None
                ref = active[address]
                if ref:
                    rows.append(dict(ref, address=address, created=pane['created'], title=pane['title'], pid=term['pid']))
                elif prior:
                    reported = (term.get('status') or {}).get('app')
                    if reported in ('claude-code', 'claude_code'):
                        reported = 'claude'
                    if reported in FLAGS and reported != prior['app']:
                        continue
                    # Native recovery gets first chance. A changed root PID on
                    # the same kept terminal distinguishes loss from normal exit.
                    if not pane['shell'] or term.get('status'):
                        prior.pop('pending', None)
                    elif prior.get('pid') == term['pid']:
                        prior['pid'] = None
                    elif prior.get('pid') and term.get('keep') and not request.get('defer'):
                        pending = prior.get('pending', {})
                        if pending.get('pid') != term['pid']:
                            prior['pending'] = dict(pid=term['pid'], since=now)
                        elif now - pending['since'] >= 15:
                            item = launch(prior)
                            if item and identity(prior) not in busy:
                                result.append(dict(item, space=key, address=address, pid=term['pid']))
                                busy.add(identity(prior))
                            prior.pop('pending')
                            prior['pid'] = None
                    rows.append(prior)
            if rows:
                record = dict(name=project['name'], rows=rows)
                if record != {k: previous.get(k) for k in record}:
                    history[key] = dict(record, updated=now)
        return result

    seen = set()
    for key, project in sorted(history.items(), key=lambda pair: -pair[1]['updated']):
        if key in current or any(row['address'] in live for row in project['rows']):
            continue
        if request['action'] == 'list':
            available = frozenset(identity(r) for r in project['rows'] if identity(r) not in busy and launch(r))
            if available and available not in seen:
                result.append(dict(id=key, name=project['name'], updated=project['updated'], count=len(available)))
                seen.add(available)
        elif request['action'] == 'open' and key == request['id']:
            if now - project.get('opened', 0) < 30:
                return None
            rows = []
            for row in project['rows']:
                item = launch(row)
                if item and identity(row) not in busy:
                    rows.append(item)
                    busy.add(identity(row))
            if not rows:
                return None
            project['opened'] = now
            return dict(name=project['name'], rows=rows)
    return result if request['action'] == 'list' else None


def main():
    session = os.environ.get('HC_SESSION') or 'default'
    if not re.fullmatch(r'[a-zA-Z0-9_-]+', session):
        raise ValueError('session')
    state = Path(os.getenv('XDG_STATE_HOME') or Path.home() / '.local/state')
    source = state / 'herdr-core' / session / 'terminals.json'
    root = state / 'herdr-zen'
    root.mkdir(exist_ok=True, mode=0o700)
    for path in (source.parent, source, root):
        info = path.lstat()
        if path.is_symlink() or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise PermissionError('non-private state')
    archive = root / f'{session}.json'
    with (root / f'{session}.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        terminals = json.loads(source.read_text())['terminals']
        live = {t['address']: t for t in terminals.values() if t['state'] == 'live'}
        original = archive.read_text() if archive.exists() else '{}'
        history = json.loads(original)
        result = update(json.loads(sys.argv[1]), history, live, int(time.time()))
        data = json.dumps(history, separators=(',', ':'))
        if data != original:
            with tempfile.NamedTemporaryFile(dir=root, mode='w', delete=False) as draft:
                draft.write(data)
                draft.flush()
                os.fsync(draft.fileno())
            os.replace(draft.name, archive)
        print(json.dumps(result))


if __name__ == '__main__':
    main()
