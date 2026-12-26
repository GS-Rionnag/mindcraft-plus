import { test } from 'node:test';
import assert from 'node:assert/strict';
import { travel } from '../../src/body/skills/travel.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { goTo } from '../../src/body/skills/walk.js';
import { SimBody, SimWorld } from './helpers/sim_body.js';
import { go, learnAll, least, near, oldAir, wait, withRunner } from './helpers/travel.js';

test('through water and out of it', async () => {
    const world = new SimWorld();
    world.fill(-20, 60, 5, 20, 63, 14, 'water');
    near(await go(world, [0, 64, 18]), [0, 64, 18]);
});

test('does not end under water in a deep pond, when it finds no way', async () => {
    const world = new SimWorld();
    world.fill(-5, 54, 4, 5, 63, 14, 'water');
    // walled in, so that the last place left to look is down there
    for (const [x1, z1, x2, z2] of [[-7, -3, 7, -3], [-7, 17, 7, 17], [-7, -3, -7, 17], [7, -3, 7, 17]]) world.fill(x1, 64, z1, x2, 67, z2, 'stone');
    const { reason, end } = await go(world, [0, 76, 9], { radius: 1, states: 3000 });
    assert.ok(reason);
    assert.equal(end.health, 20);
    assert.ok(!end.in_water && end.on_ground && end.y > 63.9, `ended at ${end.x} ${end.y} ${end.z}`);
});

test('from a place on the ground of a pond it comes up again, and out onto the land', async () => {
    const world = new SimWorld();
    world.fill(-5, 54, 4, 5, 63, 14, 'water');
    const { reason, water, end } = await go(world, [0, 54, 7]);
    assert.equal(reason, null);
    assert.equal(water, 'land');
    assert.ok(end.on_ground && end.y > 63.9 && end.health === 20);
});

test('far from land it stays afloat, and does not sink when the task is over', async () => {
    const world = new SimWorld();
    world.fill(-60, 40, -60, 60, 63, 60, 'water');
    const { reason, water, body } = await go(world, [0, 63, 5], { radius: 1, start: { y: 63 } });
    assert.equal(reason, null);
    assert.equal(water, 'afloat');
    wait(body, 600);
    assert.ok(body.state.air > 250 && body.state.health === 20 && body.state.y > 62);
});

test('does not say it is on land when that is gone by the time it gets there', async () => {
    const world = new SimWorld();
    world.fill(-60, 40, -60, 60, 63, 60, 'water');
    world.fill(-3, 62, 12, 3, 62, 16, 'stone'); // in water so low that one stands in it
    const on_tick = ({ player }) => { if (player.pos.z > 10.5) world.fill(-3, 62, 12, 3, 62, 16, 'water'); };
    const { water, end } = await go(world, [0, 63, 5], { radius: 1, start: { y: 63 }, on_tick });
    assert.ok(!end.on_ground);
    assert.equal(water, 'afloat');
});

test('between tasks it swims on in deep water, and a stop lets go of every key', async () => {
    const world = new SimWorld();
    world.fill(-60, 40, -60, 60, 63, 60, 'water');
    const body = new SimBody(world, { y: 62.5 });
    const held = [];
    const { hold } = body;
    body.hold = (keys) => { held.push(keys.join()); return hold.call(body, keys); };
    const runner = new TaskRunner(body, { nothing: { run: ctx => ctx.nextState() }, swim: { run: ctx => travel(ctx, () => ({ x: 40, y: 62, z: 0, radius: 1 })) } });
    try {
        for (let i = 0; i < 5; i++) await body.nextState();
        await runner.run('nothing');
        assert.equal(held.at(-1), 'jump');
        const swim = runner.run('swim');
        for (let i = 0; i < 60; i++) await body.nextState();
        assert.ok(body.state.in_water && held.at(-1) !== '');
        const count = held.length;
        runner.stop('command');
        assert.equal((await swim).status, 'interrupted');
        assert.deepEqual(held.slice(count).filter(keys => keys), []);
        assert.equal(body.has_control, false);
    } finally {
        body.stop();
    }
});

test('goes back for air in time when something holds it up in a flooded tunnel', async () => {
    const world = new SimWorld();
    world.fill(-1, 58, 5, 1, 63, 7, 'water');
    world.fill(0, 58, 8, 0, 59, 22, 'water');
    // it has been there before
    const before = (body) => {
        const types = [], cells = [];
        for (let x = -2; x <= 2; x++) for (let y = 57; y <= 66; y++) for (let z = 4; z <= 23; z++) cells.push(types.push(world.kind(x, y, z).seen) - 1, x, y, z);
        body.memory.learn({ world: 'sim', dimension: 'overworld', types, cells });
    };
    let caught = false, free = false;
    const on_tick = (body) => {
        const { pos, vel } = body.player;
        caught ||= pos.z > 13 && pos.y < 60;
        free ||= body.air < 170;
        if (!caught || free) return;
        pos.z = 13;
        vel.set(0, 0, 0);
    };
    const { trace, end } = await go(world, [0, 58, 22], { states: 3000, on_tick, before });
    assert.ok(caught, 'it went into the tunnel');
    assert.ok(least(trace) > 0 && end.health === 20, `air ${least(trace)}, health ${end.health}`);
    assert.ok(end.on_ground && !end.in_water);
});

