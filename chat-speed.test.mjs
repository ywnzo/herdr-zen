import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function fixture(t, rows, provider = 'pi') {
  const dir = mkdtempSync(join(tmpdir(), 'zen-quick-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const path = join(dir,'session.jsonl');
  writeFileSync(path, rows.map(row=>JSON.stringify(row)).join('\n'));
  return JSON.parse(execFileSync('python3',['-I','chat-skin/history-preview.py',provider,path]));
}

test('cold start shows only text on the current Pi branch, never thinking or tool output', t => {
  const row = (id,parentId,role,content) => ({id,parentId,type:'message',message:{role,content}});
  assert.deepEqual(fixture(t,[{type:'session'},row('a',null,'user','Hello'),row('b','a','assistant','wrong branch'),
    row('c','a','assistant',[{type:'thinking',thinking:'private'},{type:'text',text:'Hi'}]),row('d','c','toolResult','raw')]),
    [{kind:'user',text:'Hello'},{kind:'assistant',text:'Hi'}]);
});
test('Codex preview skips internal instructions, tool output and duplicate response items', t => {
  const event = (type,message) => ({type:'event_msg',payload:{type,message}});
  assert.deepEqual(fixture(t,[{type:'session_meta'},event('user_message','Question'),event('agent_reasoning','private'),
    event('agent_message','Answer'),{type:'response_item',payload:{text:'Answer'}}],'codex'),
    [{kind:'user',text:'Question'},{kind:'assistant',text:'Answer'}]);
});
test('Pi fast path requires the exact live Core owner and matching session header', () => {
  execFileSync('python3',['-I','-c',`import runpy
check=runpy.run_path('chat-skin/pi-session.py')['matches']
r={'owner':{'pid':20,'start':42},'argv':['pi','--session','abc']}
assert check(r,20,42,'abc','/test.jsonl')
assert not check(r,20,41,'abc','/test.jsonl')
assert not check(r,20,42,'other','/test.jsonl')
assert not check(dict(r,gone_since=1),20,42,'abc','/test.jsonl')`]);
});
