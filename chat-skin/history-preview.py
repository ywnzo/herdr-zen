"""Read a bounded, text-only tail while the authoritative host connects."""
import json
from pathlib import Path
import sys


def preview(provider, path):
    if path.suffix != '.jsonl' or not path.is_absolute() or path.is_symlink() or not path.is_file():
        return []
    with path.open('rb') as stream:
        start = max(0, stream.seek(0, 2) - 2**20)
        stream.seek(start)
        lines = stream.read(2**20).splitlines()[int(start > 0):]
    result = []
    parent = None
    for line in reversed(lines):
        if not line.strip():
            continue
        row = json.loads(line)
        if provider == 'codex':
            if row.get('type') != 'event_msg':
                continue
            payload = row['payload']
            if payload.get('type') == 'thread_rolled_back':
                break
            role = {'user_message': 'user', 'agent_message': 'assistant'}.get(payload.get('type'))
            text = payload.get('message')
        elif provider in ('pi', 'claude'):
            key, link = ('id', 'parentId') if provider == 'pi' else ('uuid', 'parentUuid')
            if not row.get(key) or (parent and row[key] != parent):
                continue
            parent = row.get(link)
            message = row.get('message') or {}
            role = message.get('role')
            text = message.get('content')
            if isinstance(text, list):
                text = '\n'.join(part['text'] for part in text if part.get('type') == 'text')
            if row.get('isMeta') or row.get('isSidechain'):
                role = None
        else:
            return []
        if role in ('user', 'assistant') and isinstance(text, str) and text.strip():
            result.append({'kind': role, 'text': text[:3000] + ('…' if len(text) > 3000 else '')})
        if len(result) >= 6 or (provider != 'codex' and not parent):
            break
    return result[::-1]


if __name__ == '__main__':
    try:
        print(json.dumps(preview(sys.argv[1], Path(sys.argv[2]))))
    except (OSError, ValueError, TypeError, KeyError, AttributeError, RecursionError):
        print('[]')
