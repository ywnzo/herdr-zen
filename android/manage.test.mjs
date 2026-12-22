import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const modulePath = fileURLToPath(new URL('manage.py', import.meta.url));
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'zen-manage-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const local = { id: 's1', name: 'Local', folder: home, machine: null, tabs: [{ id: 'tab1' }] };
  const spaces = [local, { ...local, id: 's10' }, { ...local, id: 'other/s1', machine: 'other' }];
  const tree = { version: 1, children: { root: ['folder:a', 'space:s10'], 'folder:a': ['folder:b', 'space:s1'], 'folder:b': [] },
    folders: { a: { name: 'Work', folded: true }, b: { name: 'Apps' } } };
  const data = { 'herdr-app': { spaces }, 'zen-folders-v1': tree, desktop: structuredClone(spaces) };
  for (const name of ['hc', 'herdr-app']) writeFileSync(join(home, name), `#!/usr/bin/python3
import json, os, sys
state = json.loads(os.environ['STATE'])
def record(value):
    with open('log', 'a') as f: print(json.dumps(value), file=f)
if sys.argv[1:] == ['connect']:
    for line in sys.stdin:
        req = json.loads(line)
        params = req['params']
        if req['method'] == 'doc.get': result = dict(version=17, value=state[params['name']])
        else:
            record([req['method'], params])
            result = None if state.get('conflict') else dict(version=18)
        print(json.dumps(dict(id=req['id'], result=result)), flush=True)
elif sys.argv[1:] == ['ls']: print(json.dumps(dict(spaces=state['desktop'])))
else:
    assert sys.argv[1] == 'do' and len(sys.argv) == 4
    record([sys.argv[2], json.loads(sys.argv[3])])
    if state.get('fail'): sys.exit('sensitive error')
    print('{}')
`, { mode: 0o700 });
  function call(action, args = {}, viaBridge = false) {
    writeFileSync(join(home, 'log'), '');
    const command = viaBridge ? [join(modulePath, '..', 'bridge.py')] : ['-c', `import runpy, sys, json
handle = runpy.run_path(sys.argv[1])['handle']
try: print(json.dumps(handle(json.load(sys.stdin))))
except ValueError as e: print(json.dumps(dict(error=str(e))))`, modulePath];
    const result = spawnSync('/usr/bin/python3', ['-I', ...command], {
      cwd: home, encoding: 'utf8', timeout: 5000, input: JSON.stringify({ op: 'manage', action, ...args }),
      env: { HOME: home, PATH: home, STATE: JSON.stringify(data) },
    });
    assert.equal(result.status, 0, result.stderr);
    const calls = readFileSync(join(home, 'log'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
    return { ...JSON.parse(result.stdout), calls };
  }
  return { call, home, tree, data };
}

const target = { project: 's1' };
function rejected(result) {
  assert.ok(result.error);
  assert.deepEqual(result.calls, []);
}
test('bridge routes management before terminal inventory, even on a new device', t => {
  const { call, home, data } = fixture(t);
  data['herdr-app'] = null;
  data['zen-folders-v1'] = null;
  assert.deepEqual(call('list', {}, true).projects, []);
  const result = call('createProject', { name: 'First', path: home }, true);
  assert.equal(result.ok, true);
  assert.equal(result.calls[0][0], 'space.new');
  rejected(call('closeProject', target, true));
});

test('native project commands are explicit, local and never use the focused space', t => {
  const { call, home, data } = fixture(t);
  const { projects, folders, version } = call('list');
  assert.deepEqual(projects.map(p => p.id), ['s1', 's10']);
  assert.equal(projects[0].parent, 'a');
  assert.equal(folders[1].parent, 'a');
  assert.equal(version, '17');
  const name = "A 'quoted' $(false)";
  assert.deepEqual(call('createProject', { name, path: home }).calls, [['space.new', { machine: '', name, folder: home, focus: false }]]);
  assert.deepEqual(call('renameProject', { ...target, name }).calls, [['space.rename', { id: 's1', name }]]);
  for (const confirmed of [false, 'true', 1, true]) rejected(call('closeProject', { ...target, confirmed }));
  const close = { ...target, confirmed: true, revision: projects[0].revision };
  assert.deepEqual(call('closeProject', close).calls, [['space.close', { id: 's1', confirmed: true }]]);
  data['herdr-app'].spaces[0].name = 'Changed';
  rejected(call('closeProject', close));
});

test('launch uses only known argv and the exact project directory', t => {
  const { call, home, data } = fixture(t);
  for (const agent of ['pi', 'codex', 'claude', 'shell']) {
    const [cmd, payload] = call('launch', { ...target, agent, argv: ['danger'] }).calls[0];
    assert.equal(cmd, 'tab.new');
    assert.deepEqual(payload, { space: 's1', folder: home, focus: false, ...(agent === 'shell' ? {} : { argv: [agent] }) });
  }
  rejected(call('launch', { ...target, agent: 'pi --anything' }));
  for (const project of ['', 's', 'other/s1', 's1\n', null, ['s1']]) rejected(call('launch', { project, agent: 'pi' }));
  for (const path of ['relative', home + '/missing', '']) rejected(call('createProject', { name: 'Ok', path }));
  rejected(call('renameProject', { ...target, name: '  ' }));
  data.desktop[0].machine = 'other';
  rejected(call('launch', { ...target, agent: 'pi' }));
  data.desktop[0].machine = null;
  data.desktop[0].tabs = [{ id: 'wrong' }];
  rejected(call('launch', { ...target, agent: 'pi' }));
  data['herdr-app'].spaces.push(data['herdr-app'].spaces[0]);
  rejected(call('moveProject', { ...target, parent: 'b', version: '17' }));
});

test('folder edits use Zen sync CAS, preserve metadata, allow root and ungroup in place', t => {
  const { call, tree } = fixture(t);
  function edit(action, args) {
    const result = call(action, { version: '17', ...args });
    assert.equal(result.error, undefined);
    assert.equal(result.calls.length, 1);
    const [[method, { name, version, value }]] = result.calls;
    assert.deepEqual([method, name, version], ['doc.set', 'zen-folders-v1', 17]);
    return value;
  }
  const created = edit('createFolder', { name: 'Empty', parent: 'b' });
  const [key] = created.children['folder:b'];
  assert.equal(created.folders[key.slice(7)].name, 'Empty');
  assert.deepEqual(created.children[key], []);
  assert.deepEqual(edit('renameFolder', { folder: 'a', name: 'New' }).folders.a, { name: 'New', folded: true });
  assert.deepEqual(edit('moveFolder', { folder: 'b', parent: '' }).children.root, [...tree.children.root, 'folder:b']);
  assert.deepEqual(edit('moveProject', { ...target, parent: 'b' }).children['folder:b'], ['space:s1']);
  const next = edit('ungroup', { folder: 'a', confirmed: true });
  assert.deepEqual(next.children, { root: ['folder:b', 'space:s1', 'space:s10'], 'folder:b': [] });
  assert.equal(next.folders.a, undefined);
});

test('first folder works with no projects or previous tree, and stale project IDs cannot be moved', t => {
  const { call, data } = fixture(t);
  data['herdr-app'] = null;
  data['zen-folders-v1'] = null;
  const { projects, folders, version } = call('list');
  assert.deepEqual([projects, folders], [[], []]);
  const [[method, params]] = call('createFolder', { name: 'First', parent: '', version }).calls;
  assert.equal(method, 'doc.set');
  assert.equal(params.value.children.root.length, 1);
  rejected(call('moveProject', { ...target, parent: '', version }));
});

test('ambiguous and malformed local ownership never falls back to the focused device', t => {
  const { call, data } = fixture(t);
  const request = { ...target, agent: 'shell' };
  data.desktop.push(data.desktop[0]);
  rejected(call('launch', request));
  data.desktop.pop();
  data['herdr-app'].spaces[0].on = 'other';
  rejected(call('launch', request));
  data['herdr-app'].spaces[0].on = false;
  rejected(call('launch', request));
  delete data['herdr-app'].spaces[0].on;
  data['herdr-app'].spaces[0].tabs = [{ id: '' }];
  data.desktop[0].tabs = [{ id: '' }];
  rejected(call('launch', request));
});

test('foreign, cyclic, stale, unconfirmed or ambiguous edits fail closed', t => {
  const { call, tree, data } = fixture(t);
  const args = { version: '17', folder: 'a', parent: 'b' };
  rejected(call('moveFolder', args));
  rejected(call('moveFolder', { ...args, parent: 'a' }));
  rejected(call('moveProject', { ...args, project: 'other/s1' }));
  rejected(call('moveProject', { ...args, ...target, parent: 'other/b' }));
  rejected(call('ungroup', { ...args, confirmed: 'yes' }));
  rejected(call('ungroup', { ...args, confirmed: true, version: '16' }));
  data.conflict = true;
  const stale = call('renameFolder', { ...args, name: 'Conflict' });
  assert.ok(stale.error);
  assert.equal(stale.calls.length, 1);
  tree.children.root.push('folder:b');
  rejected(call('ungroup', { ...args, confirmed: true }));
  data.fail = true;
  const result = call('renameProject', { ...target, name: 'New' });
  assert.ok(result.error && !result.error.includes('sensitive'));
});