test('under water with no way up it says so at once, and goes on trying to rise', async () => {
    const world = new SimWorld();
    world.fill(-2, 50, -2, 2, 54, 2, 'water');
    const { reason, water, end, body } = await go(world, [0, 64, 14], { start: { y: 50 } });
    assert.match(reason, /under water and know no way up to air/);
    assert.equal(water, 'no air');
    assert.ok(end.air > 100, `${end.air}`); // while there is time to do something else
    assert.deepEqual(body.keys, ['jump']);
});

test('sets off in deep water also from just under the edge of a block', async () => {
    const world = new SimWorld();
    world.fill(-5, 44, -5, 5, 63, 5, 'water');
    const on_tick = ({ player, trace, state }) => {
        if (trace.length > 5) return;
        state.y = 54.995;
        player.pos.y = 54.995;
        player.vel.set(0, 0, 0);
    };
    near(await go(world, [0, 64, 8], { start: { y: 54.995, pitch: -60 }, on_tick }), [0, 64, 8]);
});

test('it swims on where it remembers air', async () => {
    const world = new SimWorld();
    world.fill(-8, 55, -4, 8, 63, 7, 'water');
    for (const y of [57.3, 60.95]) {
        const { reason } = await go(world, [0, 64, 10], { start: { y }, before: oldAir, states: 2000 });
        assert.equal(reason, null);
    }
});

test('with little air left it goes straight up, though it knows air further away', async () => {
    const world = new SimWorld();
    world.fill(-20, 50, -20, 20, 63, 20, 'water');
    for (const yaw of [0, 90, 200]) {
        const { trace } = await go(world, [0, 64, 24], { start: { y: 50, yaw }, before: (body) => { body.air = 110; }, states: 4000 });
        assert.ok(least(trace) > 0, `yaw ${yaw}: ${least(trace)}`);
    }
});

test('wading is no swim, and it stays where it got to', async () => {
    for (const [wide, at, closeness, start] of [[10, [0, 62, 13], 3, { x: 0.4 }], [10, [3, 62, 13], 3, { x: 3.4 }],
        [11, [4, 62, 14], 2, { x: 0.617, z: 2.506, yaw: 128.9 }], [4, [4, 62, 7], 1, { x: 2.284, z: 1.24, yaw: 161.1 }],
        [15, [2, 62, 19], 2, { x: 2.569, z: 1.639, yaw: -143.7 }], [7, [1, 62, 7], 2, { x: -0.482, z: 1.57, yaw: -153.1 }]]) {
        const world = new SimWorld();
        world.fill(-25, 63, 5, 25, 63, 4 + wide, 'water');
        await withRunner(world, start, { goTo: { run: goTo } }, async ({ runner, body }) => {
            const { message } = await runner.run('goTo', { target: { block_loc: at }, closeness });
            assert.match(message, /^You walked to/);
            assert.ok(Math.hypot(body.state.x - at[0] - 0.5, body.state.z - at[2] - 0.5) < closeness + 0.3);
        });
    }
});

test('whenever it lets go in deep water it is kept afloat, and in low water it gives the controls back', async () => {
    const swim = { swim: { run: ctx => travel(ctx, () => ({ x: 0.5, y: 63, z: 9.5, radius: 1 })) } };
    const deep = new SimWorld();
    deep.fill(-60, 40, -60, 60, 63, 60, 'water');
    await withRunner(deep, { y: 63 }, swim, async ({ runner, body }) => {
        const driver = { name: 'someone' };
        await runner.run('swim', {}, driver);
        for (let i = 0; i < 40; i++) {
            for (let j = 0; j < i % 23; j++) await body.nextState();
            runner.driver = driver;
            runner.floating = false;
            await runner.release(driver);
            assert.ok(body.has_control && body.keys.includes('jump'), `release ${i}`);
        }
        for (let i = 0; i < 600; i++) await body.nextState();
        assert.ok(body.state.health === 20 && body.state.y > 62);
    });
    const low = new SimWorld();
    low.fill(-20, 63, 3, 20, 63, 30, 'water');
    for (let i = 0; i < 10; i++) await withRunner(low, {}, { wade: { run: ctx => travel(ctx, () => ({ x: 0.5, y: 63, z: 25.5, radius: 1 })) } }, async ({ runner, body }) => {
        const wade = runner.run('wade');
        while (body.trace.length < 60 + i) await body.nextState();
        runner.interrupt();
        await wade;
        await runner.release();
        for (let j = 0; j < 80 && body.has_control; j++) await body.nextState();
        assert.equal(body.has_control, false);
    });
});

