import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Book } from '../../src/body/practice/book.js';
import { readCard, readCards } from '../../src/body/practice/card.js';
import { travel } from '../../src/body/skills/travel.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { nod } from '../client/lib/nod.js';
import { TUNNELS } from '../client/lib/tunnels.js';
import { SimBody } from './helpers/sim_body.js';
import { GROUND, HANDS, between, chance, dig, go, presses } from './helpers/tunnel.js';

// a plan gets a part of each state by the clock, so with a real clock two walks would differ by chance
mock.method(performance, 'now', () => 0);

const CARDS = readCards();
const book = (mode, seed = 1) => new Book({ mode, limits: () => HANDS, random: chance(seed) });

/** Whether the roof over a place is known to be low. */
const lowRoofKnown = (memory, { x, z }) => memory.get(Math.floor(x), GROUND + 2, Math.floor(z))?.top !== undefined;

// ---- cards ----

test('a card is read, and one with a mistake is refused with the reason', () => {
    assert.equal(CARDS.length, 1);
    const text = readFileSync(fileURLToPath(new URL('../../src/body/techniques/low-roof-tap.txt', import.meta.url)), 'utf8');
    const card = readCard(text);
    assert.deepEqual([card.roof, card.ahead, card.food, card.key], [2, 3.5, 6, 'jump']);
    assert.deepEqual([card.down, card.every], [2, 3]);
    assert.ok(card['made under']);
    assert.throws(() => readCard(text.replace('key: jump', 'key: attack')), /cannot press "attack"/);
    assert.throws(() => readCard(text.replace(/^every:.*$/m, '')), /does not say: every/);
    assert.throws(() => readCard(text + '\nplace: 1 2 3'), /no line "place/);
});

// ---- the tunnel run ----

test('it taps only under a low roof it has seen, and is there clearly sooner', async () => {
    const off = await go('straight', { book: book('off') });
    const seen_first = [];
    const world = dig(TUNNELS.straight.rooms);
    const on = await go('straight', { book: book('on'), world, on_tick: body => {
        if (body.keys.includes('jump')) seen_first.push(lowRoofKnown(body.memory, body.state));
    } });
    assert.equal(off.reason, null);
    assert.equal(on.reason, null);
    assert.equal(presses(off.trace).length, 0);
    const taps = presses(on.trace);
    assert.ok(taps.length > 15, `${taps.length} taps`);
    assert.ok(seen_first.every(known => known));
    const [z1, z2] = TUNNELS.straight.under;
    // a tick before, where the key was asked for
    for (const { from } of taps) assert.ok(on.trace[from].z > z1 - 0.3 && on.trace[from - 1].z < z2 - 0.5, `tapped at z ${on.trace[from].z}`);
    // a jump that comes out from under the roof goes up 1.25
    assert.ok(Math.max(...on.trace.map(({ y }) => y)) < GROUND + 0.25, 'a leap out into the open');
    const [slow, quick] = [off, on].map(({ trace }) => between(trace, z1, z2 + 0.5));
    assert.ok(quick < slow * 0.75, `${quick} ticks instead of ${slow}`);
    // uneven, as a thumb is, and up for a tick in between
    assert.ok(new Set(taps.slice(1).map(({ from }, i) => from - taps[i].from)).size >= 2);
    assert.ok(new Set(taps.map(({ ticks }) => ticks)).size >= 2);
    assert.ok(nod(on.trace.map(({ pitch }) => pitch)) <= nod(off.trace.map(({ pitch }) => pitch)) + 1);
});

test('lights in the roof are roof too', async () => {
    const world = dig(TUNNELS.straight.rooms);
    for (let z = 10; z < 49; z += 5) for (const [x, light] of [[-1, 'glowstone'], [0, 'sea_lantern'], [1, 'jack_o_lantern']]) world.set(x, GROUND + 2, z, light);
    const { trace, reason } = await go('straight', { book: book('on'), world });
    assert.equal(reason, null);
    assert.ok(between(trace, ...TUNNELS.straight.under) < 39 / 0.28 * 0.8);
});

test('on a busy computer, where it sees less in each tick, it still taps', async () => {
    const slow = { before: body => { body.looks = 100; } };
    const [off, on] = [await go('straight', { book: book('off'), ...slow }), await go('straight', { book: book('on'), ...slow })];
    assert.equal(on.reason, null);
    assert.ok(on.trace.length < off.trace.length * 0.85, `${on.trace.length} ticks instead of ${off.trace.length}`);
});

test('round two corners it stops tapping before each, and gets there sooner', async () => {
    const [off, on] = [await go('bends', { book: book('off') }), await go('bends', { book: book('on') })];
    assert.equal(on.reason, null);
    assert.ok(on.trace.length < off.trace.length * 0.85, `${on.trace.length} ticks instead of ${off.trace.length}`);
    for (const { from } of presses(on.trace)) {
        const { x, z } = on.trace[from - 1]; // where the key was asked for
        assert.ok(z < 22.8 || x > 1.5 && x < 19.8 || z > 24.2, `tapped in a corner, at ${x} ${z}`);
    }
});

test('no tap under a roof three high, none where a low roof ends, and none in the open', async () => {
    assert.equal(presses((await go('high', { book: book('on') })).trace).length, 0);
    const rises = (await go('rises', { book: book('on') })).trace;
    const taps = presses(rises);
    assert.ok(taps.length > 5 && taps.every(({ from }) => rises[from].z < TUNNELS.rises.under[1] + 1));
    const open = { rooms: [[-6, 6, -2, 40, 7]], to: [0, 0, 36] };
    assert.equal(presses((await go(open, { book: book('on') })).trace).length, 0);
});

test('no tap when hungry or in creative, where two jumps begin to fly', async () => {
    for (const change of [{ food: 6 }, { gamemode: 'creative' }]) {
        const { trace, reason } = await go('narrow', { book: book('on'), on_tick: body => { Object.assign(body.state, change); } });
        assert.equal(reason, null);
        assert.equal(presses(trace).length, 0, JSON.stringify(change));
    }
});

test('no tap over a floor with a hole beside the way, or one that hurts', async () => {
    for (const block of ['air', 'magma_block']) {
        const world = dig(TUNNELS.straight.rooms);
        for (let z = 12; z < 46; z++) world.set(1, GROUND - 1, z, block);
        world.fill(1, GROUND - 5, 12, 1, GROUND - 2, 45, 'air');
        const taps = [];
        const { reason } = await go('straight', { book: book('on'), world, start: { x: 1.1 }, on_tick: body => { if (body.keys.includes('jump')) taps.push(body.state); } });
        assert.equal(reason, null);
        for (const { x, z } of taps) assert.ok(z < 12 || z > 45 || x < 0.7, `tapped at ${x} ${z}, beside ${block}`);
    }
});

test('shut, the book changes nothing', async () => {
    for (const name of Object.keys(TUNNELS)) {
        const [without, shut] = [await go(name), await go(name, { book: book('off') })];
        assert.deepEqual(shut.asked, without.asked);
    }
});

test('stopped at any tick and resumed at once, nothing of the old walk is pressed or aimed again', async () => {
    const random = chance(5);
    const { rooms, to: [x, y, z] } = TUNNELS.straight;
    const goal = { x: x + 0.5, y: GROUND + y, z: z + 0.5, radius: 0.6 };
    let in_mid_tap = 0;
    for (let i = 0; i < 20; i++) {
        const at = 45 + Math.floor(random() * 75);
        const body = new SimBody(dig(rooms));
        const asked = [];
        for (const name of ['takeControl', 'hold', 'aimAt', 'aimAlong']) {
            const act = body[name].bind(body);
            body[name] = (...args) => {
                asked.push([name, ...args]);
                return act(...args);
            };
        }
        const runner = new TaskRunner(body, { walk: { run: ctx => travel(ctx, () => goal) } }, book('on', i + 1));
        const first = runner.run('walk');
        const again = await new Promise(resolve => {
            body.on_tick = () => {
                if (body.trace.length !== at) return;
                if (body.keys.includes('jump')) in_mid_tap++;
                asked.length = 0;
                // as the mod does it: it lets go of everything, says so, and refuses what comes
                body.keys = [];
                body.aim = null;
                body.has_control = false;
                body.emit('control', { bot: false, reason: 'input' });
                resolve(runner.resume());
            };
        });
        body.stop();
        assert.equal((await first).status, 'interrupted');
        assert.equal(again.status, 'done');
        assert.equal(asked[0][0], 'takeControl', `asked for ${JSON.stringify(asked[0])} before it had control again`);
        const jump = asked.findIndex(([name, keys]) => name === 'hold' && keys.includes('jump'));
        const run = asked.findIndex(([name, keys]) => name === 'hold' && keys.includes('sprint'));
        assert.ok(run > 0 && (jump < 0 || jump >= run), 'it begins to walk before it taps');
    }
    assert.ok(in_mid_tap > 3, `${in_mid_tap} of 20 in mid-tap`);
});
