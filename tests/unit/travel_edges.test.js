import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Planning } from '../../src/body/path/plan.js';
import { SimWorld } from './helpers/sim_body.js';
import { random } from './helpers/flooded.js';
import { pits } from './helpers/pits.js';
import { deepestFall, go, learnAll, longestHalt, near } from './helpers/travel.js';

test('up steps, down steps and off a ledge', async () => {
    const world = new SimWorld();
    for (let i = 0; i < 5; i++) world.fill(-1, 64, 5 + i, 1, 64 + i, 5 + i, 'stone');
    world.fill(-1, 64, 10, 1, 68, 14, 'stone');
    near(await go(world, [0, 69, 13]), [0, 69, 13]);
    near(await go(world, [0, 64, 0], { start: { z: 13.5, y: 69, yaw: 180 } }), [0, 64, 0]);
    world.fill(-1, 64, 15, 1, 65, 15, 'stone');
    near(await go(world, [0, 66, 15], { start: { z: 12.5, y: 69 } }), [0, 66, 15]);
});

test('not into a deep hole beside its feet that it has not looked into', async () => {
    let falls = 0;
    // with its middle over the hole already it has to know the block beside it, or cannot tell which of the two holds it
    const before = ({ memory }) => memory.learn({ world: 'sim', dimension: 'overworld', types: [{ name: 'grass_block', bottom: 0, top: 1 }], cells: [0, 0, 63, 0] });
    for (const x of [0.62, 0.7, 0.78, 0.86, 0.94, 1.02, 1.1, 1.18]) {
        for (const yaw of [-90, 0, 90, 180]) {
            const world = new SimWorld();
            world.fill(1, 56, 0, 1, 63, 0, 'air');
            const result = await go(world, [5, 64, 0], { start: { x, yaw }, before: x > 1 ? before : undefined });
            if (Math.min(...result.trace.map(({ y }) => y)) < 63) falls++;
            else near(result, [5, 64, 0]);
        }
    }
    assert.equal(falls, 0);
});

test('sets off over level ground without a crouch, though it has not seen what is under its feet', async () => {
    let crouched = 0;
    for (const x of [0.2, 0.5, 0.75]) for (const z of [0.3, 0.8]) for (const yaw of [-170, -60, 45, 130]) {
        const { trace } = await go(new SimWorld(), [9, 64, 6], { start: { x, z, yaw } });
        if (trace.some(({ keys }) => keys.includes('sneak'))) crouched++;
    }
    assert.equal(crouched, 0);
});

test('sets off from ground under its feet that it has not seen', async () => {
    const slabs = new SimWorld();
    slabs.fill(-12, 64, -12, 12, 64, 12, 'smooth_stone_slab type=bottom');
    for (const yaw of [-90, 90]) near(await go(slabs, [8, 64.5, 0], { start: { y: 64.5, yaw } }), [8, 64.5, 0]);
    // landed with its middle past the edge of the block that holds it, over air that it saw
    const ledge = new SimWorld((x) => x < 1 ? 63 : 62);
    const before = ({ memory }) => memory.learn({ world: 'sim', dimension: 'overworld', types: [{ name: 'air' }], cells: [0, 1, 63, 0] });
    for (const yaw of [-90, 90]) near(await go(ledge, [6, 63, 0], { start: { x: 1.2, yaw }, before }), [6, 63, 0]);
    // at a corner more than one could hold it, which only a look at its feet tells
    const corner = new SimWorld((x, z) => x < 1 || z < 1 ? 63 : 62);
    const over = ({ memory }) => memory.learn({ world: 'sim', dimension: 'overworld', types: [{ name: 'air' }], cells: [0, 1, 63, 1] });
    near(await go(corner, [6, 63, 6], { start: { x: 1.2, z: 1.2 }, before: over }), [6, 63, 6]);
});

test('up steps a block wide with nothing beside them, from any side', async () => {
    const world = new SimWorld();
    for (let i = 0; i < 6; i++) world.fill(0, 64, 4 + i, 0, 64 + i, 4 + i, 'stone');
    world.fill(0, 64, 10, 0, 69, 14, 'stone');
    for (const [x, z, yaw] of [[6.499, 0.585, 56.8], [-4.693, -2.505, 2.1], [-5.212, -1.337, -73.8], [4.12, 2.5, -110.5], [6.072, -1.726, -56.1], [6.5, 0.469, 97], [-3.98, -3.492, -108.2], [-5.5, 0.444, 20.7]]) {
        const result = await go(world, [0, 70, 12], { start: { x, z, yaw } });
        near(result, [0, 70, 12]);
        let top = 0;
        for (const { y, on_ground } of result.trace) {
            assert.ok(y > top - 1.3, `fell from ${top} to ${y}, begun at ${x} ${z}`);
            if (on_ground) top = Math.max(top, y);
        }
    }
});

