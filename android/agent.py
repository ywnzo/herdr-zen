"""One-shot local Herdr Chat v1 client. No terminal text is interpreted as a request."""
import base64
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import socket
import stat
import struct
import time


TEMP = Path('/tmp') / f'zen-attachments-{os.getuid()}'
LIMIT = 5 * 1024 * 1024


def _require(ok):
    if not ok:
        raise ValueError


def _digest(*parts):
    return hashlib.sha256(json.dumps(parts, sort_keys=True).encode()).hexdigest()


def _proc(pid):
    return Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()


def _argv(pid):
    return Path(f'/proc/{pid}/cmdline').read_bytes().decode().split('\0')


def _metadata(path, start, private=False):
    fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(fd)
        _require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and info.st_mtime >= start
                 and not info.st_mode & (0o077 if private else 0o022) and info.st_size <= 65536)
        return json.loads(stream.read(65536))


def _session(path, provider):
    # Match the opaque session shown by history.py, including replacement at the same path.
    fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(fd)
        _require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid())
        header = stream.readline(65536)
    identity = hashlib.sha256(header).hexdigest() if header.endswith(b'\n') else ''
    value = f'{provider}:{path}:{info.st_dev}:{info.st_ino}:{identity}'
    return hashlib.sha256(value.encode()).hexdigest()[:32]


def _identity(row):
    pid, address = int(row['pid']), row['address']
    _require(pid > 1 and row.get('state', 'live') == 'live' and not row.get('machine') and not row.get('on')
             and re.fullmatch(r't[0-9a-z]+', address))
    info = _proc(pid)
    labels = row.get('labels') or {}
    chat = labels.get('herdr-chat.chat')
    key = [address, pid, info[19]]
    if not chat and not labels.get('herdr-chat.role'):
        return _digest(*key, info[5]), None
    _require(labels.get('herdr-chat.role') in ('host', 'zen-host') and re.fullmatch(r'[a-zA-Z0-9_-]{1,80}', chat)
             and int(info[5]) == pid)
    argv = _argv(pid)
    state = Path.home() / '.config/herdr-app/data/herdr-chat'
    main = Path.home() / '.local/share/herdr-chat/current/host/main.js'
    zen = Path.home() / '.config/herdr-app/mods/herdr-zen-chat/herdr-chat-host/main.js'
    _require(Path(argv[0]).name == 'node' and argv[1] in (str(main), str(zen)) and argv[2] == 'serve')
    boot = int(re.search(r'^btime (\d+)', Path('/proc/stat').read_text(), re.M)[1])
    start = boot + int(info[19]) / os.sysconf('SC_CLK_TCK')
    meta = _metadata(state / 'chats' / (chat + '.json'), start, True)
    for flag, value in [('--chat', chat), ('--state-dir', str(state)), ('--provider', meta['provider'])]:
        _require(argv.count(flag) == 1 and argv[argv.index(flag) + 1] == value)
    _require(meta['v'] == 1 and type(meta['port']) is int and 0 < meta['port'] <= 65535
             and re.fullmatch('[a-f0-9]{64}', meta['token']) and meta['startedAt'] >= start * 1000)
    path = Path(meta['sessionFile'])
    _require(path.is_absolute())
    lock = _metadata(Path(str(path) + '.herdr-chat.lock'), start)
    for record in (meta, lock):
        _require(record['pid'] == pid and record['terminal'] == address and record['chat'] == chat)
    _require(_proc(pid)[19] == info[19])
    meta['session'] = _session(path, meta['provider'])
    return _digest(*key, chat, meta['startedAt'], meta['token'], meta['port'], meta['session'], lock), meta


def _peer(sock, pid):
    # Check the accepted socket, not just a listener: a stale port must never get hello.
    local = f'0100007F:{sock.getpeername()[1]:04X}'
    remote = f'0100007F:{sock.getsockname()[1]:04X}'
    with open('/proc/net/tcp') as table:
        for line in table:
            fields = line.split()
            if fields[1:4] == [local, remote, '01'] and fields[9] != '0':
                for fd in Path(f'/proc/{pid}/fd').iterdir():
                    try:
                        if os.readlink(fd) == f'socket:[{fields[9]}]':
                            return True
                    except FileNotFoundError:
                        pass
    return False


def _write(stream, record):
    stream.write(json.dumps(record).encode() + b'\n')
    stream.flush()


