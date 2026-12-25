import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Limbs } from '../../src/body/limbs.js';
import { ClientBody } from '../../src/body/client_body.js';
import { TOOLS } from '../../src/body/tools.js';
import { SimWorld } from './helpers/sim_body.js';
import { play, runnerOf } from './helpers/passing_body.js';

const cow = (x, z, more) => ({ id: 7, type: 'cow', x, y: 64, z, height: 1.4, ...more });
const LOOK = { target: { block_loc: [0, 64, 40] }, closeness: 1, watch: { entity_type: 'cow' } };
const flat = () => new SimWorld();
const looksOf = (body) => body.sent.filter(({ op }) => op === 'aimAt');
/** The states in which W was up between setting off and the end. */
const released = ({ trace }) => trace.slice(trace.findIndex(s => s.keys.includes('sprint')), trace.findLastIndex(s => s.keys.includes('forward'))).filter(s => !s.keys.includes('forward')).length;

test('a look at a cow beside a straight way: begun once, finished, W never let go', async () => {
    for (const [seed, x, z] of [[1, 2.5, 20], [2, -1.5, 21], [3, 4.5, 21], [4, -3.5, 20]]) {
        const { result, looks, body } = await play(flat(), { seed, entities: [cow(x, z)], params: LOOK });
        assert.equal(result.status, 'done', result.message);
        assert.deepEqual([looks.begun, looks.finished], [1, 1], `cow at ${x}: ${result.message}`);
        assert.match(result.message, /You looked at cow/);
        assert.equal(released(body), 0);
        const begin = looksOf(body)[0].tick;
        const end = body.sent.find(({ tick, op }) => op === 'aimAlong' && tick > begin).tick;
        assert.ok(end - begin <= 20, `the look took ${end - begin} states`);
        assert.ok(Math.max(...body.trace.slice(begin, end + 15).map(s => Math.abs(s.x - body.trace[begin].x))) < 0.9);
        assert.ok(Math.min(...body.trace.slice(begin, end + 15).map(s => s.moved * 20)) > 5);
    }
});

test('without watch nothing is lent, and nothing aims at a cow', async () => {
    const { result, looks, body } = await play(flat(), { entities: [cow(3.5, 20)], params: { ...LOOK, watch: undefined } });
    assert.equal(result.status, 'done');
    assert.equal(looks, undefined);
    assert.equal(looksOf(body).length, 0);
});

const bridge = (from, to) => new SimWorld((x, z) => z < 6 || z > 34 || x >= from && x <= to ? 63 : 30);
const lava = () => {
    const world = flat();
    world.fill(1, 63, 4, 1, 63, 38, 'lava');
    return world;
};
for (const [where, world] of [['a bridge one wide', bridge(0, 0)], ['a bridge two wide', bridge(0, 1)], ['a path beside lava', lava()]]) {
    test(`on ${where} no look begins`, async () => {
        const { result, looks, body } = await play(world, { entities: [cow(-2.5, 20)], params: LOOK });
        assert.equal(result.status, 'done', result.message);
        assert.equal(looks.begun, 0);
        assert.equal(looksOf(body).length, 0);
        assert.match(result.message, /did not get to look at cow.*: the ground beside the way/);
    });
}

test('never at an enderman, nor past the face of one', async () => {
    for (const [entities, watch] of [[[{ ...cow(3.5, 20), type: 'enderman', height: 2.9 }], { entity_type: 'enderman' }],
        [[cow(3.5, 20), { id: 8, type: 'enderman', x: 5, y: 64, z: 24, height: 2.9 }], { entity_type: 'cow' }]]) {
        const { looks, body } = await play(flat(), { entities, params: { ...LOOK, watch } });
        assert.equal(looks.begun, 0);
        assert.equal(looksOf(body).length, 0);
    }
});

test('the owner stops it at any moment of the look: nothing more is sent, and a resume does not look again', async () => {
    for (let i = 0; i < 20; i++) {
        let stopped_at = null, resumed = null;
        const { runner, body, result } = await play(flat(), {
            seed: i + 1, entities: [cow(3.5, 20)], params: LOOK,
            on_tick(body) {
                const begin = looksOf(body)[0]?.tick;
                if (begin === undefined || stopped_at !== null || body.ticks < begin + i) return;
                stopped_at = body.ticks;
                body.owner();
                resumed = runnerOf(body).resume(); // at once
            },
        });
        assert.equal(result.status, 'interrupted');
        body.running = true;
        body._run().catch(() => {});
        const again = await resumed;
        body.stop();
        assert.equal(again.status, 'done', again.message);
        assert.ok(looksOf(body).every(({ tick }) => tick <= stopped_at), 'an old look came back');
        assert.equal(runner.current, null);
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

test('outside agents can ask for a look by the same names as for a target', () => {
    const { inputSchema } = TOOLS.find(({ name }) => name === 'goTo');
    assert.deepEqual(Object.keys(inputSchema.properties.watch.properties), Object.keys(inputSchema.properties.target.properties));
    assert.deepEqual(inputSchema.required, ['target']);
});
