import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { Limbs } from '../../src/body/limbs.js';
import { ClientBody } from '../../src/body/client_body.js';
import { person } from '../../src/body/practice/limits.js';
import { hitPart } from '../../src/body/skills/hit_part.js';
import { glanceTurn } from '../../src/body/skills/passing.js';
import { TOOLS } from '../../src/body/tools.js';
import { SimWorld } from './helpers/sim_body.js';
import { play, runnerOf, until } from './helpers/passing_body.js';

// numbers of their own, or the owner could not tune the file without these failing, and the same chances every time
const HANDS = { ...person(), glance_on_screen: 28, glance_on_screen_varies: 6, glance_small_turn_percent: 60, glance_none_percent: 0, glance_shortest_ms: 100, glance_longest_ms: 400,
    hit_height_from: 40, hit_height_to: 65, hit_height_varies: 5, hit_width: 50, hit_width_varies: 10 };
process.env.MINDCRAFT_LIMITS = path.join(mkdtempSync(path.join(tmpdir(), 'mindcraft-limits-')), 'limits.json');
writeFileSync(process.env.MINDCRAFT_LIMITS, JSON.stringify({ person: HANDS }));
const seeded = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
beforeEach(() => { mock.restoreAll(); mock.method(Math, 'random', seeded(5)); });

const cow = (x, z, more) => ({ id: 7, type: 'cow', x, y: 64, z, height: 1.4, ...more });
const LOOK = { target: { block_loc: [0, 64, 40] }, closeness: 1, watch: { entity_type: 'cow' } };
const flat = () => new SimWorld();
/** What was sent for glances, which look away from the way. */
const looksOf = (body, looks) => body.sent.filter(({ op, params }) => op === 'aimAlong' && looks?.yaw !== undefined && params.yaw === looks.yaw);
/** The states in which W was up between setting off and the end. */
const released = ({ trace }) => trace.slice(trace.findIndex(s => s.keys.includes('sprint')), trace.findLastIndex(s => s.keys.includes('forward'))).filter(s => !s.keys.includes('forward')).length;

test('a glance at a cow beside a straight way: one small turn and back, never onto the cow, and W never let go', async () => {
    const turns = [];
    for (const [seed, x, z] of [[3, 2.5, 20], [2, -1.5, 21], [4, 3.5, 20], [5, -2.5, 20], [6, 6, 20], [7, -7, 22]]) {
        const { result, looks, body } = await play(flat(), { seed, entities: [cow(x, z)], params: LOOK });
        assert.equal(result.status, 'done', result.message);
        assert.deepEqual([looks.begun, looks.finished], [1, 1], `cow at ${x}: ${result.message}`);
        assert.match(result.message, /You glanced at cow/);
        assert.equal(released(body), 0);
        assert.equal(looksOf(body, looks).length, 1);
        const begin = looksOf(body, looks)[0].tick;
        const end = body.sent.find(({ tick, op }) => op === 'aimAlong' && tick > begin).tick;
        assert.ok(end - begin <= 20, `the look took ${end - begin} states`);
        const during = body.trace.slice(begin, end + 15);
        assert.ok(Math.max(...during.map(s => Math.abs(s.x - body.trace[begin].x))) < 0.9);
        assert.ok(Math.min(...during.map(s => s.moved * 20)) > 5);
        const aside = (s) => Math.abs(((Math.atan2(-(x - s.x), z - s.z) * 180 / Math.PI - s.yaw + 540) % 360) - 180);
        assert.ok(body.trace.slice(begin, end).some(s => aside(s) < 40), 'it was not brought onto the screen');
        assert.ok(body.trace.slice(begin + 4, end).every(s => aside(s) > 4), 'the crosshair went onto it');
        turns.push(`${Math.round(looks.turn)} for ${end - begin}`);
    }
    assert.ok(new Set(turns).size >= 5, `the same each time: ${turns}`);
});

test('how far the head turns for a glance', () => {
    const random = seeded(1);
    for (let i = 0; i < 200; i++) {
        assert.equal(glanceTurn(3, HANDS, random), 0); // a twitch
        const [on, off] = [glanceTurn(20, HANDS, random), glanceTurn(-60, HANDS, random)];
        assert.ok(on >= 4 && on <= 12 || on === 0, `${on} for one on the screen`);
        assert.ok(off <= -26 && off >= -38, `${off} for one off the screen`);
        assert.equal(glanceTurn(20, { ...HANDS, glance_none_percent: 100 }, random), 0);
    }
});

test('each blow goes to another spot in the middle of the body', () => {
    const random = seeded(1), parts = Array.from({ length: 50 }, () => hitPart(HANDS, random));
    for (const { from, to, width } of parts) {
        assert.ok(from >= 0.35 && to <= 0.7 && Math.abs(to - from - 0.25) < 1e-9, `${from} to ${to}`);
        assert.ok(width >= 0.4 && width <= 0.6);
    }
    assert.ok(new Set(parts.map(({ from }) => from.toFixed(3))).size > 30);
});

