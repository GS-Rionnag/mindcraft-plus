import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SimWorld } from './helpers/sim_body.js';
import { cave, hall, random, roofed } from './helpers/flooded.js';
import { go, least, oldAir } from './helpers/travel.js';

test('comes out alive from random flooded caves and lakes under a roof', async () => {
    for (const [make, seeds] of [[cave, [5, 6, 25, 30, 605]], [roofed, [5, 9]], [hall, [2, 7]]]) for (const seed of seeds) {
        const { world, start, goal } = make(seed);
        const { trace, end, reason } = await go(world, goal, { start, radius: 1, states: 6000 });
        assert.ok(Math.min(...trace.map(({ health }) => health)) === 20 && end.air > 200, `${make.name} ${seed}: health ${end.health}, air ${end.air}, ${reason}`);
    }
});

test('back out of a flooded room through an opening two blocks high', async () => {
    const world = new SimWorld();
    world.fill(-2, 54, 4, 2, 63, 7, 'water');
    world.fill(0, 54, 8, 0, 55, 11, 'water');
    world.fill(-2, 54, 12, 2, 57, 16, 'water');
    const { trace, end } = await go(world, [1, 54, 13], { radius: 1 });
    assert.ok(trace.some(({ z }) => z > 12), 'it went in');
    assert.ok(least(trace) > 0 && end.on_ground);
});

test('under a roof it does not swim for air that was there before the water', async () => {
    const world = new SimWorld();
    world.fill(-1, 57, 3, 1, 63, 5, 'water');
    world.fill(0, 57, 6, 0, 58, 7, 'water');
    world.fill(-11, 57, 8, 11, 58, 30, 'water');
    for (const x of [0.5, 0.2, 0.8, -0.4]) {
        const { trace, end } = await go(world, [3, 57, 13], { radius: 1, start: { x, z: 0.5 }, before: oldAir, states: 3000 });
        assert.ok(trace.some(({ z }) => z > 12), 'it went in');
        assert.ok(least(trace) > 0 && end.on_ground, `least air ${least(trace)}`);
    }
});

test('short of air it takes the way out it knows, rather than look for air at a roof it has not seen', async () => {
    const { world } = hall(1);
    for (const [x, z, air] of [[2.5, 16.5, 170], [-3.5, 14.5, 160], [4.5, 15.5, 170]]) {
        const before = (body) => {
            body.air = air;
            const types = [], cells = [];
            for (let bx = -12; bx <= 12; bx++) for (let y = 56; y <= 65; y++) for (let bz = 2; bz <= 31; bz++) if (y !== 59 || bz < 8) cells.push(types.push(world.kind(bx, y, bz).seen) - 1, bx, y, bz);
            body.memory.learn({ world: 'sim', dimension: 'overworld', types, cells });
        };
        const { trace, end } = await go(world, [Math.floor(x), 57, Math.floor(z)], { radius: 1, start: { x, y: 57.2, z }, before });
        assert.ok(least(trace) > 0 && end.on_ground, `from ${x} ${z}: least air ${least(trace)}`);
    }
});

test('under ice it swims to the hole it knows, though the lake is wide and deep', async () => {
    const world = new SimWorld();
    world.fill(-24, 48, -24, 24, 62, 24, 'water');
    world.fill(12, 63, -1, 14, 63, 1, 'water');
    const before = (body) => {
        const types = [], cells = [];
        for (let x = -24; x <= 24; x++) for (let y = 47; y <= 65; y++) for (let z = -24; z <= 24; z++) cells.push(types.push(world.kind(x, y, z).seen) - 1, x, y, z);
        body.memory.learn({ world: 'sim', dimension: 'overworld', types, cells });
    };
    const { trace, end } = await go(world, [13, 64, 4], { start: { y: 56 }, before });
    assert.ok(end.on_ground && end.y > 63.9 && least(trace) > 0, `at ${end.x} ${end.y} ${end.z}`);
});
