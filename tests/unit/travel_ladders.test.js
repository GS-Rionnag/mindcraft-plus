import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineOver } from '../../src/body/skills/ground.js';
import { SimWorld } from './helpers/sim_body.js';
import { go, learnAll, longestHalt, near } from './helpers/travel.js';

test('up a ladder and down again', async () => {
    const world = new SimWorld();
    world.fill(-1, 64, 6, 1, 69, 9, 'stone');
    world.fill(0, 64, 5, 0, 69, 5, 'ladder facing=north');
    const up = await go(world, [0, 70, 8]);
    near(up, [0, 70, 8]);
    assert.ok(longestHalt(up.trace) <= 10, `halted for ${longestHalt(up.trace)}`);
    near(await go(world, [0, 64, 0], { start: { y: 70, z: 8.5, yaw: 180 } }), [0, 64, 0]);
});

test('through a door', async () => {
    const world = new SimWorld();
    world.fill(-30, 64, 6, 30, 67, 6, 'stone');
    world.set(0, 64, 6, 'oak_door facing=south open=false half=lower');
    world.set(0, 65, 6, 'oak_door facing=south open=false half=upper');
    const result = await go(world, [0, 64, 10]);
    near(result, [0, 64, 10]);
    assert.equal(world.kind(0, 64, 6).seen.open, true);
    assert.ok(result.trace.every(({ x }) => Math.abs(x - 0.5) < 3), 'straight through');
    assert.ok(longestHalt(result.trace) <= 10, `halted for ${longestHalt(result.trace)}`);
});

test('past the corner of a flight of steps is no straight line up it', () => {
    const world = new SimWorld();
    for (let i = 0; i < 5; i++) world.fill(-1, 64, 5 + i, 1, 64 + i, 5 + i, 'stone');
    const seen = { get: (x, y, z) => world.kind(x, y, z).seen };
    // beside the second step, which is two up from here
    assert.match(lineOver(seen, { x: -1.3, y: 64, z: 6.3 }, { x: 0.5, z: 5.5 }).problem, /two steps up at once|in the way/);
    assert.deepEqual(lineOver(seen, { x: 0.5, y: 64, z: 3.5 }, { x: 0.5, z: 7.5 }).rises.length, 3, 'from the front it is');
});

test('up a ladder put where it had seen only air, which hides the wall it hangs on', async () => {
    const world = new SimWorld();
    world.fill(-2, 64, 6, 2, 69, 10, 'stone');
    world.fill(0, 64, 5, 0, 69, 5, 'ladder facing=north');
    const cells = [];
    for (let x = -4; x <= 4; x++) for (let z = 4; z <= 12; z++) for (let y = 64; y <= 72; y++) cells.push(0, x, y, z);
    const before = ({ memory }) => memory.learn({ world: 'sim', dimension: 'overworld', types: [{ name: 'air' }], cells });
    near(await go(world, [0, 70, 8], { start: { yaw: 180 }, before }), [0, 70, 8]);
});

test('no look at its feet when it sets off from the lower half of stairs that it sees', async () => {
    const world = new SimWorld();
    for (let i = 0; i < 6; i++) {
        world.fill(-1, 64, 4 + i, 1, 64 + i, 4 + i, 'stone');
        world.fill(-1, 64 + i, 4 + i, 1, 64 + i, 4 + i, 'oak_stairs facing=south half=bottom');
    }
    world.fill(-1, 64, 10, 1, 69, 16, 'stone');
    const lowest = ({ trace }) => Math.max(...trace.map(({ pitch }) => pitch));
    const seen = ({ memory }) => { // it has seen the flight
        const cells = [], types = [];
        for (let x = -1; x <= 1; x++) for (let z = 2; z <= 11; z++) for (let y = 63; y <= 71; y++) cells.push(types.push(world.kind(x, y, z).seen) - 1, x, y, z);
        memory.learn({ world: 'sim', dimension: 'overworld', types, cells });
    };
    for (const [to, yaw] of [[[0, 70, 14], 0], [[0, 64, 0], 180]]) {
        // the lower half of the third stair
        const result = await go(world, to, { start: { y: 66.5, z: 6.2, yaw, pitch: 20 }, before: seen });
        near(result, to);
        assert.ok(lowest(result) < 50, `looked down to ${lowest(result).toFixed(0)}`);
    }
});

