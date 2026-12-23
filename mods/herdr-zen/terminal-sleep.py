"""Manual Linux TUI hibernation. Never send input to a shell."""
import json
import os
from pathlib import Path
import re
import select
import signal
import subprocess
import sys
import time
import uuid

STATE = Path(os.getenv('XDG_STATE_HOME') or Path.home() / '.local/state')
CORE = STATE / 'herdr-core' / (os.getenv('HC_SESSION') or 'default')
LABEL = 'herdr-zen.sleep'
CHANGED = 'Session changed. Nothing was stopped.'


def require(ok, message=CHANGED):
    if not ok:
        raise ValueError(message)


def hc(*args):
    return subprocess.check_output(['hc', *args], timeout=4, stderr=subprocess.DEVNULL)


def verified(app, path, uid):
    error = 'Cannot verify the saved conversation file.'
    p = Path(path)
    require(app in ('pi', 'codex') and re.fullmatch(r'[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}', uid), error)
    require(p.is_absolute() and p.suffix == '.jsonl' and not p.is_symlink() and p.is_file()
            and p.stat().st_uid == os.getuid(), error)
    require(not os.path.lexists(path + '.herdr-chat.lock'), 'Conversation locked by Chat.')
    with p.open('rb') as f:
        header = json.loads(f.readline(2**20))
    if app == 'pi':
        require(header.get('type') == 'session' and header.get('id') == uid, error)
        return ['pi', '--session', path]
    require(header.get('type') == 'session_meta' and header.get('payload', {}).get('id') == uid, error)
    return ['codex', 'resume', uid]


def eligible(t):
    labels = t.get('labels') or {}
    require(t['state'] == 'live' and not t.get('parent') and not labels.get(LABEL)
            and not any(labels.get('herdr-chat.' + k) for k in ('chat', 'role', 'tui', 'zen-tui')),
            'Only standalone agent terminals can hibernate.')
    require((t.get('status') or {}).get('state') in ('idle', 'done'), 'Wait until the agent is idle.')
    require(t['status'].get('app') in ('pi', 'codex'), 'Terminal hibernation supports Pi and Codex.')


def stat(pid):
    return Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()


def children(pid):
    return {int(child) for thread in Path(f'/proc/{pid}/task').iterdir()
            for child in (thread / 'children').read_text().split()}


def check_children(address, terms, confirmed):
    allowed = set(confirmed.split(','))
    for child in terms:
        if child.get('parent') != address or child['state'] != 'live':
            continue
        require(f"{child['address']}-{child['created_ms']}" in allowed
                and child.get('die_with_parent') and not child.get('keep')
                and (child.get('labels') or {}).get('herdr-chat.role') == 'subagent'
                and (child.get('status') or {}).get('state') == 'done'
                and not any(t.get('parent') == child['address'] and t['state'] == 'live' for t in terms),
                'Subagents changed or still active. Check them and try again.')


def inspect(address, created, confirmed=''):
    require(re.fullmatch(r't[a-z0-9]+', address))
    t = json.loads(hc('get', address, '--json'))
    eligible(t)
    require(str(t['created_ms']) == created)
    app = t['status']['app']
    root = t['pid']
    terms = json.loads((CORE / 'terminals.json').read_bytes())['terminals'].values()
    check_children(address, terms, confirmed)
    term = next(x for x in terms if x['address'] == address and x['pid'] == root)
    candidates = []
    for word in (term.get('resume') or {}).get('words', {}).values():
        r = word.get('record')
        if not r or r.get('gone_since') is not None:
            continue
        pid = r['owner']['pid']
        try:
            info = stat(pid)
            if (r['owner']['start'] == int(info[19]) and info[2] == stat(root)[5]
                    and (pid == root or int(info[1]) == root)
                    and Path(f'/proc/{pid}/comm').read_text().strip() == app):
                candidates.append(r)
        except (FileNotFoundError, ProcessLookupError):
            continue
    require(len(candidates) == 1, 'No unique live session record. Save or resume a conversation first.')
    r = candidates[0]
    if r['owner']['pid'] != root:
        require(children(root) == {r['owner']['pid']}, 'This shell has other jobs. Finish them first.')
    argv = r['argv']
    require(len(argv) == 3 and Path(argv[0]).name == app)
    uid = argv[2]
    if app == 'pi':
        path = (t.get('labels') or {}).get('herdr-chat.session')
        require(argv[1] == '--session' and path, 'No saved Pi session file.')
        if uid == path:
            with open(path, 'rb') as f:
                uid = json.loads(f.readline(65536))['id']
    else:
        require(argv[1] == 'resume' and re.fullmatch('[a-f0-9-]{36}', uid))
        base = Path(os.getenv('CODEX_HOME') or Path.home() / '.codex')
        paths = list((base / 'sessions').glob(f'*/*/*/rollout-*-{uid}.jsonl'))
        require(len(paths) == 1, 'Cannot locate the exact Codex conversation.')
        path = str(paths[0])
    verified(app, path, uid)
    folder = r.get('reported_cwd') or r.get('owner_cwd') or t['cwd']
    require(os.path.isabs(folder) and os.path.isdir(folder))
    labels = {k: v for k, v in (t.get('labels') or {}).items() if k in ('herdr.space', 'herdr.tab')}
    return [app, path, uid, folder, r['owner'], root], labels


def replace(doc, slot, before, after):
    def leaves(node):
        if node.get('content'):
            yield node
        for child in node.get('children', []):
            yield from leaves(child)
    nodes = [n for s in doc['spaces'] for t in s['tabs'] for n in leaves(t['root'])]
    matches = [n for n in nodes if n['content'].get('terminal') in (before, after)]
    require(len(matches) == 1 and matches[0]['id'] == slot and not matches[0].get('hidden')
            and matches[0]['content']['terminal'] == before)
    matches[0]['content']['terminal'] = after


