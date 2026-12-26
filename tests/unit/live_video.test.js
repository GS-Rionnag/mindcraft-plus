import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import process from 'node:process';
import { test } from 'node:test';
import { giveCardBack, mayTakeCard } from '../client/lib/card.js';
import { packets } from '../client/lib/wall.js';
import { saying } from '../wall/source.mjs';

const card = new URL('../client/lib/card.js', import.meta.url).href;
const first = 20000 + process.pid % 5000;
const plenty = () => Promise.resolve(20000);

test('a game takes the card only when it is wanted and enough stays free', async () => {
    assert.equal(await mayTakeCard({ first, room: plenty, wanted: false }), false);
    assert.equal(await mayTakeCard({ first, room: () => Promise.resolve(2200), wanted: true }), false);
    assert.equal(await mayTakeCard({ first, room: plenty, wanted: true }), true);
    giveCardBack();
});

test('games of a series leave places for others, and a killed one gives its place back', async () => {
    const holder = (env = {}) => {
        const child = spawn(process.execPath, ['--input-type=module', '-e',
            `import { mayTakeCard } from '${card}'; console.log(await mayTakeCard({ first: ${first}, room: async () => 20000, wanted: true })); setInterval(() => {}, 1000);`],
        { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
        return once(child.stdout, 'data').then(([says]) => ({ child, has: says.toString().trim() === 'true' }));
    };
    const all = [];
    try {
        for (const env of [{ CLIENT_TEST_SERIES: '1' }, { CLIENT_TEST_SERIES: '1' }, { CLIENT_TEST_SERIES: '1' }, {}, {}]) all.push(await holder(env));
        assert.deepEqual(all.map(({ has }) => has), [true, true, false, true, true]);
        assert.equal(await mayTakeCard({ first, room: plenty, wanted: true }), false);
        const gone = once(all[3].child, 'exit');
        all[3].child.kill('SIGKILL');
        await gone;
        assert.equal(await mayTakeCard({ first, room: plenty, wanted: true }), true);
    } finally {
        giveCardBack();
        all.forEach(({ child }) => child.kill('SIGKILL'));
    }
});

test('packets are whole however they arrive', () => {
    const picture = (n) => {
        const packet = Buffer.concat([saying({ n }), Buffer.alloc(n * 7, n)]);
        packet.writeUInt32BE(packet.length - 4);
        return packet;
    };
    const sent = Buffer.concat([1, 2, 3, 4, 5].map(picture));
    for (const size of [1, 3, 10, 50, sent.length]) {
        const got = [];
        const push = packets((about, body) => got.push([about.n, body.length, body.every(byte => byte === about.n)]));
        for (let at = 0; at < sent.length; at += size) push(sent.subarray(at, at + size));
        assert.deepEqual(got, [1, 2, 3, 4, 5].map(n => [n, n * 7, true]), `in parts of ${size}`);
    }
});
