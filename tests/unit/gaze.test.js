import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gaze } from '../client/lib/gaze.js';
import { SWORD, among, at, attack, mockTime } from './helpers/among.js';
import { SimWorld } from './helpers/sim_body.js';

mockTime();

/** A slope with a step in every second block, down which a zombie comes. */
function slope() {
    const world = new SimWorld();
    for (let i = 0; i < 4; i++) world.fill(-8, 64 + i, 3 + 2 * i, 8, 64 + i, 16, 'stone');
    return world;
}

/** The fight, with the enemies in view in each state. */
async function watched(mobs, kind, world) {
    const trace = [];
    const { body, log } = await among(mobs, attack(kind), { items: SWORD, world, on_tick: sim => {
        const { state } = sim;
        if (!state) return;
        const foes = sim.memory.entities.filter(({ dying, seen_at }) => !dying && Date.now() - seen_at < 300).map(({ id, x, y, z, height }) => ({ id, x, y, z, height: height ?? 1.95 }));
        trace.push({ ...state, foes });
    } });
    return { ...gaze(trace), body, log };
}

test('while a zombie comes down a slope it waits, with its eyes on it', async () => {
    for (const x of [-2, 0.5, 3]) {
        const { share, away, body, log } = await watched([at('zombie', x, 11.5, { y: 68 })], 'zombie', slope());
        assert.match(log, /You killed 1 zombie/);
        assert.ok(share > 0.75, `on it for ${(share * 100).toFixed(0)}% from ${x}`);
        assert.ok(away <= 1, `turned away ${away} times`);
        assert.ok(body.health > 10);
    }
});

test('a creeper that comes from the side is not waited for until it blows up', async () => {
    for (const x of [-3, 4]) {
        const { share, body, log } = await watched([at('creeper', x, 9.5)], 'creeper');
        assert.match(log, /You killed 1 creeper/, `from ${x}`);
        assert.equal(body.health, 20);
        assert.ok(share > 0.75, `on it for ${(share * 100).toFixed(0)}% from ${x}`);
    }
});

test('a view that wanders off a zombie that comes is noticed by the measure, and a hop of the zombie is not', () => {
    const state = (yaw, y = 64) => ({ x: 0, y: 64, z: 0, eye: 65.6, yaw, pitch: 5, hurt: { count: 0 }, foes: [{ id: 1, x: 0, y, z: 6, height: 1.95 }] });
    const still = Array.from({ length: 60 }, (_, i) => state(3, i % 20 < 6 ? 65 : 64));
    assert.deepEqual(gaze(still), { share: 1, away: 0, states: 48 });
    const wanders = Array.from({ length: 60 }, (_, i) => state(i % 20 < 10 ? 0 : 60));
    const { share, away } = gaze(wanders);
    assert.ok(share < 0.6 && away >= 2, `${share} ${away}`);
});