test('round the corner of steps a block wide, high over the ground', async () => {
    // from these places it used to come down beside the corner or past it
    for (const [side, x, z, yaw, known] of [[-1, -2.148, -1.406, 21.8], [-1, -1.838, 1.176, -132.9], [-1, 2.799, 0.945, 177.4],
        [1, 2.02, 0.542, -161.4], [1, -2.471, 0.902, 69.9], [-1, 2.807, 1.062, 138.7, true], [1, -2.114, 0.507, -127.3, true]]) {
        const world = new SimWorld();
        for (let i = 0; i < 5; i++) world.set(0, 64 + i, 4 + i, 'stone');
        world.set(0, 68, 9, 'stone');
        for (let i = 1; i < 5; i++) world.set(side * i, 68 + i, 9, 'stone');
        world.fill(side * 6 - 1, 72, 8, side * 6 + 1, 72, 10, 'stone');
        const before = (body) => { // it knows the way, and so runs
            const types = [], cells = [];
            for (let x = -8; x <= 8; x++) for (let y = 63; y <= 76; y++) for (let z = -1; z <= 12; z++) cells.push(types.push(world.kind(x, y, z).seen) - 1, x, y, z);
            if (known) body.memory.learn({ world: 'sim', dimension: 'overworld', types, cells });
        };
        const result = await go(world, [side * 6, 73, 9], { start: { x, z, yaw }, before });
        near(result, [side * 6, 73, 9]);
        let from = 64;
        for (const { y, on_ground } of result.trace) {
            if (on_ground) from = y;
            assert.ok(from - y < 2, `fell from ${from}, begun at ${x} ${z}`);
        }
    }
});

test('up steps a block wide that shift to the side after every second one', async () => {
    // it cut the corner, and the front of the step stopped it but not its way to the side
    for (const [steps, side, x, z, yaw, known] of [[5, -1, -1.192, -2.409, 148.687, true], [4, 1, 2.514, -1.418, 64, true], [5, -1, -1.591, -1.439, -139.249, true],
        [5, -1, -0.474, 1.535, -33.31, true], [6, 1, 2.162, 0.512, 106.503], [3, -1, -1.944, 0.491, -96.746]]) {
        const world = new SimWorld(() => 40);
        world.fill(-3, 63, -5, 3, 63, 3, 'stone');
        for (let i = 0; i < steps; i++) {
            const [sx, y, sz] = [side * i, 64 + 2 * i, 4 + 3 * i];
            for (const at of [[sx, y, sz], [sx, y + 1, sz + 1], [sx, y + 1, sz + 2], [sx + side, y + 1, sz + 2]]) world.set(...at, 'stone');
        }
        const [ex, ey, ez] = [side * steps, 64 + 2 * steps, 4 + 3 * steps];
        world.fill(ex - 1, ey - 1, ez, ex + 1, ey - 1, ez + 3, 'stone');
        const before = ({ memory }) => { if (known) learnAll(memory, world, [-12, 60, -5], [12, 80, 28]); };
        const { trace, reason } = await go(world, [ex, ey, ez + 2], { start: { x, z, yaw }, radius: 1, before });
        assert.equal(reason, null);
        assert.ok(deepestFall(trace) < 2, `fell, begun at ${x} ${z}`);
    }
});

test('notices a hole in a bridge that it knew without one', async () => {
    for (const side of [0, 1]) for (const [x, z] of [[0.5, 0.5], [0.3, 0.2], [0.7, -0.1], [0.4, -0.4]]) {
        const world = new SimWorld(() => 40);
        world.fill(-side, 63, -3, side, 63, 40, 'stone');
        const before = ({ memory }) => {
            learnAll(memory, world, [-3, 60, -4], [3, 66, 40]);
            world.fill(-side, 63, 20, side, 63, 20, 'air');
        };
        const { trace } = await go(world, [0, 64, 36], { start: { x, z }, before });
        assert.ok(Math.min(...trace.map(({ y }) => y)) > 63.5, `${2 * side + 1} wide, begun at ${x} ${z}: fell`);
    }
});

