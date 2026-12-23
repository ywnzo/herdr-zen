import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';

test('terminal hibernation checks file identity, lock, owner, idle state and exact pane', () => {
  execFileSync('python3', ['-I', '-c', `
import runpy, tempfile, json
from pathlib import Path
s=runpy.run_path('mods/herdr-zen/terminal-sleep.py')
def refused(fn,*args):
    try: fn(*args)
    except ValueError: return
    raise AssertionError('unsafe operation accepted')
with tempfile.TemporaryDirectory() as d:
    p=Path(d)/'session.jsonl'
    uid='ae9e881a-d390-4253-822f-a2eca2d403c5'
    p.write_text(json.dumps(dict(type='session',id=uid)))
    assert s['verified']('pi',str(p),uid)==['pi','--session',str(p)]
    lock=Path(str(p)+'.herdr-chat.lock')
    lock.touch()
    refused(s['verified'],'pi',str(p),uid)
    lock.unlink()
    p.write_text(json.dumps(dict(type='session',id='changed')))
    refused(s['verified'],'pi',str(p),uid)
    refused(s['verified'],'bash',str(p),uid)
    p.write_text(json.dumps(dict(type='session_meta',payload=dict(id=uid))))
    assert s['verified']('codex',str(p),uid)==['codex','resume',uid]
t=dict(state='live',status=dict(app='pi',state='idle'),labels={})
s['eligible'](t)
for patch in [dict(parent='t1'),dict(status=dict(app='pi',state='working')),dict(labels={'herdr-chat.chat':'old'}),dict(state='dead')]:
    refused(s['eligible'],dict(t,**patch))
memory=runpy.run_path('mods/herdr-zen/session-memory.py')
sleeper=dict(status=dict(app='zen-sleep'),labels={'herdr-zen.sleep':'abc'},
    argv=['python3','-I','/zen/terminal-sleep.py','standby','abc',json.dumps(['codex','/x.jsonl',uid,'/project',{},1])])
assert memory['reference'](sleeper)==dict(app='codex',value=uid,folder='/project')
sleeper['argv'][-1]=json.dumps(['sh','/x.jsonl',uid,'/project',{},1])
assert memory['reference'](sleeper) is None
node=dict(id='p1',content=dict(terminal='t2'))
doc=dict(spaces=[dict(tabs=[dict(root=dict(children=[node]))])])
refused(s['replace'],doc,'p2','t2','t3')
refused(s['replace'],doc,'p1','t4','t3')
s['replace'](doc,'p1','t2','t3')
assert node['content']=={'terminal':'t3'}
`]);
});
