import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { calmWalk, getReady } from '../../src/body/calm/calm_walk.js';
import { travel } from '../../src/body/skills/travel.js';
import { WorldMemory } from '../../src/body/memory.js';
import { SimBody, SimWorld } from './helpers/sim_body.js';

// The thread thinks in real time, so the body has to live in real time too.
before(() => {
    getReady();
    return sleep(3000);
});

async function going(world, goal, go, { check = () => {}, ...start } = {}) {
    const body = new SimBody(world, start);
    body.tick_ms = 47;
    body.calm = true;
    const walks = [];
    body.on('calm', walk => walks.push(walk));
    await body.takeControl();
    const ctx = { body, check, nextState: () => Promise.resolve().then(() => check(body)).then(() => body.nextState()) };
    try {
        return { result: await go(ctx, () => ({ radius: 0.6, ...goal })), body, walks };
    } finally {
        body.stop();
    }
}

test('the calm walk goes round a wall and stands at the goal, and no key waits for a thought', async () => {
    const world = new SimWorld();
    world.fill(-6, 64, 8, 3, 66, 8, 'stone');
    const { result, body, walks } = await going(world, { x: 0.5, y: 64, z: 18.5 }, travel);
    assert.equal(result.reason, null);
    assert.ok(Math.hypot(body.state.x - 0.5, body.state.z - 18.5) < 1);
    assert.equal(walks.length, 1);
    assert.ok(walks[0].there, walks[0].why);
    assert.deepEqual(body.keys, []);
    const sprinted = body.trace.filter(tick => tick.keys.includes('sprint')).length;
    assert.ok(sprinted > 40, `${sprinted} ticks with sprint`);
    assert.ok(walks[0].thinking.ticks > 60);
});

test('at water the walker takes over, and gives back on the other side', async () => {
    const world = new SimWorld();
    world.fill(-20, 61, 8, 20, 63, 11, 'water');
    const { result, body, walks } = await going(world, { x: 0.5, y: 64, z: 30.5 }, travel);
    assert.equal(result.reason, null);
    assert.ok(Math.hypot(body.state.x - 0.5, body.state.z - 30.5) < 1);
    assert.ok(walks.length >= 2 && walks.at(-1).there, JSON.stringify(walks));
});

test('it ends with the task, and lets go of the keys', async () => {
    let states = 0;
    const stopped = new Error('stopped');
    const world = new SimWorld();
    await assert.rejects(going(world, { x: 0.5, y: 64, z: 60.5 }, calmWalk, { check: () => { if (++states > 60) throw stopped; } }), stopped);
});

test('a box of memory holds what was seen, by its own numbers', () => {
    const memory = new WorldMemory();
    memory.enter('w', 'overworld');
    memory.learn({ world: 'w', dimension: 'overworld', types: [{ name: 'stone', top: 1 }, { name: 'air' }], cells: [0, -1, 63, 17, 1, 5, 70, -20] });
    const low = { x: -3, y: 60, z: -22 }, size = { width: 10, height: 12, length: 44 };
    const cells = memory.box(low, size, kind => kind.name === 'stone' ? 1 : 0, 9), at = (x, y, z) => cells[((y - low.y) * size.length + z - low.z) * size.width + x - low.x];
    assert.equal(at(-1, 63, 17), 1);
    assert.equal(at(5, 70, -20), 0);
    assert.equal(cells.filter(cell => cell !== 9).length, 2);
});
