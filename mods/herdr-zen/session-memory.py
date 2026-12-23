"""Runs on the owning Unix host. Only return typed session references, never
Core's environment, tokens, arbitrary command lines, or terminal contents.
"""
import fcntl
import json
import os
import re
import sys
import uuid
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
    if app == 'zen-sleep':
        # A standby terminal has not exec'd its agent yet. Keep only the
        # typed resume reference, never its Python command or process data.
        args = term.get('argv') or []
        if (len(args) != 6 or args[1] != '-I' or not args[2].endswith('/terminal-sleep.py')
                or args[3] != 'standby' or args[4] != (term.get('labels') or {}).get('herdr-zen.sleep')):
            return None
        try:
            provider, path, uid, folder, _, _ = json.loads(args[5])
            if (provider not in ('pi', 'codex') or not UUID.fullmatch(uid)
                    or not isinstance(folder, str) or not folder.startswith('/')
                    or not isinstance(path, str) or not path.startswith('/') or not path.endswith('.jsonl')):
                return None
            return dict(app=provider, value=path if provider == 'pi' else uid, folder=folder)
        except (ValueError, TypeError):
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
    if row['app'] == 'pi' or row.get('chat'):
        match = UUID.search(os.path.basename(value))
        if match:
            value = match[0]
    return row['app'], value


def launch(row):
    app, value = row['app'], row['value']
    if not os.path.isdir(row['folder']):
        return None
    if row.get('chat'):
        if not os.path.isfile(value) or os.path.exists(value + '.herdr-chat.lock'):
            return None
        return dict(title=row['title'], folder=row['folder'], chat=row['chat'], provider=app, session=value)
    if app == 'pi' and os.path.isabs(value):
        if not value.endswith('.jsonl') or not os.path.isfile(value) or os.path.exists(value + '.herdr-chat.lock'):
            return None
    elif not UUID.fullmatch(value):
        return None
    return dict(title=row['title'], folder=row['folder'], argv=[app, FLAGS[app], value])


CHAT_MODS = ('chat', 'herdr-zen-chat')