def _read(stream):
    line = stream.readline(12 * 1024 * 1024)
    _require(line.endswith(b'\n'))
    return json.loads(line)


def _permission(state, owner, issued, secret):
    d = state['dialog']
    gate = (d and state['provider'] == 'pi' and d['method'] == 'select'
            and d.get('options') == ['Yes', 'No']
            and d['title'].startswith(('⚠️ Dangerous command:', '⚠ Dangerous command:'))
            and d['title'].rstrip().endswith('Allow?'))
    if not d or (d['method'] != 'permission' and not gate):
        return None
    now = time.time()
    _require(type(issued) is int and 0 <= now - issued <= 90 and d.get('timeoutAt', (now + 1) * 1000) > now * 1000)
    _require(isinstance(d['id'], str) and d['id'] and d['title'] and len(json.dumps(d)) <= 100000)
    tool = d.get('tool')
    if tool and (not tool.get('args') or tool['args'].endswith('\n…')):
        return None  # The host truncates long arguments; review those on desktop.
    options = ([dict(id='Yes', label='Yes', kind='allow'), dict(id='No', label='No', kind='deny')]
               if gate else d['choices'])
    ids = [c['id'] for c in options]
    _require(len(set(ids)) == len(ids) and all(isinstance(i, str) and i.strip() for i in ids))
    _require(all(isinstance(c['label'], str) and c['label'].strip() for c in options))
    choices = [{k: c[k] for k in ('id', 'kind', 'label', 'description') if k in c}
               for c in options if c['kind'] in ('allow', 'deny')]
    if not choices:
        return None
    body = '\n\n'.join(filter(None, [d['title'], d.get('message'), tool and tool['name'], tool and tool['args']]))
    command = ''
    if gate:
        command = d['title'].split('Dangerous command:', 1)[1].rstrip().removesuffix('Allow?')
        command = command.removeprefix('\n\n  ').removesuffix('\n\n')
    return dict(body=body, command=command, choices=choices, fingerprint=_digest(owner, d),
                review=f'{issued}:{_digest(secret, owner, issued, d)}')


def _prompt(state, owner, issued, secret):
    d = state['dialog']
    if not d or d['method'] not in ('questions', 'confirm', 'select', 'input', 'editor'):
        return None
    if d.get('tool') or d.get('choices') or 'Dangerous command:' in d.get('title', ''):
        return None  # Permissions have a separate, restricted answer path.
    now = time.time()
    _require(0 <= now - issued <= 90 and d.get('timeoutAt', (now + 1) * 1000) > now * 1000)
    _require(isinstance(d['id'], str) and d['id'] and len(json.dumps(d)) <= 48000)
    method = d['method']
    body = '\n\n'.join(filter(None, (d.get('title'), d.get('message'))))
    if method == 'questions':
        questions = d['questions']
    else:
        opts = ['Yes', 'No'] if method == 'confirm' else d.get('options', [])
        questions = [dict(id='value', question='', options=[dict(label=o) for o in opts],
                          allowOther=method in ('input', 'editor'), placeholder=d.get('placeholder', ''),
                          prefill=d.get('prefill', ''))]
    _require(1 <= len(questions) <= 32)
    ids = set()
    for q in questions:
        key = q['id']
        _require(isinstance(key, str) and key and key not in ids and key != '__proto__')
        ids.add(key)
        labels = [o['label'] for o in q['options']]
        _require((labels or q.get('allowOther') is True) and len(labels) == len(set(labels)) <= 100)
        _require(all(isinstance(label, str) and label.strip() for label in labels))
    return dict(body=body or 'Question', questions=questions, fingerprint=_digest(owner, d),
                review=f'{issued}:{_digest(secret, owner, issued, d)}')


def _prompt_answer(state, owner, secret, request):
    review = request['review']
    prompt = _prompt(state, owner, int(review.split(':')[0]), secret)
    answers = request['answers']
    _require(prompt and prompt['review'] == review and isinstance(answers, dict))
    _require(set(answers) == {q['id'] for q in prompt['questions']})
    for q in prompt['questions']:
        answer = answers[q['id']]
        values = answer if q.get('multiSelect') is True else [answer]
        _require(isinstance(values, list) and values and len(set(values)) == len(values))
        _require(all(isinstance(v, str) and v.strip() and '\\0' not in v for v in values))
        labels = {o['label'] for o in q['options']}
        _require(len(set(values) - labels) <= int(q.get('allowOther') is True))
    d = state['dialog']
    if d['method'] == 'questions':
        return dict(answers=answers)
    if d['method'] == 'confirm':
        return dict(confirmed=answers['value'] == 'Yes')
    return dict(value=answers['value'])


