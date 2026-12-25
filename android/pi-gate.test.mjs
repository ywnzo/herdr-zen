import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { zenDecision } from './pi-gate.mjs';

test('Pi gate keeps desktop selection and only accepts a response to this prompt', {
    skip: process.platform !== 'linux',
}, async () => {
    const home = mkdtempSync('/tmp/zen-gate-');
    const vars = { HOME: home, HC_TERMINAL_ID: 't1', HERDR_CHAT_HOST: '' };
    const previous = {...process.env};
    Object.assign(process.env, vars);
    try {
        const ctx = { sessionManager: {getSessionFile: () => '/test.jsonl'} };
        assert.equal(await zenDecision(ctx, 'first', () => 'No'), 'No');
        let ready;
        const listening = new Promise(resolve => { ready = resolve });
        const outcome = zenDecision(ctx, 'second', signal => {
            ready();
            return new Promise(resolve => signal.addEventListener('abort', () => resolve()));
        });
        await listening;
        async function respond(stale) {
            const socket = connect(home + '/.local/share/herdr-zen/gates/' + process.pid);
            const iterator = socket[Symbol.asyncIterator]();
            const request = JSON.parse((await iterator.next()).value.toString());
            assert.equal(request.command, 'second');
            socket.write(JSON.stringify({id: stale ? 'old' : request.id, choice: 'Yes'}) + '\n');
            return (await iterator.next()).value?.toString();
        }
        assert.equal(await respond(true), undefined);
        assert.equal(await respond(false), '{"ok":true}\n');
        assert.equal(await outcome, 'Yes');
    } finally {
        for (const key of Object.keys(vars)) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
        rmSync(home, {recursive:true, force:true});
    }
});
