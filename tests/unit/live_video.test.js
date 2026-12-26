import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { giveCardBack, goFirst, leave, likeOthers, ownGroup, takeCard, takeEncoder, whenNeeded } from '../client/lib/card.js';
import { packets } from '../client/lib/wall.js';
import { openVideo, saying } from '../wall/source.mjs';

const card = new URL('../client/lib/card.js', import.meta.url).href;
const first = 20000 + process.pid % 5000;
const plenty = () => Promise.resolve(20000);

test('a game gets the card only when enough of it stays free', async () => {
    assert.equal(await takeCard({ first, room: () => Promise.resolve(2200) }), false);
    assert.equal(await takeCard({ first, room: plenty }), true);
    assert.equal(await takeCard({ first, room: () => Promise.resolve(2700) }), true, 'it has it already');
    assert.equal(await takeCard({ first, room: () => Promise.resolve(2200) }), false, 'but others need it now');
    assert.equal(await takeCard({ first, room: () => Promise.resolve(null) }), false, 'nobody can tell');
    giveCardBack();
    let tell;
    const slow = () => new Promise(resolve => { tell = resolve; });
    const both = [takeCard({ first, room: slow }), takeCard({ first, room: plenty })];
    while (!tell) await new Promise(resolve => { setTimeout(resolve, 1); });
    tell(2200);
    assert.deepEqual(await Promise.all(both), [false, false], 'the second gets no yes before the memory is known');
    assert.deepEqual(await Promise.all([takeCard({ first, room: plenty }), takeCard({ first, room: plenty })]), [true, true]);
    giveCardBack();
});

test('a video gives way when others need the card', async () => {
    const rooms = [5000, null, 2000, 2000];
    let calls = 0;
    await new Promise(resolve => { whenNeeded(() => { calls++; resolve(); }, { every: 5, room: () => Promise.resolve(rooms.shift()) }); setTimeout(resolve, 2000); });
    assert.equal(calls, 1);
    assert.equal(rooms.length, 1, 'not knowing is no reason, and it calls once');
    whenNeeded(() => { calls++; }, { every: 5, room: () => Promise.resolve(0) })();
    await new Promise(resolve => { setTimeout(resolve, 50); });
    assert.equal(calls, 1, 'not after its end');
});

const group = ownGroup();
test('a watched test counts more only until it ends, however it ends', { skip: !group && 'only a run of tests/remote has a group' }, async () => {
    const weight = () => Number(readFileSync(`/sys/fs/cgroup${group}/cpu.weight`, 'utf8'));
    const watched = async (end) => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', `import { goFirst } from '${card}'; await goFirst(true); console.log('first'); process.stdin.once('data', () => process.exit(1));`], { stdio: ['pipe', 'pipe', 'inherit'] });
        await once(child.stdout, 'data');
        assert.equal(weight(), 10000);
        const gone = once(child, 'exit');
        end(child);
        await gone;
    };
    await watched(child => child.stdin.write('end'));
    assert.equal(weight(), 100, 'it left by process.exit');
    // another game of the same run begins while this one is watched
    const child = spawn(process.execPath, ['--input-type=module', '-e', `import { goFirst } from '${card}'; await goFirst(true); console.log('first'); setTimeout(() => process.exit(), 6000);`], { stdio: ['ignore', 'pipe', 'inherit'] });
    await once(child.stdout, 'data');
    await likeOthers();
    assert.equal(weight(), 100);
    await new Promise(resolve => { setTimeout(resolve, 4700); });
    assert.equal(weight(), 10000, 'the watched one has it again');
    await once(child, 'exit');
    assert.equal(weight(), 100);
    await watched(child => child.kill('SIGKILL'));
    assert.equal(weight(), 10000);
    await likeOthers();
    assert.equal(weight(), 100, 'it was killed, and the next one began');
});

test('the card and the weight go back also when somebody asks again meanwhile and gets no video', async () => {
    const has_ticket = () => takeCard({ first, room: () => Promise.resolve(2700) }); // too little for one who has none
    await takeCard({ first, room: plenty });
    await goFirst(true);
    let asks = true, looked = 0;
    const game = { watched: () => false, opens: () => asks, still: () => Promise.resolve(++looked < 2), every: 5 };
    leave(game);
    leave(game); // two ends at once
    while (looked < 5) await new Promise(resolve => { setTimeout(resolve, 5); });
    assert.equal(await has_ticket(), true, 'somebody is asking');
    asks = false;
    for (const end = Date.now() + 5000; Date.now() < end && await has_ticket();) await new Promise(resolve => { setTimeout(resolve, 20); });
    assert.equal(await has_ticket(), false);
    const now = looked;
    await new Promise(resolve => { setTimeout(resolve, 300); });
    assert.equal(looked, now, 'it looks no more');
    if (group) assert.equal(Number(readFileSync(`/sys/fs/cgroup${group}/cpu.weight`, 'utf8')), 100);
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