test('without watch nothing is lent, and nothing aims at a cow', async () => {
    const { result, looks, body } = await play(flat(), { entities: [cow(3.5, 20)], params: { ...LOOK, watch: undefined } });
    assert.equal(result.status, 'done');
    assert.equal(looks, undefined);
    assert.ok(body.sent.every(({ op }) => op !== 'aimAt'));
});

const bridge = (from, to) => new SimWorld((x, z) => z < 6 || z > 34 || x >= from && x <= to ? 63 : 30);
const lava = () => {
    const world = flat();
    for (const [from, to] of [[-20, -2], [1, 20]]) world.fill(from, 63, 4, to, 63, 38, 'lava');
    return world;
};
for (const [where, world] of [['a bridge one wide', bridge(0, 0)], ['a bridge two wide', bridge(0, 1)], ['a path between lava', lava()]]) {
    test(`on ${where} no look begins`, async () => {
        const { result, looks, body } = await play(world, { entities: [cow(-2.5, 20)], params: LOOK });
        assert.equal(result.status, 'done', result.message);
        assert.equal(looks.begun, 0);
        assert.equal(looksOf(body, looks).length, 0);
        assert.match(result.message, /did not get to look at cow/);
    });
}

test('never at an enderman, nor past the face of one', async () => {
    for (const [entities, watch] of [[[{ ...cow(3.5, 20), type: 'enderman', height: 2.9 }], { entity_type: 'enderman' }],
        [[cow(3.5, 20), { id: 8, type: 'enderman', x: 5, y: 64, z: 24, height: 2.9 }], { entity_type: 'cow' }]]) {
        const { looks, body } = await play(flat(), { entities, params: { ...LOOK, watch } });
        assert.equal(looks.begun, 0);
        assert.equal(looksOf(body, looks).length, 0);
    }
});

test('the owner stops it at any moment of the look: nothing more is sent, and a resume does not look again', async () => {
    for (let i = 0; i < 20; i++) {
        let stopped_at = null, resumed = null, looks = null;
        const { runner, body, result } = await play(flat(), {
            seed: i + 1, entities: [cow(3.5, 20)], params: LOOK,
            on_tick(body) {
                looks ??= runnerOf(body)?.current?.looks;
                const begin = looksOf(body, looks)[0]?.tick;
                if (begin === undefined || stopped_at !== null || body.ticks < begin + i) return;
                stopped_at = body.ticks;
                body.owner();
                resumed = runnerOf(body).resume(); // at once
            },
        });
        assert.equal(result.status, 'interrupted');
        const again = await until(body, resumed);
        assert.equal(again.status, 'done', again.message);
        assert.ok(looksOf(body, looks).every(({ tick }) => tick <= stopped_at), 'an old look came back');
        assert.equal(runner.current, null);
    }
});

const husk = (id, x, z, more) => ({ id, type: 'husk', x, y: 64, z, height: 1.95, speed: 2.3, ...more });
const HIT = { target: { block_loc: [0, 64, 45] }, closeness: 1, hit: [9] };

test('one hit on a husk that comes at it, and it runs on', async () => {
    let hits = 0, seed = 0;
    for (const side of [0.8, -0.8, 1.5, -1.5, 2.2, -2.2]) {
        for (const z of [22, 25]) {
            const { result, body } = await play(flat(), { seed: ++seed, entities: [husk(9, 0.5 + side, z), cow(-5, 20)], params: HIT });
            assert.equal(result.status, 'done', result.message);
            assert.ok(body.strikes <= 1);
            assert.equal(released(body), 0);
            if (body.strikes) hits++;
            else assert.match(result.message, /not all of the ground beside the way was seen/);
        }
    }
    assert.ok(hits >= 9, `${hits} of 12`);
});

test('two husks one after the other are hit once each, and nothing that was not named', async () => {
    const { result, body } = await play(flat(), { entities: [husk(9, 1.5, 18), husk(10, -0.8, 27), husk(11, 2, 23)], params: { ...HIT, hit: [9, 10] } });
    assert.equal(result.status, 'done', result.message);
    assert.deepEqual(body.struck.map(({ id }) => id).sort((a, b) => a - b), [9, 10]);
    assert.equal(released(body), 0);
});

test('it hits no creature that is not a zombie, and none from a narrow bridge', async () => {
    for (const [world, mob] of [[flat(), husk(9, 1.5, 20, { type: 'creeper' })], [flat(), husk(9, 1.5, 20, { type: 'cow' })], [bridge(0, 0), husk(9, 0.5, 24, { speed: 0 })]]) {
        const { result, body } = await play(world, { entities: [mob], params: HIT });
        assert.equal(body.strikes, 0);
        assert.match(result.message, /do not hit|did not hit/);
    }
});

