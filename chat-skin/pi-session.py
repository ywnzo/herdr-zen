"""Linux shortcut for a directly attached, Core-tracked Pi process."""
import json
import os
from pathlib import Path
import sys


def matches(record, pid, start, uid, path):
    return (record.get('owner') == {'pid': pid, 'start': start}
            and record.get('gone_since') is None and bool(uid)
            and record.get('argv') in (['pi', '--session', uid], ['pi', '--session', path]))


def stat(pid):
    return Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()


def resolve(address, root, label, settings):
    state = Path(os.getenv('XDG_STATE_HOME') or Path.home() / '.local/state')
    core = state / 'herdr-core' / (os.getenv('HC_SESSION') or 'default')
    terms = json.loads((core / 'terminals.json').read_bytes())['terminals']
    term = next(t for t in terms.values() if t['address'] == address and t['pid'] == root)
    path = Path(label)
    if (term['labels'].get('herdr-chat.session') != label or not path.is_absolute()
            or path.suffix != '.jsonl' or path.is_symlink() or not path.is_file()):
        return None
    records = [w['record'] for w in term['resume']['words'].values()
               if w.get('record') and w['record'].get('gone_since') is None]
    if len(records) != 1:
        return None
    record = records[0]
    pid = int(record['owner']['pid'])
    info = stat(pid)
    if (Path(f'/proc/{pid}/comm').read_text().strip() != 'pi'
            or (pid != root and int(info[1]) != root) or info[2] != stat(root)[5]):
        return None
    result = dict(session=label, pid=pid, start=info[19])
    with path.open('rb') as stream:
        header = json.loads(stream.readline(65536))
        if header.get('type') != 'session' or not matches(record, pid, int(info[19]), header.get('id'), label):
            return None
        # Only the first lookup needs model settings. Skip large tool records.
        if settings:
            for line in stream:
                if len(line) > 16384 or (b'"model_change"' not in line and b'"thinking_level_change"' not in line):
                    continue
                entry = json.loads(line)
                if entry.get('type') == 'model_change':
                    result['model'] = entry['provider'] + '/' + entry['modelId']
                elif entry.get('type') == 'thinking_level_change':
                    result['thinking'] = entry['thinkingLevel']
    if stat(pid)[19] != info[19] or stat(root)[5] != info[2]:
        return None
    if pid != root:
        children = Path(f'/proc/{root}/task/{root}/children').read_text().split()
        result['keepShell'] = any(int(child) != pid for child in children)
    return result


if __name__ == '__main__':
    try:
        print(json.dumps(resolve(sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4] == 'settings')))
    except (OSError, ValueError, TypeError, KeyError, StopIteration, IndexError, AttributeError):
        print('null')