test('does not plan again for changes behind it', async () => {
    const world = new SimWorld(() => 40);
    world.fill(-1, 63, -3, 1, 63, 40, 'stone');
    const plans = async (behind) => {
        let count = 0, name = 'stone';
        const { advance } = Planning.prototype;
        const seen = new Set();
        Planning.prototype.advance = function (limits) {
            if (!seen.has(this)) count++;
            seen.add(this);
            return advance.call(this, limits);
        };
        try {
            const { reason } = await go(world, [0, 64, 36], { before: ({ memory }) => learnAll(memory, world, [-3, 60, -4], [3, 66, 40]), on_tick: ({ player, memory }) => {
                if (!behind || player.pos.z < 6) return;
                name = name === 'stone' ? 'dirt' : 'stone'; // the one or the other, every tick
                memory.learn({ world: 'sim', dimension: 'overworld', types: [{ name, bottom: 0, top: 1 }], cells: [0, 0, 63, Math.floor(player.pos.z) - behind] });
            } });
            assert.equal(reason, null);
        } finally {
            Planning.prototype.advance = advance;
        }
        return count;
    };
    const usual = await plans(0);
    assert.equal(await plans(3), usual);
    assert.ok(await plans(-3) > usual, 'but for those ahead it does');
});

test('does not fall into pits while it searches on hills', async () => {
    const { advance } = Planning.prototype;
    // as quick as it is in the game, but the same on every computer: a plan that takes long comes when it is elsewhere
    Planning.prototype.advance = function ({ ms }) {
        return advance.call(this, { max_nodes: ms * 80 });
    };
    try {
        for (const seed of [57, 48, 30]) {
            const { world, start, goal } = pits(seed);
            let trace;
            const before = (body) => { ({ trace } = body); };
            await go(world, goal, { start, radius: 1, states: 1100, before }).catch(() => {}); // it is still going then
            const fell = deepestFall(trace);
            assert.ok(fell < 3.4, `fell ${fell.toFixed(1)} on seed ${seed}`);
        }
    } finally {
        Planning.prototype.advance = advance;
    }
});

test('does not turn to and fro between pillars', async () => {
    let flips = 0, ticks = 0;
    for (const seed of [1, 7, 13, 25, 27, 30]) {
        const { next, between } = random(seed);
        const world = new SimWorld();
        for (let i = 0; i < 70; i++) {
            const x = between(-14, 14), z = between(3, 32);
            world.fill(x, 64, z, x, 64 + between(1, 3), z, 'stone');
        }
        const aims = [];
        const before = (body) => {
            const aim = body.aimAlong.bind(body);
            body.aimAlong = (yaw, pitch) => {
                aims.push([body.trace.length, yaw]);
                return aim(yaw, pitch);
            };
        };
        const { trace, reason } = await go(world, [0, 64, 36], { start: { yaw: next() * 360 - 180 }, radius: 1, before });
        assert.equal(reason, null);
        ticks += trace.length;
        for (let i = 2; i < aims.length; i++) {
            const [there, back] = [i - 1, i].map(at => ((aims[at][1] - aims[at - 1][1] + 180) % 360 + 360) % 360 - 180);
            if (aims[i][0] - aims[i - 2][0] <= 12 && there * back < 0 && Math.min(Math.abs(there), Math.abs(back)) > 8) flips++;
        }
    }
    assert.ok(flips <= 8, `aimed one way and back ${flips} times in ${(ticks / 20).toFixed(0)} s`);
});

for (const gap of [1, 2, 3]) {
    test(`over a gap of ${gap}, level and with a landing a block wide`, async () => {
        const world = new SimWorld(() => 40);
        world.fill(0, 63, -3, 0, 63, 3, 'stone');
        // the longest jump needs a block to run from
        world.fill(0, 63, 4 + gap, 0, 63, 4 + gap, 'stone');
        if (gap === 3) world.set(0, 63, 6 + gap, 'stone');
        if (gap === 3) world.set(0, 63, 5 + gap, 'stone');
        world.fill(0, 63, 5 + gap * 2, 0, 63, 12 + gap * 2, 'stone');
        near(await go(world, [0, 64, 10 + gap * 2]), [0, 64, 10 + gap * 2]);
    });
}

for (const [name, bottom, below] of [['a pit', 52, 'air'], ['lava', 62, 'lava']]) {
    test(`begun with its middle over the edge of ${name}`, async () => {
        const world = new SimWorld();
        world.fill(1, bottom, -3, 12, 63, 3, below);
        // x, z and yaw of the start, and where to. The block that holds it is out of view
        for (const [x, z, yaw, gx, gz] of [[1.13, -2.03, -51, 14, 0], [1.24, 0.12, 9, 14, 0], [1, -0.8, 68, 14, 0], [1.2, 2.24, 6, 4, 12], [1.24, -2.32, -113, 5, 12], [1, 2.46, -122, 8, 11]]) {
            const { trace, reason } = await go(world, [gx, 64, gz], { start: { x, z, yaw }, radius: 1 });
            assert.equal(reason, null);
            assert.ok(trace.every(({ y }) => y > 63.9), `went over the edge from ${x} ${z}`);
        }
    });
}