def document(**update):
    req = dict(jsonrpc='2.0', id=1, method='doc.set' if update else 'doc.get',
               params=dict(name='herdr-app', **update))
    with subprocess.Popen(['hc', 'connect'], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL) as p:
        try:
            p.stdin.write(json.dumps(req).encode() + b'\n')
            p.stdin.flush()
            require(select.select([p.stdout], [], [], 4)[0])
            result = json.loads(p.stdout.readline())['result']
            require(isinstance(result.get('version'), int))
            return result
        finally:
            p.kill()


def swap(slot, before, after):
    doc = document()
    replace(doc['value'], slot, before, after)
    document(value=doc['value'], version=doc['version'])


def adopted(slot, before, after):
    layout = json.loads(subprocess.check_output(['herdr-app', 'ls'], timeout=3))
    rows = [row for s in layout['spaces'] for tab in s['tabs'] for row in tab['terminals']
            if row['terminal'] in (before, after)]
    return len(rows) == 1 and rows[0]['terminal'] == after and rows[0]['pane'] == slot


def label(address, labels):
    if labels:
        hc('label', address, *(f'{k}={v}' for k, v in labels.items()))


def marker(token):
    require(re.fullmatch('[0-9a-f]{32}', token))
    folder = STATE / 'herdr-zen'
    folder.mkdir(mode=0o700, exist_ok=True)
    require(not folder.is_symlink() and folder.stat().st_uid == os.getuid() and not folder.stat().st_mode & 0o077)
    return folder / ('wake-' + token)


def alive(owner):
    try:
        info = stat(owner['pid'])
        return info[0] != 'Z' and int(info[19]) == owner['start']
    except (FileNotFoundError, ProcessLookupError):
        return False


def standby(token, data):
    app, path, uid, _, owner, _ = data
    wake = marker(token)
    address = os.environ['HC_TERMINAL_ID']
    print('\033]7501;state=idle:app=zen-sleep\007\033]0;Hibernating · ' + app + '\007', end='')
    print('Hibernating · ' + app + '    Press Enter to resume in Terminal.', flush=True)
    while True:
        if not select.select([sys.stdin], [], [], .35)[0]:
            if not wake.exists():
                continue
        elif not sys.stdin.readline():
            return
        wake.unlink(missing_ok=True)
        try:
            require(not alive(owner), 'The original agent is still running.')
            argv = verified(app, path, uid)
            label(address, {LABEL: ''})
            print('\033]7501;state=clear\007', end='', flush=True)
            os.execvp(app, argv)
        except (OSError, ValueError, subprocess.SubprocessError) as e:
            label(address, {LABEL: token})
            print('Could not resume:', e, ' Press Enter to retry.', flush=True)


def sleep(slot, address, created, confirmed=''):
    data, labels = inspect(address, created, confirmed)
    token = uuid.uuid4().hex
    owner = data[4]
    root = data[5]
    shell = {'pid': root, 'start': int(stat(root)[19])}
    fd = os.pidfd_open(owner['pid'])
    new = json.loads(hc('run', '--bg', '--no-parent', '--keep', '--cwd', data[3],
                        '--label', LABEL + '=' + token, '--json', '--', sys.executable, '-I',
                        str(Path(__file__).resolve()), 'standby', token, json.dumps(data)))['address']
    swapped = False
    try:
        for _ in range(40):
            t = json.loads(hc('get', new, '--json'))
            if (t.get('status') or {}).get('app') == 'zen-sleep':
                break
            time.sleep(.05)
        else:
            raise ValueError('Could not start the sleeping terminal.')
        label(address, dict.fromkeys(labels, ''))
        swap(slot, address, new)
        swapped = True
        for _ in range(25):
            time.sleep(.1)
            if adopted(slot, address, new):
                break
        else:
            raise ValueError('Herdr did not confirm the new pane. The agent was left running.')
        label(new, labels)
        require(inspect(address, created, confirmed)[0] == data)
        replace(document()['value'], slot, new, address)  # verify only
        signal.pidfd_send_signal(fd, signal.SIGTERM)
    except Exception:
        if swapped:
            label(new, dict.fromkeys(labels, ''))
            swap(slot, new, address)
        label(address, labels)
        hc('kill', new)
        raise
    finally:
        os.close(fd)
    for _ in range(60):
        if not alive(owner):
            time.sleep(.5)
            # Herdr normally launches the agent under an interactive shell.
            # Don't leak an invisible shell, or close it if another job started.
            if root != owner['pid'] and alive(shell):
                t = json.loads(hc('get', address, '--json'))
                if (t['state'] == 'live' and t['pid'] == root and not t.get('status')
                        and not (t.get('labels') or {}).get('herdr.space') and not children(root)
                        and Path(f'/proc/{root}/comm').read_text().strip() in ('bash', 'fish', 'zsh', 'sh')):
                    hc('kill', address)
            return
        time.sleep(.1)
    raise ValueError('Agent still exiting. The sleeping terminal will wait for it.')


if __name__ == '__main__':
    try:
        if sys.argv[1] == 'standby':
            standby(sys.argv[2], json.loads(sys.argv[3]))
        elif sys.argv[1] == 'wake':
            marker(sys.argv[2]).touch(mode=0o600)
        elif sys.argv[1] == 'sleep':
            sleep(*sys.argv[2:])
    except ValueError as e:
        sys.exit(str(e))