def _image_ext(data):
    if data.startswith(b'\x89PNG\r\n\x1a\n'):
        return 'png'
    if data.startswith(b'\xff\xd8\xff'):
        return 'jpg'
    if data.startswith((b'GIF87a', b'GIF89a')):
        return 'gif'
    if data.startswith(b'RIFF') and data[8:12] == b'WEBP':
        return 'webp'
    return None


def _upload(owner, request):
    TEMP.mkdir(mode=0o700, exist_ok=True)
    info = TEMP.lstat()
    _require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid() and info.st_mode & 0o777 == 0o700)
    chunk = request['action'] == 'chunk'
    new = chunk and 'upload' not in request
    if new:
        # Sweep abandoned transfers and old references only in our private directory.
        for item in TEMP.iterdir():
            if re.fullmatch(r'(?:[a-f0-9]{64}\.part|[a-f0-9]{32}\.[a-z0-9]{1,10})', item.name):
                try:
                    if time.time() - item.lstat().st_mtime > 86400:
                        item.unlink()
                except FileNotFoundError:
                    pass
    upload = secrets.token_hex(16) if new else request['upload']
    _require(re.fullmatch('[0-9a-f]{32}', upload))
    path = TEMP / (_digest(owner, upload) + '.part')
    flags = os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK
    fd = os.open(path, flags | (os.O_CREAT | os.O_EXCL if new else 0), 0o600)
    with os.fdopen(fd, 'r+b') as stream:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        info = os.fstat(fd)
        _require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_ino == path.lstat().st_ino
                 and 0 <= time.time() - info.st_mtime < 300 and info.st_size <= LIMIT)
        if chunk:
            data = base64.b64decode(request['data'], altchars=b'-_', validate=True)
            _require(0 < len(data) <= 45000 and request['offset'] == info.st_size and info.st_size + len(data) <= LIMIT)
            stream.seek(0, 2)
            stream.write(data)
            return dict(upload=upload)
        ext = request['ext']
        _require(re.fullmatch('[a-z0-9]{1,10}', ext) and ext != 'part' and info.st_size
                 and hashlib.sha256(stream.read()).hexdigest() == request['sha256'])
        if request['action'] == 'send':
            stream.seek(0)
            _require(_image_ext(stream.read(12)) == ext)
        dest = TEMP / (upload + '.' + ext)
        path.rename(dest)
        return dest


def _host(row, request, owner, meta, sock, stream):
    _write(stream, dict(t='hello', v=1, token=meta['token'], client='zen-android'))
    welcome = _read(stream)
    _require(welcome['t'] == 'welcome' and welcome['v'] == 1 and welcome['chat'] == meta['chat']
             and welcome['host']['pid'] == meta['pid'])
    snap = _read(stream)
    state = snap['state']
    _require(snap['t'] == 'snapshot' and snap['seq'] == 1 and state['provider'] == meta['provider']
             and state['sessionFile'] == meta['sessionFile'] and state['phase'] in ('working', 'idle')
             and not state.get('historyPending') and _identity(row)[0] == owner)
    action = request['action']
    images = state['capabilities'].get('images') is True
    can_send = state['phase'] == 'idle' and state['dialog'] is None
    if action == 'status':
        result = dict(host=True, owner=owner, images=images, canSend=can_send, provider=state['provider'],
                      permission=_permission(state, owner, int(time.time()), meta['token']))
        if not result['permission']:
            result['prompt'] = _prompt(state, owner, int(time.time()), meta['token'])
        _require(meta['token'] not in json.dumps(result))
        return result
    if action == 'reference':
        return dict(path=str(_upload(owner, request)))
    if action == 'stop':
        _require(state['phase'] == 'working' and state['dialog'] is None)
        op = dict(op='abort')
    elif action == 'message':
        text = request['text']
        _require(state['dialog'] is None and isinstance(text, str) and text.strip()
                 and len(text) <= 8000 and '\0' not in text)
        op = dict(op='send', images=[], text=text, mode='auto')
    elif action == 'answer' and 'answers' in request:
        fields = _prompt_answer(state, owner, meta['token'], request)
        op = dict(op='dialog_answer', dialog=state['dialog']['id'], **fields)
    elif action == 'answer':
        review = request['review']
        permission = _permission(state, owner, int(review.split(':')[0]), meta['token'])
        _require(permission and review == permission['review'] and request['choice'] in [c['id'] for c in permission['choices']])
        op = dict(op='dialog_answer', dialog=state['dialog']['id'])
        op['value' if state['dialog']['method'] == 'select' else 'choice'] = request['choice']
    else:
        text = request['text']
        _require(can_send and isinstance(text, str)
                 and len(text) <= 8000 and '\0' not in text and (action == 'sendFile' or images))
        path = _upload(owner, request)
        if action == 'sendFile':
            # Keep slash-prefixed drafts out of the host's built-in command parser.
            text = f'[File available at: {path}]' + ('\n\n' + text if text else '')
        op = dict(op='send', images=[str(path)] if action == 'send' else [], text=text, mode='auto')
    _require(_identity(row)[0] == owner)
    # Refuse to act if a patch or replacement snapshot already followed our review.
    # The host also checks the exact dialog ID and choice when handling the request.
    timeout = sock.gettimeout()
    sock.setblocking(False)
    try:
        _require(not stream.peek(1))
    finally:
        sock.settimeout(timeout)
    rid = secrets.token_hex(16)
    _write(stream, dict(t='req', id=rid, **op))
    for _ in range(64):
        res = _read(stream)
        if res['t'] == 'res':
            _require(res['id'] == rid and res['ok'] is True)
            return dict(ok=True)
    raise ValueError