test('over flights of stairs, planning again wherever it is on them', async () => {
    const world = new SimWorld();
    world.fill(-16, 64, 9, 16, 68, 11, 'stone');
    for (let i = 0; i < 5; i++) {
        for (const [z, facing] of [[4 + i, 'south'], [16 - i, 'north']]) {
            world.fill(-16, 64, z, 16, 64 + i, z, 'stone');
            world.fill(-16, 64 + i, z, 16, 64 + i, z, `oak_stairs facing=${facing} half=bottom`);
        }
    }
    for (const x of [-0.4, 0, 0.5, 0.9, 1.2, 1.4]) near(await go(world, [0, 64, 20], { start: { x } }), [0, 64, 20]);
    // on the lower half of a stair, with nothing seen yet
    for (const x of [0.5, 1.2]) near(await go(world, [0, 64, 20], { start: { x, y: 66.5, z: 6.2 } }), [0, 64, 20]);
});

test('on the lower half of stairs it is there when the planner takes it for there, half a block higher', async () => {
    const world = new SimWorld();
    for (let i = 0; i < 6; i++) {
        world.fill(-3, 64, 4 + i, 3, 64 + i, 4 + i, 'stone');
        world.fill(-3, 64 + i, 4 + i, 3, 64 + i, 4 + i, 'oak_stairs facing=south half=bottom');
    }
    for (const [up, radius] of [[1, 1.5], [2, 3]]) {
        const { reason, trace } = await go(world, [0, 65 + up, 4 + up], { start: { y: 64.5, z: 4.1 }, radius });
        assert.equal(reason, null);
        assert.ok(trace.length < 100, `${trace.length} ticks`);
    }
});

test('up stairs with open sides, also with its middle past the side', async () => {
    const world = new SimWorld();
    for (let i = 0; i < 6; i++) {
        world.fill(-1, 64, 4 + i, 0, 64 + i, 4 + i, 'stone');
        world.fill(-1, 64 + i, 4 + i, 0, 64 + i, 4 + i, 'oak_stairs facing=south half=bottom');
    }
    world.fill(-1, 64, 10, 0, 69, 14, 'stone');
    for (const x of [1.05, 1.15, 1.25]) near(await go(world, [0, 70, 12], { start: { x, y: 66.5, z: 6.1 }, before: ({ memory }) => {
        const cells = [], types = []; // it has seen the flight
        for (let bx = -2; bx <= 2; bx++) for (let z = 3; z <= 11; z++) for (let y = 63; y <= 71; y++) cells.push(types.push(world.kind(bx, y, z).seen) - 1, bx, y, z);
        memory.learn({ world: 'sim', dimension: 'overworld', types, cells });
    } }), [0, 70, 12]);
});

test('onto a ladder of which it has seen only the top', async () => {
    const world = new SimWorld();
    world.fill(-3, 64, -6, 3, 69, 3, 'stone');
    world.fill(0, 64, 4, 0, 69, 4, 'ladder facing=south');
    const starts = [[0.5, -2.8, 0], [0.4, -0.6, -177], [0.2, -3.7, -30], [0.7, -1.5, 90], [0.5, 0.5, 180]];
    // in the real game a key works a state or two after the state that asked for it
    for (const [x, z, yaw, lag] of [0, 2].flatMap(states => starts.map(start => [...start, states]))) {
        let below = false, ticks = 0; // what is under the edge comes into view only when it has hung there and looked down
        const before = (body) => {
            const { memory } = body;
            const hold = body.hold.bind(body), tick = body.tick.bind(body), late = [];
            body.hold = (keys) => {
                late.push([body.trace.length + lag, keys]);
                return Promise.resolve();
            };
            body.tick = () => {
                while (late.length && late[0][0] <= body.trace.length) void hold(late.shift()[1]);
                tick();
            };
            const learn = memory.learn.bind(memory);
            memory.learn = (message) => {
                const cells = [];
                for (let i = 0; i < message.cells.length; i += 4) if (below || message.cells[i + 3] < 4 || message.cells[i + 2] >= 69) cells.push(...message.cells.slice(i, i + 4));
                learn({ ...message, cells });
            };
            learnAll(memory, world, [-4, 62, -7], [4, 73, 11]);
        };
        const { trace, reason } = await go(world, [0, 64, 9], { start: { x, y: 70, z, yaw }, radius: 1, before, on_tick: ({ player, memory }) => {
            if (below || player.pos.y > 69.95 || ++ticks < 20) return;
            below = true;
            learnAll(memory, world, [-4, 62, -7], [4, 73, 11]);
        } });
        assert.equal(reason, null);
        let from = 70;
        for (const { y, on_ground, climbing } of trace) {
            if (on_ground || climbing) from = y;
            assert.ok(from - y < 1.5, `fell from ${from}, begun at ${x} ${z}, keys ${lag} late`);
        }
    }
});

