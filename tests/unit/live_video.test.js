import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { giveCardBack, takeCard, takeEncoder } from '../client/lib/card.js';
import { packets } from '../client/lib/wall.js';
import { openVideo, saying } from '../wall/source.mjs';

const card = new URL('../client/lib/card.js', import.meta.url).href;
const first = 20000 + process.pid % 5000;
const plenty = () => Promise.resolve(20000);

test('a game gets the card only when enough of it stays free', async () => {
    assert.equal(await takeCard({ first, room: () => Promise.resolve(2200) }), false);
    assert.equal(await takeCard({ first, room: plenty }), true);
    assert.equal(await takeCard({ first, room: () => Promise.resolve(2200) }), true, 'it has it already');
    giveCardBack();
    assert.deepEqual(await Promise.all([takeCard({ first, room: plenty }), takeCard({ first, room: plenty })]), [true, true]);
    giveCardBack();
});

test('one video at a time has the encoder of the card', async () => {
    const back = await takeEncoder(first + 9);
    assert.ok(back);
    assert.equal(await takeEncoder(first + 9), null);
    back();
    const again = await takeEncoder(first + 9);
    assert.ok(again);
    again();
});

test('five games have the card at most, and a killed one gives its place back', async () => {
    const holder = () => {
        const child = spawn(process.execPath, ['--input-type=module', '-e',
            `import { takeCard } from '${card}'; console.log(await takeCard({ first: ${first}, room: async () => 20000 })); setInterval(() => {}, 1000);`],
        { stdio: ['ignore', 'pipe', 'inherit'] });
        return once(child.stdout, 'data').then(([says]) => ({ child, has: says.toString().trim() === 'true' }));
    };
    const all = await Promise.all([1, 2, 3, 4, 5].map(holder));
    try {
        assert.deepEqual(all.map(({ has }) => has), [true, true, true, true, true]);
        assert.equal(await takeCard({ first, room: plenty }), false);
        const gone = once(all[3].child, 'exit');
        all[3].child.kill('SIGKILL');
        await gone;
        assert.equal(await takeCard({ first, room: plenty }), true);
    } finally {
        giveCardBack();
        all.forEach(({ child }) => child.kill('SIGKILL'));
    }
});

test('a broken packet ends the video, and the test goes on', async () => {
    const lib = new URL('../client/lib/wall.js', import.meta.url).href;
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
        import { connect } from 'node:net';
        import { door, givesVideo, showGame } from '${lib}';
        const send = (op, { port }) => { const line = connect(port, '127.0.0.1', () => line.write(Buffer.from([0, 0, 0, 7, 0, 0, 0, 3, 123, 34, 97]))); line.on('error', () => {}); return Promise.resolve({}); };
        showGame({ look: send, status: () => Promise.resolve({}), last: () => null, screenshots: '.' });
        givesVideo(true);
        const wait = setInterval(() => { if (door().port) { clearInterval(wait); console.log(JSON.stringify(door())); } }, 20);
        setTimeout(() => { console.log('still here'); process.exit(0); }, 1500);`],
    { env: { ...process.env, MINDCRAFT_TESTS_DIR: mkdtempSync(path.join(tmpdir(), 'live-video-')), TEST_WALL: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '', wrong = '';
    child.stdout.on('data', data => { said += data; });
    child.stderr.on('data', data => { wrong += data; });
    await once(child.stdout, 'data');
    const why = await new Promise(resolve => { openVideo(JSON.parse(said.split('\n')[0]), { width: 1280, height: 720, fps: 60 }, packet => { const { end } = JSON.parse(packet.subarray(8).toString()); if (end) resolve(end); }, resolve); });
    assert.equal(why, 'The game gives no more pictures');
    assert.deepEqual(await once(child, 'exit'), [0, null], wrong);
    assert.match(said, /still here/);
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