def _terminal_gate(row, request, owner):
    pid = int(_proc(row['pid'])[5])
    folder = Path.home() / '.local/share/herdr-zen/gates'
    path = folder / str(pid)
    if pid <= 1 or not path.is_socket():
        return None
    info = folder.lstat()
    _require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid() and not info.st_mode & 0o077)
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(2)
        sock.connect(str(path))
        peer, uid, _ = struct.unpack('3i', sock.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
        _require(peer == pid and uid == os.getuid())
        with sock.makefile('rwb') as stream:
            d = _read(stream)
            _require(d['terminal'] == row['address'] and d['session'] == row['labels']['herdr-chat.session'])
            _require(request.get('session') == _session(Path(d['session']), 'pi') and _identity(row)[0] == owner)
            command = d['command']
            _require(isinstance(command, str) and command and len(json.dumps(d)) < 300000)
            review = _digest(owner, d)
            if request['action'] == 'status':
                return dict(command=command, body='Dangerous command:\n' + command, review=review,
                            fingerprint=review, choices=[dict(id='No', kind='deny', label='Deny'),
                                                         dict(id='Yes', kind='allow', label='Approve')])
            _require(request['review'] == review and request['choice'] in ('Yes', 'No'))
            _write(stream, dict(id=d['id'], choice=request['choice']))
            _require(_read(stream)['ok'] is True)
            return dict(ok=True)


def handle(row, request):
    try:
        owner, meta = _identity(row)
        action = request['action']
        if meta and request.get('session'):
            _require(meta['session'] == request['session'])
        if action in ('message', 'stop'):
            _require(meta and request.get('session') == meta['session'] and meta['session'])
        elif action != 'status':
            _require(request['owner'] == owner)
            if action == 'chunk':
                return _upload(owner, request)
            _require(request.get('confirmed') is True and action in ('reference', 'answer', 'send', 'sendFile'))
        if not meta:
            if action == 'status':
                result = dict(host=False, owner=owner)
                if (row.get('status') or {}).get('app') == 'pi' and request.get('session'):
                    result['permission'] = _terminal_gate(row, request, owner)
                return result
            if action == 'answer':
                _require((row.get('status') or {}).get('app') == 'pi')
                result = _terminal_gate(row, request, owner)
                _require(result)
                return result
            _require(action == 'reference')
            return dict(path=str(_upload(owner, request)))
        with socket.create_connection(('127.0.0.1', meta['port']), timeout=6) as sock:
            for _ in range(10):
                if _peer(sock, meta['pid']):
                    break
                time.sleep(.015)
            else:
                raise ValueError
            _require(_identity(row)[0] == owner)
            with sock.makefile('rwb') as stream:
                return _host(row, request, owner, meta, sock, stream)
    except Exception:
        # Never forward host errors, credentials, paths or socket exceptions.
        raise ValueError('Agent request unavailable or changed. Check the chat before retrying.') from None