test('onto a ladder on the ground from beside it, along the wall', async () => {
    const world = new SimWorld();
    world.fill(-2, 64, 6, 2, 69, 10, 'stone');
    world.fill(0, 64, 5, 0, 69, 5, 'ladder facing=north');
    for (const [x, z, yaw] of [[-1.7, 5.3, -30], [-1.4, 5.65, 100], [2.6, 5.4, 60], [2.2, 5.65, -90]]) {
        const { trace, reason } = await go(world, [0, 70, 8], { start: { x, z, yaw }, radius: 1, before: ({ memory }) => learnAll(memory, world, [-5, 62, 0], [5, 72, 11]) });
        assert.equal(reason, null);
        // it took the ladder for one to get down onto, and tried slowly for some ten seconds
        assert.ok(trace.length < 130, `${trace.length} states, begun at ${x} ${z}`);
    }
});

test('out of a pool by the ladder at its side, without sneaking down beside it', async () => {
    for (const [deep, top, foot, x, y, z, yaw] of [[3, 66, 61, 2.81, 64, 7.377, 30.1], [2, 66, 63, 2.528, 63, 8.313, 171.6],
        [1, 66, 63, 2.953, 63, 6.027, -131.1], [1, 65, 63, -2.11, 63, 8.695, 48], [1, 66, 63, 0.1, 63, 7.374, 10.7]]) {
        const world = new SimWorld();
        world.fill(-4, 64 - deep, 3, 4, 63, 9, 'water');
        world.fill(-4, 64, 10, 4, top - 1, 14, 'stone');
        world.fill(0, foot, 9, 0, top - 1, 9, 'ladder facing=north');
        const { trace, reason } = await go(world, [0, top, 12], { start: { x, y, z, yaw }, radius: 1, before: ({ memory }) => learnAll(memory, world, [-6, 56, -2], [6, 71, 15]) });
        assert.equal(reason, null);
        assert.ok(trace.length < 400 && trace.at(-1).health === 20, `${trace.length} states, begun at ${x} ${y} ${z}`);
    }
});

test('down a ladder shaft into a tunnel two blocks high, known or never seen', async () => {
    for (const [deep, end, x, z, yaw] of [[5, [6, 5], -2.5, 1.2, 30], [11, [0, 18], -2.3, 5.9, -90], [9, [-8, 5], 1.9, 2.9, 170], [4, [0, 10], 2.6, 7.5, -20]]) for (const known of [true, false]) {
        const world = new SimWorld();
        const y = 64 - deep;
        world.fill(0, y, 5, 0, 63, 5, 'ladder facing=south');
        world.fill(Math.min(Math.sign(end[0]), end[0]), y, Math.min(end[1], end[0] ? 5 : 6), Math.max(Math.sign(end[0]), end[0]), y + 1, end[1], 'air');
        const before = ({ memory }) => { if (known) learnAll(memory, world, [-10, y - 1, -1], [10, 66, 20]); };
        const { reason, trace } = await go(world, [end[0], y, end[1]], { start: { x, z, yaw }, radius: 1, before });
        // it climbed up again at the bottom, and never went to see where a ladder it did not know leads to
        assert.equal(reason, null, `${deep} deep, known: ${known}`);
        assert.ok(trace.length < 400 && trace.at(-1).health === 20, `${trace.length} states`);
    }
});