test('let go while it walks off the bank it is kept afloat, and on land the controls go back', async () => {
    const world = new SimWorld();
    world.fill(-20, 62, 5, 20, 63, 30, 'water');
    const swim = { swim: { run: ctx => travel(ctx, () => ({ x: 0.5, y: 63, z: 20.5, radius: 1 })) } };
    for (let states = 14; states < 34; states++) await withRunner(world, {}, swim, async ({ runner, body }) => {
        const swims = runner.run('swim');
        while (body.trace.length < states) await body.nextState();
        runner.interrupt();
        await swims;
        await runner.release();
        for (let i = 0; i < 100; i++) await body.nextState();
        const { in_water, on_ground, z } = body.state;
        assert.equal(body.has_control, in_water, `let go after ${states} states: at z ${z}`);
        assert.ok(in_water || on_ground);
    });
});

test('under a roof it says how much air is left, and does not say that it keeps the player afloat', async () => {
    const world = new SimWorld();
    world.fill(-1, 57, 3, 1, 63, 5, 'water');
    world.fill(0, 57, 6, 0, 58, 22, 'water');
    const labels = [];
    await withRunner(world, {}, { swim: { run: ctx => travel(ctx, () => ({ x: 0.5, y: 57, z: 18.5, radius: 1 })) } }, async ({ runner, body }) => {
        const { hold } = body;
        body.hold = (keys, on, why) => { labels.push(why); return hold.call(body, keys); };
        const swims = runner.run('swim');
        while (body.state.z < 13) await body.nextState();
        runner.interrupt();
        await swims;
        await runner.release();
        const left = runner.airUnderRoof();
        assert.ok(left > 0 && left < 15, `${left} s`);
        assert.equal(labels.at(-1), `Under a roof, ${left} s of air: swim out!`);
        for (let i = 0; i < 45; i++) await body.nextState();
        assert.equal(labels.at(-1), `Under a roof, ${runner.airUnderRoof()} s of air: swim out!`);
        assert.ok(runner.airUnderRoof() < left && body.keys.join() === 'jump');
    });
});

test('begun under water without having seen anything, it does not swim against a wall until it drowns', async () => {
    const world = new SimWorld();
    world.fill(-1, 55, 4, 1, 63, 6, 'water');
    world.fill(0, 55, 7, 0, 56, 11, 'water');
    world.fill(-1, 55, 12, 1, 57, 15, 'water');
    for (const [x, z] of [[-0.5, 12.5], [0.5, 13.5], [1.5, 15.5]]) for (const yaw of [-120, -60, 0, 60, 120, 180]) {
        const { end } = await go(world, [0, 64, 0], { start: { x, y: 55, z, yaw }, radius: 1, states: 3000 });
        assert.ok(end.health > 0 && end.on_ground && end.y > 63, `from ${x} ${z} yaw ${yaw}: health ${end.health}, at ${end.x} ${end.y} ${end.z}`);
    }
});

test('swims on over a wide lake on a computer that thinks slowly', async () => {
    const world = new SimWorld();
    world.fill(-60, 56, 4, 60, 63, 90, 'water');
    const { now } = performance;
    let clock = now();
    performance.now = () => clock += 2;
    try {
        // 1240 states on average over fifteen starts, and up to 1530
        near(await go(world, [0, 64, 96], { start: { x: 0.5, y: 64, z: 0.5 }, states: 1700 }), [0, 64, 96]);
    } finally {
        performance.now = now;
    }
});

test('under a rock that hangs low over the water', async () => {
    // it pressed against the rock, which lifts a swimmer, and took bobbing up and down there for getting on: for ever
    const world = new SimWorld(() => 50);
    world.fill(-3, 50, -3, 14, 60, 3, 'stone');
    world.fill(-3, 56, 0, 14, 60, 0, 'air');
    world.fill(0, 50, 0, 10, 55, 0, 'water');
    world.fill(1, 58, 0, 3, 58, 0, 'stone');
    world.fill(4, 57, 0, 6, 60, 0, 'stone');
    const goal = [12, 56, 0];
    const before = ({ memory }) => learnAll(memory, world, [-3, 49, -3], [14, 61, 3]);
    for (const [x, y, z, yaw] of [[2.66, 55.74, 0.48, 13], [2.88, 55.73, 0.49, 270], [3.6, 55.21, 0.65, 81]]) {
        near(await go(world, goal, { start: { x, y, z, yaw }, states: 400, before }), goal);
    }
});

test('thrown past the bank as it comes out of the water, it walks to its place and does not hop round it', async () => {
    for (const [x, z] of [[0, 0.7], [0.6, 0.6], [-0.7, 0.3], [0.5, -0.2]]) {
        const world = new SimWorld();
        world.fill(-20, 60, 2, 20, 63, 6, 'water');
        let thrown = false, hops = 0;
        const result = await go(world, [0, 64, 7], { states: 300, on_tick({ player, keys }) {
            if (thrown && player.onGround && keys.includes('jump')) hops++;
            if (thrown || player.pos.z < 6.9 || player.isInWater) return;
            thrown = true;
            Object.assign(player.vel, { x, y: 0.35, z });
        } });
        assert.ok(thrown);
        assert.equal(hops, 0);
        near(result, [0, 64, 7]);
    }
});