def chat_reference(home, chat):
    if not home or not isinstance(chat, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', chat):
        return None
    try:
        path = Path(home) / 'data/herdr-chat/chats' / (chat + '.json')
        info = json.loads(path.read_text())
        provider, value, folder = info['provider'], info['sessionFile'], info['cwd']
        if (info['chat'] == chat and provider in FLAGS and os.path.isabs(folder)
                and os.path.isabs(value) and value.endswith('.jsonl')):
            return dict(chat=chat, app=provider, value=value, folder=folder)
    except (OSError, KeyError, ValueError, TypeError):
        pass
    return None


def compact(direction, children):
    kept = [child for child in children if child is not None]
    if len(kept) < 2:
        return kept[0] if kept else None
    return dict(direction=direction, children=kept)


def remap(node, indices):
    if isinstance(node, int):
        return indices.get(node)
    return compact(node['direction'], [remap(c, indices) for c in node['children']])


def layout(project, document, rows, home, unsafe):
    """Project the Core layout onto supported leaves. Never archive arbitrary props."""
    roots = {tab['id']: tab['root'] for tab in document.get('tabs', [])}
    mods = {(p['tab'], p['pane']): p['mod'] for p in project.get('mods', [])}
    terminals = {r['address']: i for i, r in enumerate(rows)}
    used = set()
    tabs = []

    def walk(node, tab):
        if 'children' in node:
            return compact('right' if node['type'] == 'row' else 'down',
                           [walk(c, tab) for c in node['children']])
        content = node.get('content', {})
        index = terminals.get(content.get('terminal'))
        if index is not None and index not in used:
            used.add(index)
            return index
        key = (tab['id'], node.get('id'))
        mod = mods.get(key)
        if not mod or mod != content.get('mod'):
            return None
        mods.pop(key)
        if mod == 'herdr-zen-todo':
            rows.append(dict(extra='todo', title=tab['name']))
        elif mod in CHAT_MODS:
            props = content.get('props') or {}
            if not props.get('chat') or props.get('subagent') or props.get('zenParked'):
                return None
            ref = chat_reference(home, props.get('chat'))
            if not ref or not os.path.isfile(ref['value']) or not os.path.isdir(ref['folder']):
                unsafe.add(project['id'])
                return None
            rows.append(dict(ref, title=tab['name']))
        else:
            return None
        return len(rows) - 1

    for tab in project.get('tabs', []):
        root = walk(roots[tab['id']], tab) if tab['id'] in roots else None
        if root is not None:
            tabs.append(dict(name=tab['name'], active=tab['active'], root=root))
    if any(mod in CHAT_MODS for mod in mods.values()):
        unsafe.add(project['id'])
    for index in terminals.values():
        if index not in used:
            tabs.append(dict(name=rows[index]['title'], active=False, root=index))
    return tabs


def snapshot_key(record):
    return [(r.get('app'), r.get('value'), r.get('address'), r.get('extra')) for r in record['rows']]


def update(request, history, live, now, documents=None):
    documents = documents or {}
    home = request.get('appHome')
    current = {project['id'] for project in request['projects']}
    active = {address: reference(term) for address, term in live.items()}
    busy = {identity(ref) for ref in active.values() if ref}
    chat_hosts = set()
    for term in live.values():
        labels = term.get('labels') or {}
        chat = labels.get('herdr-chat.chat')
        if chat:
            chat_hosts.add(chat)
            ref = chat_reference(home, chat)
            if ref:
                busy.add(identity(ref))
    result = []
    unsafe = set()
    counts = {}
    if request['action'] in ('save', 'checkpoint'):
        for project in request['projects']:
            key = project['id']
            previous = history.get(key, {})
            old = {r['address']: dict(r) for r in previous.get('rows', []) if 'address' in r and not r.get('extra')}
            rows = []
            addresses = {pane['address'] for pane in project['rows']}
            for address, term in live.items():
                if ((term.get('labels') or {}).get('herdr.space') == key and address not in addresses
                        and (active[address] or address in old)):
                    unsafe.add(key)
            for pane in project['rows']:
                address = pane['address']
                term = live.get(address)
                prior = old.get(address)
                if not term or term['created_ms'] != pane['created'] or (term.get('labels') or {}).get('herdr.space') != key:
                    unsafe.add(key)
                    continue
                if prior and prior['created'] != pane['created']:
                    prior = None
                ref = active[address]
                if pane.get('session') and pane['session'] != (term.get('labels') or {}).get('herdr-chat.session'):
                    unsafe.add(key)
                    continue
                app = (term.get('status') or {}).get('app') or (term.get('foreground') or {}).get('name')
                if not ref and (pane.get('agent') or app in (*FLAGS, 'claude-code', 'claude_code')):
                    unsafe.add(key)
                    continue
                if ref:
                    if not launch(dict(ref, title=pane['title'])):
                        unsafe.add(key)
                    rows.append(dict(ref, address=address, created=pane['created'], title=pane['title'], pid=term['pid']))
                elif prior:
                    # Native recovery gets first chance. A changed root PID on
                    # the same kept terminal distinguishes loss from normal exit.
                    if not pane['shell'] or term.get('status'):
                        if term['pid'] == prior.get('pid'):
                            continue
                        prior.pop('pending', None)
                    elif prior.get('pid') == term['pid'] or not prior.get('pid'):
                        continue
                    elif prior.get('pid') and term.get('keep') and not request.get('defer'):
                        pending = prior.get('pending', {})
                        if pending.get('pid') != term['pid']:
                            prior['pending'] = dict(pid=term['pid'], since=now)
                        elif now - pending['since'] >= 15:
                            item = launch(prior)
                            if identity(prior) in busy:
                                continue
                            if item and now >= pending.get('retry', 0):
                                result.append(dict(item, space=key, address=address, pid=term['pid']))
                                busy.add(identity(prior))
                                prior['pending'] = dict(pending, retry=now + 60)
                    rows.append(prior)
            captured = {row['address'] for row in rows}
            for pane in project['rows']:
                if pane['shell'] and pane['address'] in live and pane['address'] not in captured:
                    folder = live[pane['address']].get('cwd')
                    if folder and os.path.isabs(folder):
                        rows.append(dict(extra='shell', address=pane['address'], folder=folder, title=pane['title']))
            tabs = layout(project, documents.get(key, {}), rows, home, unsafe)
            counts[key] = sum('extra' not in row for row in rows)
            if key in unsafe:
                continue
            if not counts[key]:
                if not previous:
                    continue
                rows, tabs = [], []
            record = dict(name=project['name'], rows=rows, tabs=tabs)
            if record != {k: previous.get(k) for k in record}:
                versions = previous.get('previous', [])
                if previous.get('rows') and snapshot_key(previous) != snapshot_key(record):
                    version = {k: previous[k] for k in ('name', 'updated', 'rows', 'tabs') if k in previous}
                    version['version'] = 'snapshot-' + uuid.uuid4().hex
                    versions = [version, *versions][:5]
                history[key] = dict(record, updated=now, previous=versions)
        result = [item for item in result if item['space'] not in unsafe]
        if request['action'] == 'checkpoint':
            return dict(recovered=result, unsafe=sorted(unsafe), counts=counts)
        return result

    seen = set()
    candidates = {} if request['action'] == 'history' else dict(history)
    # Reserve identities across snapshots during the gap between open and
    # Core reporting the newly started agents, under the same archive lock.
    for saved in history.values():
        for version in [saved, *saved.get('previous', [])]:
            if now - version.get('opened', 0) < 30:
                busy.update(tuple(ref) for ref in version.get('starting', []))
            if version is not saved and request['action'] in ('history', 'open'):
                if 'version' not in version:
                    version['version'] = 'snapshot-' + uuid.uuid4().hex
                candidates[version['version']] = version
    for key, project in sorted(candidates.items(), key=lambda pair: -pair[1]['updated']):
        if key in current or any(row.get('address') in live for row in project['rows'] if not row.get('extra')):
            continue
        if request['action'] in ('list', 'history'):
            available = frozenset(identity(r) for r in project['rows'] if not r.get('extra')
                                  and r.get('chat') not in chat_hosts and identity(r) not in busy and launch(r))
            if available and available not in seen:
                result.append(dict(id=key, name=project['name'], updated=project['updated'], count=len(available)))
                seen.add(available)
        elif request['action'] == 'open' and key == request['id']:
            if now - project.get('opened', 0) < 30:
                return None
            rows = []
            indices = {}
            count = 0
            for index, row in enumerate(project['rows']):
                if row.get('extra'):
                    if row['extra'] == 'shell' and not os.path.isdir(row['folder']):
                        continue
                    item = row
                else:
                    item = launch(row)
                    if not item or identity(row) in busy or row.get('chat') in chat_hosts:
                        continue
                    busy.add(identity(row))
                    count += 1
                indices[index] = len(rows)
                rows.append(item)
            if not count:
                return None
            tabs = []
            for tab in project.get('tabs', []):
                root = remap(tab['root'], indices)
                if root is not None:
                    tabs.append(dict(tab, root=root))
            project['starting'] = [identity(project['rows'][i]) for i in indices if not project['rows'][i].get('extra')]
            project['opened'] = now
            return dict(name=project['name'], rows=rows, tabs=tabs, count=count)
    return result if request['action'] in ('list', 'history') else None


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
        request = json.loads(sys.argv[1])
        docs = source.with_name('docs.json')
        document = json.loads(docs.read_text()).get('herdr-app', {}).get('value', {}) if docs.exists() else {}
        spaces = {s['id']: s for s in document.get('spaces', [])}
        result = update(request, history, live, int(time.time()), spaces)
        data = json.dumps(history, separators=(',', ':'))
        if data != original:
            with tempfile.NamedTemporaryFile(dir=root, mode='w', delete=False) as draft:
                draft.write(data)
                draft.flush()
                os.fsync(draft.fileno())
            os.replace(draft.name, archive)
            directory = os.open(root, os.O_RDONLY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
        print(json.dumps(result))


if __name__ == '__main__':
    main()