test('down a ladder from any place on the roof', async () => {
    const world = new SimWorld();
    world.fill(-3, 64, 8, 3, 69, 13, 'stone');
    world.fill(0, 64, 7, 0, 69, 7, 'ladder facing=north');
    for (const [x, z, yaw] of [[2.5, 9.5, -100], [-2.2, 8.6, 0], [0.5, 12.5, 40], [3.1, 11, 170], [-1.5, 10, -60]]) {
        const { trace, reason } = await go(world, [0, 64, 7], { start: { x, y: 70, z, yaw } });
        assert.equal(reason, null);
        let from = 70;
        for (const { y, on_ground, climbing } of trace) {
            if (on_ground || climbing) from = y;
            assert.ok(from - y < 1.5, `fell from ${from}, begun at ${x} ${z}`);
        }
    }
});

test('stops at the end of a ladder that hangs over lava', async () => {
    for (const rungs of [2, 3, 5]) {
        const world = new SimWorld(), floor = 63 - rungs - 4;
        world.fill(-2, floor, -2, 2, 62 - rungs, 2, 'air');
        world.fill(0, floor, 0, 0, 63, 0, 'air');
        world.fill(-2, floor - 1, -2, 2, floor - 1, 2, 'lava');
        for (let i = 0; i < rungs; i++) world.set(0, 63 - i, 0, 'ladder facing=south');
        let lowest = 64;
        // that it says there is no way, or still looks for one, is both fine
        await go(world, [1, floor, 1], { start: { x: -3.5 }, states: 500, on_tick: ({ player }) => { lowest = Math.min(lowest, player.pos.y); } }).catch(() => {});
        assert.ok(lowest > 63 - rungs - 0.1, `came down to ${lowest}, below ${rungs} rungs`);
    }
});

test('up a vine that hangs free over water, from under it and from beside', async () => {
    for (const yaw of [0, 90, 180, 270]) {
        for (const [x, z] of [[0.5, 0.5], [-2.5, 1.5]]) {
            const world = new SimWorld();
            world.fill(-1, 57, -1, 3, 63, 3, 'water');
            world.set(0, 62, 0, 'stone');
            world.fill(0, 63, 0, 0, 70, 0, 'vine');
            world.fill(-1, 70, -4, 1, 70, -1, 'stone');
            const before = ({ memory }) => learnAll(memory, world, [-6, 55, -6], [6, 75, 6]);
            near(await go(world, [0, 71, -3], { start: { x, z, y: 64, yaw }, states: 500, before }), [0, 71, -3]);
        }
    }
});

test('off a vine to the side, onto leaves over a deep drop', async () => {
    // it ran on over them when it came out a block higher than planned, and got off beside the middle
    const worlds = [
        { starts: [[-6.57, 1.95, 82], [-6.7, 1.46, 321], [-6.5, 1.17, 225]], goal: [7, 64, 8], leaves: [[-8, 64, 2], [-7, 63, 1], [-7, 63, 2], [-4, 63, 2], [-1, 62, 3], [0, 63, 2], [0, 62, 3], [1, 63, 2], [5, 63, 2], [7, 63, 3], [7, 63, 4], [7, 63, 8]], vine: [-7, 64, 1] },
        { starts: [[3.29, 8.43, 355], [3.8, 8.04, 217], [3.63, 8.08, 45]], goal: [-4, 65, 5], leaves: [[-4, 62, 3], [-4, 63, 4], [-4, 64, 5], [-1, 62, 3], [2, 63, 4], [2, 62, 8], [3, 63, 7], [3, 63, 8]], vine: [3, 64, 8] },
    ];
    for (const { starts, goal, leaves, vine } of worlds) for (const [x, z, yaw] of starts) {
        const world = new SimWorld(() => 40);
        for (const at of leaves) world.set(...at, 'oak_leaves');
        world.set(...vine, 'vine');
        const before = ({ memory }) => learnAll(memory, world, [-11, 55, -4], [11, 72, 12]);
        near(await go(world, goal, { start: { x, y: 64, z, yaw }, before }), goal);
    }
});