test('goes into a house from the side, through a door that was shut', async () => {
    // [side of the door, door along the wall, x, z, yaw]. The open door leaves only 0.8 blocks, so it has to go to the middle
    for (const [facing, along, x, z, yaw] of [['east', 0, -0.76, 12.37, 90], ['north', -2, 9.3, 11.2, 30], ['north', 1, -10.4, 7.8, 200], ['south', 2, -9.6, -10.1, 0], ['west', -1, 6.1, 13.2, 170]]) {
        const world = new SimWorld();
        world.fill(-5, 64, -5, 5, 67, 5, 'oak_planks');
        world.fill(-4, 64, -4, 4, 66, 4, 'air');
        const at = { north: [along, 5], south: [along, -5], west: [5, along], east: [-5, along] }[facing];
        for (const [y, half] of [[64, 'lower'], [65, 'upper']]) world.set(at[0], y, at[1], `oak_door half=${half} facing=${facing} open=false`);
        const { reason, trace } = await go(world, [-2, 64, -1], { start: { x, z, yaw }, radius: 1 });
        assert.equal(reason, null, `from ${x} ${z}`);
        assert.ok(longestHalt(trace) < 40, `stood ${longestHalt(trace)} ticks, from ${x} ${z}`);
    }
});

test('begun beside open stairs, held by the lower half of one', async () => {
    const world = new SimWorld();
    for (let i = 0; i < 10; i++) world.set(0, 64 + i, i, 'oak_stairs half=bottom facing=south');
    world.fill(-1, 73, 10, 1, 73, 13, 'stone');
    const before = ({ memory }) => learnAll(memory, world, [-4, 62, -6], [4, 77, 16]);
    for (const x of [-0.16, 1.24]) for (const [yaw, to] of [[90, [0, 74, 12]], [0, [0, 64, -5]]]) {
        const { trace, reason } = await go(world, to, { start: { x, y: 70.5, z: 6.12, yaw }, radius: 1, before });
        assert.equal(reason, null);
        assert.ok(deepestFall(trace) < 2, `fell from ${x}`);
        assert.ok(trace.filter(({ keys }) => keys.includes('sneak')).length < 30);
    }
});

test('walks off a block that burns, begun in the middle of it', async () => {
    const world = new SimWorld();
    world.set(0, 63, 0, 'magma_block');
    const before = ({ memory }) => learnAll(memory, world, [-1, 62, -1], [1, 65, 1]);
    for (const x of [0.5, 0.9]) near(await go(world, [8, 64, 5], { start: { x }, before }), [8, 64, 5]);
});

test('comes at steps in the air at an angle, without running along their side or on over them', async () => {
    for (const [side, x, z, yaw] of [[-1, 3.245, -1.636, 303.4], [-1, 3.366, -1.068, 172.6], [1, -1.272, -0.477, 331.9], [1, -1.168, -0.64, 43.3]]) {
        const world = new SimWorld(() => 40);
        world.fill(-3, 63, -3, 3, 63, 3, 'stone');
        for (let i = 0; i < 6; i++) world.set(2 * side, 64 + i, 4 + i, 'stone');
        world.fill(2 * side - 1, 69, 10, 2 * side + 1, 69, 14, 'stone');
        const before = ({ memory }) => learnAll(memory, world, [-9, 60, -4], [9, 76, 16]);
        near(await go(world, [2 * side, 70, 13], { start: { x, z, yaw }, before }), [2 * side, 70, 13]);
    }
});

test('from the edge of leaves with a vine over them it goes back onto them, and not into the drop or the lava below', async () => {
    for (const lava of [false, true]) for (const [yaw, z] of [[-90, 0.5], [-90, 0.2], [0, 0.2], [90, 0.5]]) for (const x of [1.04, 1.16, 1.28]) {
        const world = new SimWorld(() => lava ? 60 : 40);
        if (lava) world.fill(-8, 61, -8, 8, 61, 8, 'lava');
        world.fill(-6, 63, -1, 0, 63, 1, 'oak_leaves');
        world.set(0, 64, 0, 'vine');
        world.set(0, 63, 1, 'air');
        world.set(0, 63, -1, 'air');
        const before = ({ memory }) => learnAll(memory, world, [-10, 38, -10], [10, 70, 10]);
        let lowest = 64;
        // it moved to the middle of its column first, where nothing is under it
        const { reason } = await go(world, [-5, 64, 0], { start: { x, z, yaw, pitch: 40 }, states: 300, before, on_tick: ({ player }) => { lowest = Math.min(lowest, player.pos.y); } });
        assert.ok(lowest > 63.9, `came down to ${lowest}, begun at ${x} ${z}, lava: ${lava}`);
        assert.equal(reason, null);
    }
});