test('the owner stops it at any moment of the hit: no click comes after that', async () => {
    for (let i = 0; i < 20; i++) {
        let stopped_at = null, resumed = null, strikes = null;
        const { body } = await play(flat(), {
            seed: i + 1, entities: [husk(9, 1.5, 22)], params: HIT,
            on_tick(body) {
                const begin = body.sent.find(({ op }) => op === 'aimAtCreature')?.tick;
                if (begin === undefined || stopped_at !== null || body.ticks < begin + i) return;
                [stopped_at, strikes] = [body.ticks, body.strikes];
                body.owner();
                resumed = runnerOf(body).resume();
            },
        });
        assert.equal((await until(body, resumed)).status, 'done');
        assert.equal(body.strikes, strikes);
        assert.ok(body.sent.every(({ op, tick }) => op !== 'aimAtCreature' || tick <= stopped_at));
    }
});

test('the share gives all of the body, and refuses to act once its job is over', async () => {
    const asked = [];
    const link = { on() {}, ask(op, params) { asked.push(op); return Promise.resolve({ blocks: [], entities: [], ...params }); } };
    const body = new ClientBody(link);
    const limbs = new Limbs(body);
    const methods = Object.getOwnPropertyNames(ClientBody.prototype).filter(name => name !== 'constructor' && !name.startsWith('_'));
    for (const name of methods) assert.equal(typeof limbs.main[name], 'function', name);
    for (const field of ['memory', 'has_control', 'state', 'player']) assert.equal(limbs.main[field], body[field]);
    for (const [name, ...params] of [['view'], ['blocksAt', []], ['inventory'], ['digging', [0, 0, 0]], ['partOf', [0, 0, 0]], ['say', ''], ['hold', []], ['select', 1], ['aimAlong', 0, 0], ['aimAt', { x: 0, y: 0, z: 0 }]])
        await limbs.main[name](...params);
    assert.deepEqual(asked, ['view', 'blocks', 'inventory', 'dig', 'part', 'say', 'hold', 'select', 'aim', 'aim']);
    await assert.rejects(limbs.main.takeControl(), /share/);

    await assert.rejects(limbs.side.aimAt({}), /not lent/);
    limbs.borrow();
    asked.length = 0;
    await limbs.main.aimAlong(10, 20);
    assert.deepEqual(asked, [], 'the main job aims while the eyes are away');
    limbs.giveBack();
    assert.deepEqual(asked, ['aim'], 'its newest wish is sent when they are back');
    limbs.close();
    asked.length = 0;
    for (const call of [() => limbs.main.hold(['forward']), () => limbs.main.select(1), () => limbs.main.aimAlong(0, 0), () => limbs.side.aimAt({})]) await assert.rejects(call(), /ended/);
    assert.deepEqual(asked, []);
});

const ROUND = { target: { block_loc: [0, 64, 45] }, closeness: 1, round: [9] };
const nearest = ({ trace }, mob) => Math.min(...trace.map(s => Math.hypot(s.x - mob.x, s.z - mob.z)));

test('it goes round a creature that stands on the way or comes at it, without a stop, and only when told', async () => {
    let seed = 0;
    for (const side of [0.6, -0.6, 1.8, -1.8]) {
        for (const speed of [0, 2.3]) {
            const { result, body } = await play(flat(), { seed: ++seed, entities: [husk(9, 0.5 + side, 22, { speed })], params: ROUND });
            assert.equal(result.status, 'done', result.message);
            assert.match(result.message, /You passed husk \(entity 9\) at \d/);
            assert.ok(Number(/at ([\d.]+) blocks/.exec(result.message)[1]) > (speed ? 1.9 : 3), result.message);
            assert.equal(body.bitten.length, 0);
            assert.equal(released(body), 0);
        }
    }
    const post = husk(9, 1.4, 22, { speed: 0 });
    const { body } = await play(flat(), { entities: [post], params: { ...ROUND, round: undefined } });
    assert.ok(nearest(body, post) < 1.5);
});

test('going round never leads off a bridge', async () => {
    const { result, body } = await play(bridge(-1, 1), { entities: [husk(9, 2.5, 20, { speed: 0 })], params: ROUND });
    assert.equal(result.status, 'done', result.message);
    assert.ok(body.trace.every(({ y }) => y > 63.9));
});

test('the owner stops it at any moment of going round: nothing is sent after that until it goes on', async () => {
    for (let i = 0; i < 20; i++) {
        let stopped_at = null, sent = 0;
        const { result, body, runner } = await play(flat(), {
            seed: i + 1, entities: [husk(9, 1.2, 22, { speed: 0 })], params: ROUND,
            on_tick(body) {
                if (stopped_at !== null || Math.abs(body.player.pos.x - 0.5) < 0.3 + i * 0.12) return;
                stopped_at = body.ticks;
                body.owner();
                sent = body.sent.length;
            },
        });
        assert.equal(result.status, 'interrupted', `stop ${i + 1}`);
        assert.equal(body.sent.length, sent);
        assert.equal((await until(body, runner.resume())).status, 'done');
    }
});

test('outside agents can ask for a look by the same names as for a target', () => {
    const { inputSchema } = TOOLS.find(({ name }) => name === 'goTo');
    assert.deepEqual(Object.keys(inputSchema.properties.watch.properties), Object.keys(inputSchema.properties.target.properties));
    assert.deepEqual(inputSchema.required, ['target']);
});