test('off the last rung of a ladder over lava into a tunnel at its side', async () => {
    for (const yaw of [0, -120]) {
        const world = new SimWorld();
        world.fill(4, 54, 4, 4, 63, 4, 'ladder facing=north');
        world.set(4, 53, 4, 'lava');
        world.fill(5, 54, 4, 9, 55, 4, 'air');
        // that it finds no way is fine, sliding off the ladder while it thinks or turns is not
        let lowest = 64;
        await go(world, [9, 54, 4], { start: { yaw, pitch: 20 }, states: 1200, on_tick: ({ player }) => { lowest = Math.min(lowest, player.pos.y); } }).catch(() => {});
        assert.ok(lowest > 53.95, `came down to ${lowest}`);
    }
});

test('onto the last rung of a ladder, level with the ledge and with a pit or lava under it, and up', async () => {
    for (const under of ['air', 'lava']) for (const [wall, x] of [['west', 6], ['north', 4]]) {
        const world = new SimWorld();
        world.fill(4, 46, 4, 4, 63, 4, 'air');
        world.fill(4, 55, 4, 4, 63, 4, `ladder facing=${wall}`);
        if (under === 'lava') world.fill(4, 53, 4, 4, 54, 4, 'lava');
        const tunnel = wall === 'west' ? [0, 55, 4, 3, 56, 4] : [4, 55, 0, 4, 56, 3];
        world.fill(...tunnel, 'air');
        const start = wall === 'west' ? { x: 0.5, y: 55, z: 4.5, yaw: 40 } : { x: 4.5, y: 55, z: 0.5, yaw: 90 };
        const result = await go(world, [x, 64, 9], { start, before: ({ memory }) => learnAll(memory, world, [-4, 44, -4], [10, 67, 12]) });
        near(result, [x, 64, 9]);
        const lowest = Math.min(...result.trace.map(({ y }) => y));
        assert.ok(lowest > 54.9, `came down to ${lowest} over ${under}`);
    }
});

test('down through an open trapdoor on top of a ladder, without going to and fro over it', async () => {
    for (const [x, z, yaw] of [[0.5, 0.5, 0], [7.5, 5.5, 90], [4.5, 9.5, 120]]) {
        const world = new SimWorld();
        world.fill(4, 56, 4, 4, 62, 4, 'ladder facing=south');
        world.set(4, 63, 4, 'oak_trapdoor facing=south half=top open=true');
        world.fill(4, 56, 5, 4, 57, 9, 'air');
        const result = await go(world, [4, 56, 9], { start: { x, z, yaw }, before: ({ memory }) => learnAll(memory, world, [-4, 50, -4], [12, 67, 14]) });
        near(result, [4, 56, 9]);
        let passes = 0, over = false;
        for (const { x: at_x, y, z: at_z } of result.trace) {
            const now = y > 63.5 && Math.floor(at_x) === 4 && Math.floor(at_z) === 4;
            if (now && !over) passes++;
            over = now;
        }
        assert.ok(passes <= 2, `${passes} times over the hole`);
    }
});

test('into a ladder shaft from a tunnel at the side of the ladder', async () => {
    for (const x of [0.32, 0.5, 0.68]) for (const facing of ['north', 'south']) {
        const world = new SimWorld();
        world.fill(4, 50, 4, 4, 63, 4, `ladder facing=${facing}`);
        world.fill(0, 57, 4, 3, 58, 4, 'air');
        world.fill(5, 50, 4, 8, 51, 4, 'air');
        const result = await go(world, [8, 50, 4], { start: { x: 0.5, y: 57, z: 4 + x, yaw: -90 }, before: ({ memory }) => learnAll(memory, world, [-4, 46, -4], [12, 67, 12]) });
        near(result, [8, 50, 4]);
    }
});
