import { execFileSync } from "node:child_process";
import test from "node:test";

// Real loopback framing and /proc socket ownership; no installed registry or agent.
const fixture = String.raw`
import base64, hashlib, json, os, runpy, socketserver, tempfile, threading, time
from pathlib import Path
from unittest.mock import patch

home = tempfile.TemporaryDirectory()
os.environ['HOME'] = home.name
handle = runpy.run_path('agent.py')['handle']
g = handle.__globals__
g['TEMP'] = Path(home.name) / 'uploads'
pid = os.getpid()
row = dict(pid=pid, address='t1', state='live', labels={'herdr-chat.role':'host','herdr-chat.chat':'abc'})
state = Path.home()/'.config/herdr-app/data/herdr-chat'
(state/'chats').mkdir(parents=True)
path = Path.home()/'session.jsonl'
path.write_text('{}\n')
lock = Path(str(path)+'.herdr-chat.lock')
owner = dict(pid=pid,terminal='t1',chat='abc')
lock.write_text(json.dumps(owner))
reg = state/'chats/abc.json'
argv = ['/usr/bin/node',str(Path.home()/'.local/share/herdr-chat/current/host/main.js'),'serve','--chat','abc','--state-dir',str(state),'--provider','pi']
g['_argv'] = lambda p: argv
proc = g['_proc']
def foreground(p):
    info = proc(p)
    info[5] = str(pid)
    return info
g['_proc'] = foreground
secret = 'ab'*32
sent = []
updates = []
dialog = dict(method='permission',id='q1',title='Execute?',tool=dict(name='bash',args='echo hello'),choices=[dict(kind='allow',id='yes',label='Allow once'),dict(kind='allow_always',id='always',label='Always'),dict(kind='deny',id='no',label='Deny')])
snapshot = dict(provider='pi',sessionFile=str(path),phase='working',dialog=dialog,capabilities=dict(images=True))
welcome = dict(t='welcome',v=1,chat='abc',host=dict(pid=pid,startedAt=123))
class Fake(socketserver.StreamRequestHandler):
    def handle(self):
        hello = self.rfile.readline()
        if not hello: return
        assert json.loads(hello)['token'] == secret
        def reply(data): self.wfile.write(json.dumps(data).encode()+b'\n')
        reply(welcome)
        records = [dict(t='snapshot',seq=1,state=snapshot), *updates]
        self.wfile.write(b''.join(json.dumps(r).encode()+b'\n' for r in records))
        try: line = self.rfile.readline()
        except ConnectionResetError: return
        if line:
            request = json.loads(line)
            sent.append(request)
            if request.get('images'): assert Path(request['images'][0]).read_bytes()==image
            reply(dict(t='res',id=request['id'],ok=True,data={'token':secret}))
server = socketserver.TCPServer(('127.0.0.1',0),Fake)
threading.Thread(target=server.serve_forever,daemon=True).start()
meta = dict(**owner,v=1,provider='pi',token=secret,sessionFile=str(path),port=server.server_address[1],startedAt=int(time.time()*1000))
reg.write_text(json.dumps(meta)); reg.chmod(0o600)
def call(action='status', **args):
    result = handle(row,dict(action=action,**args))
    assert secret not in json.dumps(result)
    return result
def rejected(*args,**kwargs):
    before = len(sent)
    try: call(*args,**kwargs)
    except ValueError as e: assert secret not in str(e)
    else: raise AssertionError('not rejected')
    assert len(sent)==before
image = b'\x89PNG\r\n\x1a\nexample'
def chunk(data=image,**args):
    return call('chunk',data=base64.b64encode(data).decode(),**args)['upload']
`;
function check(name, code) {
  test(name, () => execFileSync('python3', ['-c', fixture + code], { cwd: new URL('.', import.meta.url) }));
}
check('verified Pi terminal gate returns complete text and rejects a replaced request', `
import socket
row.update(labels={'herdr-chat.session':str(path)}, status=dict(state='blocked', app='pi'))
session = g['_session'](path, 'pi')
folder = Path.home()/'.local/share/herdr-zen/gates'
folder.mkdir(parents=True, mode=0o700)
pending = dict(id='first',terminal='t1',session=str(path),command='echo hello\\n'+'x'*5000)
class Gate(socketserver.StreamRequestHandler):
    def handle(self):
        self.wfile.write(json.dumps(pending).encode()+b'\\n')
        line=self.rfile.readline()
        if line:
            sent.append(json.loads(line))
            self.wfile.write(b'{"ok":true}\\n')
gate=socketserver.UnixStreamServer(str(folder/str(pid)),Gate)
threading.Thread(target=gate.serve_forever,daemon=True).start()
s=call(session=session)
assert s['permission']['command']==pending['command']
a=dict(session=session,owner=s['owner'],review=s['permission']['review'],choice='Yes',confirmed=True)
rejected('answer',**dict(a, session='wrong'))
pending['id']='changed'
rejected('answer',**a)
assert not sent
pending['id']='first'
call('answer',**a)
assert sent==[dict(id='first',choice='Yes')]
`)
check('abort requires the matching active session without a dialog', `
a=dict(session=g['_session'](path,'pi'))
rejected('stop',**a)
snapshot.update(dialog=None)
rejected('stop',session='wrong')
rejected('stop')
call('stop',**a)
assert len(sent)==1 and sent[0]['op']=='abort'
snapshot.update(phase='idle')
rejected('stop',**a)
`);
check('accepts the generated Zen host only at its installed path', `
argv[1]=str(Path.home()/'.config/herdr-app/mods/herdr-zen-chat/herdr-chat-host/main.js')
assert call()['host']
row['labels']['herdr-chat.role']='zen-host'
assert call()['host']
argv[1]='/tmp/herdr-chat-host/main.js'
rejected('status')
`);
check('text sends once to the verified host, never through an active dialog', `
a=dict(text='test', session=g['_session'](path,'pi'))
rejected('message',**a)
snapshot.update(phase='idle',dialog=None,capabilities={})
rejected('message',text='test')
rejected('message',text='test',session='wrong')
call('message',**a)
assert len(sent)==1 and sent[0]['op']=='send' and sent[0]['images']==[] and sent[0]['text']=='test'
`);
check('Pi dangerous command select is reviewed and answered by exact dialog value', `
snapshot['dialog']=dict(method='select',id='gate',title='⚠️ Dangerous command:\\n\\n  echo test\\n\\nAllow?',options=['Yes','No'])
s=call()
assert s['permission']['body']==snapshot['dialog']['title']
a=dict(owner=s['owner'],review=s['permission']['review'],choice='No',confirmed=True)
rejected('answer',**dict(a, choice='always'))
snapshot['dialog']['title']+=' changed'
rejected('answer',**a)
snapshot['dialog']['title']=s['permission']['body']
call('answer',**a)
assert sent[0]['dialog']=='gate' and sent[0]['value']=='No' and 'choice' not in sent[0]
snapshot['dialog']['options'].append('Always')
assert not call().get('permission')
`)
check('live clarification dialogs answer the exact host request with the right types', `
def answer(d, values, expected):
    snapshot['dialog']=dict(title='Choose', id='clarify', **d)
    s=call()
    args=dict(owner=s['owner'], review=s['prompt']['review'], confirmed=True)
    rejected('answer', **args, answers={})
    rejected('answer', **args, answers={'x': 'unknown'})
    snapshot['dialog']['id']='replaced'
    rejected('answer', **args, answers=values)
    snapshot['dialog']['id']='clarify'
    call('answer', **args, answers=values)
    assert all(sent[-1][k]==v for k,v in expected.items())
answer(dict(method='confirm'), {'value':'No'}, {'confirmed':False})
answer(dict(method='select',options=['East','West']), {'value':'East'}, {'value':'East'})
for method in ('input','editor'):
    answer(dict(method=method),{'value':'More detail'}, {'value':'More detail'})
q=[dict(id='x',question='Where?',options=[dict(label='East'),dict(label='West')],multiSelect=True),
   dict(id='y',question='Why?',options=[],allowOther=True)]
values={'x':['East','West'],'y':'Both'}
answer(dict(method='questions',questions=q),values,dict(answers=values))
s=call()
for bad in ({'x':['Else'],'y':'Both'},{'x':'East','y':'Both'},{'x':['East'],'y':''}):
    rejected('answer',owner=s['owner'],review=s['prompt']['review'],confirmed=True,answers=bad)
`)
check('fresh, explicitly reviewed, exact permission and nonpersistent choice only', `
s = call()
assert [c['id'] for c in s['permission']['choices']]==['yes','no']
a = dict(owner=s['owner'],review=s['permission']['review'],choice='yes')
rejected('answer',**a)
a['confirmed'] = True
rejected('answer',**{**a,'choice':'always'})
dialog['tool']['args']='other'
rejected('answer',**a)
dialog['tool']['args']='echo hello'
with patch('time.time',return_value=time.time()+180): rejected('answer',**a)
call('answer',**a)
assert len(sent)==1 and sent[0]['op']=='dialog_answer' and sent[0]['dialog']=='q1' and sent[0]['choice']=='yes'
`);
check('a pending dialog patch invalidates the snapshot before answering', `
s = call()
assert not s['canSend']
updates.append(dict(t='patch',seq=2,state=dict(dialog=None)))
rejected('answer',owner=s['owner'],review=s['permission']['review'],choice='no',confirmed=True)
`);
check('rejects expired dialogs, malformed choice labels and duplicate choice IDs', `
dialog['timeoutAt']=1
rejected()
del dialog['timeoutAt']
dialog['choices'][0]['label']='   '
rejected()
dialog['choices'][0]['label']='Allow'
dialog['choices'][0]['id']='no'
rejected()
`);
check('rejects mismatched registry, stale lock, wrong welcome and switched sessions', `
row['address']='t2'; rejected(); row['address']='t1'
os.utime(lock,(1,1)); rejected(); os.utime(lock,None)
welcome['chat']='other'; rejected(); welcome['chat']='abc'
snapshot['sessionFile']='other'; rejected(); snapshot['sessionFile']=str(path)
dialog['method']='confirm'; assert not call().get('permission')
`);
check('attach files to a draft while the host is working', `
snapshot.update(phase='working',dialog=None)
o=call()['owner']
u=chunk(owner=o,offset=0)
r=call('reference',owner=o,upload=u,sha256=hashlib.sha256(image).hexdigest(),ext='png',confirmed=True)
assert Path(r['path']).read_bytes()==image and not sent
`);
check('ordered, bounded, owner-bound upload; send only once after digest and review', `
snapshot.update(phase='idle',dialog=None)
o = call()['owner']
u = chunk(image[:5],owner=o,offset=0)
rejected('chunk',upload=u,offset=0,owner=o,data='YWJj')
rejected('chunk',upload='../x',offset=5,owner=o,data='YWJj')
rejected('chunk',upload=u,offset=5,owner='other',data='YWJj')
chunk(image[5:],upload=u,owner=o,offset=5)
a = dict(upload=u,owner=o,sha256=hashlib.sha256(image).hexdigest(),text='look',ext='png')
rejected('send',**a)
a['confirmed']=True
rejected('send',**{**a,'sha256':'0'*64})
call('send',**a)
rejected('send',**a)
assert len(sent)==1 and sent[0]['text']=='look' and sent[0]['op']=='send'
`);
check('fails closed on a different displayed session or replacement history file', `
rejected(session='wrong')
s = call()
path.rename(path.with_suffix('.old'))
path.write_text('{}\\n')
rejected('answer',owner=s['owner'],choice='yes',review=s['permission']['review'],confirmed=True)
`);
check('no credential sent to an unowned socket, no truncated permission or leaked credential', `
with patch.dict(g,{'_peer':lambda *_:False}): rejected()
dialog['tool']['args']='truncated\\n…'; assert not call().get('permission')
dialog['tool']['args']=secret; rejected()
`);
check('rejects mislabeled image; explicit file sends use only generated path and reviewed text', `
snapshot.update(phase='idle',dialog=None)
o=call()['owner']
data=b'example'
u=chunk(data,owner=o,offset=0)
a=dict(owner=o,upload=u,sha256=hashlib.sha256(data).hexdigest(),confirmed=True,ext='png',text='/restart')
rejected('send',**a)
a['ext']='txt'
call('sendFile',**a)
assert len(sent)==1 and not sent[0].get('images')
assert sent[0]['text']==f"[File available at: {g['TEMP']}/{u}.txt]\\n\\n/restart"
`);
check('rejects expired or oversized transfer, wrong terminal and unsafe temporary root', `
row['labels']={}
o=call()['owner']
u=chunk(owner=o,offset=0)
row['address']='t2'
rejected('chunk',owner=o,upload=u,offset=len(image),data='YQ==')
row['address']='t1'
rejected('chunk',owner=o,upload=u,offset=len(image),data='A'*60004)
p=next(g['TEMP'].glob('*.part'))
os.utime(p,(1,1))
rejected('chunk',owner=o,upload=u,offset=len(image),data='YQ==')
g['TEMP'].chmod(0o755)
rejected('chunk',owner=o,offset=0,data='YQ==')
`);
check('ordinary terminal only gets a private path; never an agent operation', `
row['labels']={}
s=call(); assert not s['host'] and not s.get('permission')
u=chunk(owner=s['owner'],offset=0)
a=dict(owner=s['owner'],upload=u,sha256=hashlib.sha256(image).hexdigest(),confirmed=True,ext='png')
rejected('send',**a); rejected('reference',**{**a,'ext':'../x'})
p=Path(call('reference',**a)['path'])
assert p.read_bytes()==image and p.stat().st_mode & 0o777==0o600 and p.parent.stat().st_mode & 0o777==0o700 and not sent
`);