test('goes on from a corner that it slid into, though the middle of the block is close', async () => {
    for (const [x, z, yaw] of [[5.523, 0.42, 82], [2.633, 0.884, 43]]) {
        const world = new SimWorld(() => 50);
        world.fill(1, 51, 0, 7, 65, 4, 'stone'); // it comes from here, down two blocks, with walls before it and on its right
        world.fill(1, 66, -1, 7, 69, -1, 'stone');
        world.fill(-3, 51, -3, -1, 67, 8, 'stone');
        world.fill(0, 51, -3, 0, 67, -1, 'stone');
        world.fill(0, 51, 0, 0, 63, 0, 'stone');
        world.fill(1, 64, 1, 1, 69, 6, 'stone');
        world.fill(0, 63, 2, 0, 63, 6, 'stone'); // and jumps on over a gap
        let slid = false;
        const on_tick = ({ player }) => {
            const { pos, vel } = player;
            if (!slid && !player.onGround && pos.y > 64 && pos.y < 65.3 && pos.x < 1 && pos.z < 1) {
                pos.x = pos.z = 0.3;
                vel.x = vel.z = 0;
            }
            if (player.onGround && pos.y < 64.01) slid = true;
        };
        const result = await go(world, [0, 64, 5], { start: { x, y: 66, z, yaw, pitch: 20 }, before: ({ memory }) => learnAll(memory, world, [-9, 50, -9], [9, 68, 9]), on_tick });
        near(result, [0, 64, 5]);
        assert.ok(slid);
        assert.ok(result.trace.length < 85, `took ${result.trace.length} ticks`);
    }
});

test('out to the edge for a look down, it holds on there while it thinks', async () => {
    for (const down of [1, 2]) for (const yaw of [0, 120]) {
        const world = new SimWorld(() => 40);
        world.fill(-4, 63, -4, 0, 63, 4, 'stone');
        for (let i = 1; i < 8; i++) world.fill(-2, 63 - i, 4 + i, 0, 63 - i, 4 + i, 'stone');
        world.fill(1, 64 - 8 * down, -4, 9, 64 - 8 * down, 4, 'stone');
        // it let go of sneak where no speed was left, with only the rim of the block under it, and slid off
        const { trace } = await go(world, [7, 65 - 8 * down, 0], { start: { x: 1.27, z: 0.8, yaw } });
        assert.ok(deepestFall(trace) < 4, `fell ${deepestFall(trace)}, facing ${yaw}`);
    }
});

test('out of lava one block deep without taking care at its edges', async () => {
    for (const [wide, x, yaw, known] of [[1, 1.5, -90, true], [1, 1.5, -90, false], [1, 1.5, 30, false], [2, 2.5, -90, true], [2, 1.5, 180, false]]) {
        const world = new SimWorld(() => 62);
        world.fill(-8, 63, -8, 10, 63, 8, 'smooth_stone_slab');
        world.fill(1, 63, 0, wide, 63, 2, 'lava');
        let burns = 0;
        await go(world, [6, 63.5, 5], { start: { x, y: 63, z: 1.5, yaw }, radius: 1,
            before: ({ memory }) => known && learnAll(memory, world, [-8, 60, -8], [10, 67, 8]),
            on_tick: (body) => { if (body.player.isInLava && burns++ % 10 === 0) body.health -= 4; } });
        assert.ok(burns < 45, `${burns} ticks in lava`); // of 50 it dies
    }
});

test('goes down the slope and not out onto the crowns of trees that are level with it', async () => {
    // the ground falls away by a block every two, and leaves go on level from its top, as far as another tree that leads down nowhere
    const world = new SimWorld((x, z) => Math.max(53, 63 - Math.max(0, Math.floor((z - 4) / 2))));
    world.fill(-3, 63, 5, 3, 63, 22, 'oak_leaves');
    const { trace, end } = await go(world, [0, 54, 32]);
    assert.ok(Math.hypot(end.x - 0.5, end.z - 32.5) < 1, `ended at ${end.x} ${end.y} ${end.z}`);
    assert.ok(deepestFall(trace) <= 3.1);
    assert.ok(trace.filter(({ y, z }) => z > 8 && y > 63.5).length < 5, 'on the leaves');
});
