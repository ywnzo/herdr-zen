"""Local SSH host only. Herdr owns the layout; Zen owns the versioned folder tree."""
import hashlib
import json
import os
import re
import subprocess
import uuid


FOLDERS = 'zen-folders-v1'
STALE = 'Selection changed. Reopen Manage and try again.'


class Invalid(ValueError):
    pass


def require(condition, message=STALE):
    if not condition:
        raise Invalid(message)


def document(name, **update):
    # Keep stdin open until Core replies. Never write the app's layout document.
    require(not update or name == FOLDERS)
    request = dict(jsonrpc='2.0', id=1, method='doc.set' if update else 'doc.get',
                   params=dict(name=name, **update))
    with subprocess.Popen(['hc', 'connect'], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL) as process:
        try:
            process.stdin.write(json.dumps(request).encode() + b'\n')
            process.stdin.flush()
            line = process.stdout.readline(8_000_001)
            require(line.endswith(b'\n'), 'Incomplete Core response')
            reply = json.loads(line)
        finally:
            process.kill()
    result = reply.get('result')
    require(reply.get('id') == 1 and isinstance(result, dict) and type(result.get('version')) is int,
            STALE if update else 'Core document unavailable')
    return result


def desktop(*args):
    try:
        result = subprocess.run(['herdr-app', *args], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, timeout=6, check=True)
    except (OSError, subprocess.SubprocessError):
        raise Invalid('Herdr command failed. Check the desktop app on this device and refresh.') from None
    if args[0] == 'ls':
        return json.loads(result.stdout)['spaces']
    return {'ok': True}


def valid_id(value):
    return (isinstance(value, str) and re.fullmatch(r'[A-Za-z0-9%._~-]{1,180}', value)
            and value not in ('__proto__', 'constructor', 'prototype'))


def local(space):
    return (space.get('machine') in (None, '') and space.get('on') in (None, '')
            and valid_id(space['id']))


def projects():
    layout = document('herdr-app')['value']
    result = {}
    for space in (layout if layout is not None else {'spaces': []})['spaces']:
        if local(space):
            require(space['id'] not in result, 'Ambiguous project')
            result[space['id']] = space
    return result


def revision(space):
    return hashlib.sha256(json.dumps(space, sort_keys=True).encode()).hexdigest()


def name(request):
    value = request.get('name')
    require(isinstance(value, str) and value.strip() and value.isprintable()
            and len(value.encode('utf-16-le')) <= 480, 'Enter a name of 1–240 printable characters')
    return value.strip()


def directory(path):
    require(isinstance(path, str) and path.isprintable() and os.path.isabs(path) and os.path.isdir(path),
            'Choose an existing absolute directory on this device')
    return path


def native(request, action, space):
    ident = space['id']
    args = {'id': ident}
    if action == 'closeProject':
        require(request.get('confirmed') is True and request.get('revision') == revision(space))
        command = 'space.close'
        args['confirmed'] = True
    elif action == 'renameProject':
        command = 'space.rename'
        args['name'] = name(request)
    else:
        agent = request.get('agent')
        require(agent in ('pi', 'codex', 'claude', 'shell'), 'Unknown terminal type')
        command = 'tab.new'
        args = dict(space=ident, focus=False, folder=directory(space['folder'] or os.path.expanduser('~')))
        if agent != 'shell':
            args['argv'] = [agent]
    matches = [item for item in desktop('ls') if item['id'] == ident]
    require(len(matches) == 1 and local(matches[0]))
    current = matches[0]
    require(current['folder'] == space['folder'] and (not space.get('name') or current['name'] == space['name']))
    tabs = [tab['id'] for tab in space['tabs']]
    require(all(valid_id(tab) for tab in tabs) and len(set(tabs)) == len(tabs))
    require([tab['id'] for tab in current['tabs']] == tabs)
    return desktop('do', command, json.dumps(args))


def parents(tree):
    # Match the limits in machine-folders.js; never silently truncate a moved subtree.
    folders, children = tree['folders'], tree['children']
    require(tree['version'] == 1 and set(children) == {'root', *('folder:' + k for k in folders)})
    result = {}

    def visit(key, depth):
        require(depth <= 64 and isinstance(children[key], list))
        for entry in children[key]:
            kind, _, ident = entry.partition(':')
            require(valid_id(ident) and entry not in result and len(result) < 3000)
            result[entry] = key
            if kind == 'folder':
                require(ident in folders and isinstance(folders[ident]['name'], str))
                visit(entry, depth + 1)
            else:
                require(kind == 'space')

    visit('root', 0)
    require(all('folder:' + k in result for k in folders))
    return result


def organize(request, action, spaces):
    doc = document(FOLDERS)
    tree = doc['value'] if doc['value'] is not None else dict(version=1, children={'root': []}, folders={})
    version = str(doc['version'])
    parent = parents(tree)
    folders, children = tree['folders'], tree['children']
    if action == 'list':
        return dict(version=version, projects=[
            dict(id=k, name=s.get('name') or os.path.basename(s.get('folder') or '') or k,
                 path=s.get('folder') or '~', revision=revision(s), parent=parent.get('space:' + k, '')[7:])
            for k, s in spaces.items()], folders=[
            dict(id=k, name=f['name'], parent=parent['folder:' + k][7:]) for k, f in folders.items()])
    require(request.get('version') == version)
    if action in ('createFolder', 'moveFolder', 'moveProject'):
        destination = request.get('parent')
        require(destination == '' or destination in folders)
        dest = 'folder:' + destination if destination else 'root'
    if action == 'createFolder':
        ident = uuid.uuid4().hex
        folders[ident] = dict(name=name(request), color=None, folded=False)
        children['folder:' + ident] = []
        children[dest].append('folder:' + ident)
    elif action == 'moveProject':
        key = 'space:' + request['project']
        if key in parent:
            children[parent[key]].remove(key)
        children[dest].append(key)
    else:
        ident = request.get('folder')
        require(ident in folders)
        key = 'folder:' + ident
        siblings = children[parent[key]]
        if action == 'renameFolder':
            folders[ident]['name'] = name(request)
        elif action == 'moveFolder':
            siblings.remove(key)
            children[dest].append(key)
        elif action == 'ungroup':
            require(request.get('confirmed') is True, 'Confirm ungrouping first')
            index = siblings.index(key)
            siblings[index:index + 1] = children.pop(key)
            del folders[ident]
        else:
            raise Invalid('Unknown management action')
    parents(tree)  # Reject cycles, disconnected folders and excessive nesting before CAS.
    document(FOLDERS, version=doc['version'], value=tree)
    return {'ok': True}


def handle(request):
    try:
        action = request['action']
        if action == 'createProject':
            args = dict(machine='', focus=False, name=name(request), folder=directory(request.get('path')))
            return desktop('do', 'space.new', json.dumps(args))
        spaces = projects()
        if action in ('renameProject', 'closeProject', 'launch', 'moveProject'):
            project = request.get('project')
            require(project in spaces)
            if action != 'moveProject':
                return native(request, action, spaces[project])
        return organize(request, action, spaces)
    except Invalid:
        raise
    except (ValueError, KeyError, TypeError, AttributeError, OSError, RecursionError):
        raise Invalid('Invalid request or unavailable Herdr data. Refresh and try again.') from None
