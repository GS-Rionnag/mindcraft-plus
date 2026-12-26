import { test } from 'node:test';
import assert from 'node:assert/strict';
import { travel } from '../../src/body/skills/travel.js';
import { person } from '../../src/body/practice/limits.js';
import { Planning } from '../../src/body/path/plan.js';
import { lineOver } from '../../src/body/skills/ground.js';
import { WorldMemory } from '../../src/body/memory.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { nod } from '../client/lib/nod.js';
import { goTo } from '../../src/body/skills/walk.js';
import { SimBody, SimWorld } from './helpers/sim_body.js';
import { cave, hall, roofed } from './helpers/flooded.js';

// The walker thinks for some milliseconds a state. On a busy machine it got little done in those, and then took other ways
// than the ones a test is about. So here time goes by with what it does: as on the PC, about 80 places to a millisecond
let clock = 0;
performance.now = () => clock += 0.2;

/** Goes somewhere in a simulated world, and gives {reason, end, trace, body}. */
async function go(world, [x, y, z], { radius = 0.6, start, states = 1200, on_tick, before } = {}) {
    const body = new SimBody(world, start);
    before?.(body);
    body.on_tick = on_tick;
    await body.takeControl();
    let left = states;
    const ctx = {
        body,
        check() {},
        nextState() {
            if (left-- < 0) return Promise.reject(new Error(`still going after ${states} states, at ${JSON.stringify(body.player.pos)}`));
            return body.nextState();
        },
    };
    try {
        const { reason, water } = await travel(ctx, () => ({ x: x + 0.5, y, z: z + 0.5, radius }));
        return { reason, water, end: body.state, trace: body.trace, body };
    } finally {
        body.stop();
    }
}

/** The longest time without moving between the first step and the last, in ticks. */
function longestHalt(trace) {
    const moving = trace.map(({ moved }) => moved > 0.03);
    let longest = 0, now = 0;
    for (let i = moving.indexOf(true); i <= moving.lastIndexOf(true); i++) {
        now = moving[i] ? 0 : now + 1;
        longest = Math.max(longest, now);
    }
    return longest;
}

const near = ({ end, reason }, [x, y, z]) => {
    assert.equal(reason, null);
    assert.ok(Math.hypot(end.x - x - 0.5, end.z - z - 0.5) < 1 && Math.abs(end.y - y) < 0.6, `ended at ${end.x.toFixed(2)} ${end.y.toFixed(2)} ${end.z.toFixed(2)}`);
};

test('100 blocks over flat ground without a halt', async () => {
    const result = await go(new SimWorld(), [30, 64, 95]);
    near(result, [30, 64, 95]);
    assert.equal(longestHalt(result.trace), 0);
    assert.ok(result.trace.length < 100 / 0.28 * 1.25, `${result.trace.length} ticks`);
});

test('100 blocks over hills without a halt', async () => {
    const hills = (x, z) => Math.round(66 + 4 * Math.sin(x / 9) + 4 * Math.sin(z / 7 + 1));
    const world = new SimWorld(hills);
    const at = [20, hills(20, 98) + 1, 98];
    // a plan gets a part of each state, so a busy computer can make a halt longer than it is, but never shorter
    const halts = [];
    while (halts.length < 3 && !(halts.at(-1) <= 6)) {
        const result = await go(world, at, { start: { y: hills(0, 0) + 1 } });
        near(result, at);
        halts.push(longestHalt(result.trace));
    }
    assert.ok(halts.at(-1) <= 6, `halted for ${halts.join(', ')}`); // 0.3 s
});

test('around a wall, and out of a dead end', async () => {
    const world = new SimWorld();
    world.fill(-6, 64, 8, 6, 67, 8, 'stone');
    near(await go(world, [0, 64, 14]), [0, 64, 14]);
    world.fill(-6, 64, 0, -6, 67, 8, 'stone');
    world.fill(6, 64, 0, 6, 67, 8, 'stone');
    near(await go(world, [0, 64, 14]), [0, 64, 14]);
});

test('up steps, down steps and off a ledge', async () => {
    const world = new SimWorld();
    for (let i = 0; i < 5; i++) world.fill(-1, 64, 5 + i, 1, 64 + i, 5 + i, 'stone');
    world.fill(-1, 64, 10, 1, 68, 14, 'stone');
    near(await go(world, [0, 69, 13]), [0, 69, 13]);
    near(await go(world, [0, 64, 0], { start: { z: 13.5, y: 69, yaw: 180 } }), [0, 64, 0]);
    world.fill(-1, 64, 15, 1, 65, 15, 'stone');
    near(await go(world, [0, 66, 15], { start: { z: 12.5, y: 69 } }), [0, 66, 15]);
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

test('through water and out of it', async () => {
    const world = new SimWorld();
    world.fill(-20, 60, 5, 20, 63, 14, 'water');
    near(await go(world, [0, 64, 18]), [0, 64, 18]);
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

test('up a ladder and down again', async () => {
    const world = new SimWorld();
    world.fill(-1, 64, 6, 1, 69, 9, 'stone');
    world.fill(0, 64, 5, 0, 69, 5, 'ladder facing=north');
    const up = await go(world, [0, 70, 8]);
    near(up, [0, 70, 8]);
    assert.ok(longestHalt(up.trace) <= 10, `halted for ${longestHalt(up.trace)}`);
    near(await go(world, [0, 64, 0], { start: { y: 70, z: 8.5, yaw: 180 } }), [0, 64, 0]);
});

/** A house with its floor at a height and its door at z 5, on the side it comes from. */
function house(world, floor, { name = 'oak_door', facing, hinge, open, double }) {
    world.fill(-4, 63, 5, 4, floor - 1, 13, 'cobblestone');
    world.fill(-4, floor, 5, 4, floor + 3, 13, 'oak_planks');
    world.fill(-3, floor, 6, 3, floor + 2, 12, 'air');
    const door = (x, side) => {
        world.set(x, floor, 5, `${name} facing=${facing} open=${open} hinge=${side}` + (name === 'oak_door' ? ' half=lower' : ''));
        world.set(x, floor + 1, 5, name === 'oak_door' ? `oak_door facing=${facing} open=${open} hinge=${side} half=upper` : 'air');
    };
    door(0, hinge);
    if (double) door(1, hinge === 'left' ? 'right' : 'left');
}

test('into a house whose floor is a block higher than the ground at its door, and out again', async () => {
    for (const facing of ['north', 'south']) for (const hinge of ['left', 'right']) for (const kind of [{ open: false }, { open: true }, { open: false, double: true }, { open: false, name: 'oak_fence_gate' }]) {
        const world = new SimWorld();
        house(world, 65, { facing, hinge, ...kind });
        const text = JSON.stringify({ facing, hinge, ...kind });
        const { reason, end, trace } = await go(world, [1, 65, 10], { start: { z: -4.5 }, radius: 1 });
        assert.equal(reason, null, text);
        assert.equal(end.y, 65);
        assert.ok(trace.length < 200, `${trace.length} ticks: ${text}`);
        assert.equal(trace.filter(({ keys }, i) => keys.includes('use') && !trace[i - 1]?.keys.includes('use')).length, kind.open ? 0 : 1, text);
        near(await go(world, [1, 64, -4], { start: { x: 1.5, y: 65, z: 10.5, yaw: 180 } }), [1, 64, -4]);
    }
});

test('in and out at a door with a dirt path or farmland before it, or a carpet behind it', async () => {
    for (const floor of [64, 65]) for (const facing of ['north', 'south']) for (const open of [false, true]) for (const odd of ['dirt_path', 'farmland', 'white_carpet']) {
        const world = new SimWorld();
        house(world, floor, { facing, hinge: 'left', open });
        if (odd === 'white_carpet') world.fill(-1, floor, 6, 1, floor, 7, odd);
        else world.fill(-1, 63, -3, 1, 63, 4, odd);
        const text = JSON.stringify({ floor, facing, open, odd });
        // unlike the game, the physics here do not get up the last 1/16 from a path into a doorway: they hit the lintel
        if (floor === 65 || odd === 'white_carpet') assert.equal((await go(world, [1, floor, 10], { start: { z: -4.5 }, radius: 1, states: 200 })).reason, null, text);
        assert.equal((await go(world, [1, 64, -5], { start: { x: 1.5, y: floor, z: 10.5, yaw: 180 }, states: 200 })).reason, null, text);
    }
});

test('up a step of one block from a dirt path or farmland', async () => {
    for (const low of ['dirt_path', 'farmland']) {
        const world = new SimWorld();
        world.fill(-40, 63, -6, 40, 63, 4, low);
        world.fill(-40, 64, 5, 40, 64, 9, 'stone');
        near(await go(world, [0, 65, 8], { start: { y: 63.9375 }, states: 100 }), [0, 65, 8]);
    }
});

test('stays on a narrow doorstep over a drop while it gets past the leaf of an open door, with keys that come late', async () => {
    for (const [z, off] of [[-2.5, -0.18], [1.5, 0.18]]) for (const hinge of ['left', 'right']) for (const facing of ['north', 'south']) {
        const world = new SimWorld((x, z) => z > -4 && z < 5 && x !== 0 ? 50 : 63);
        house(world, 65, { facing, hinge, open: true });
        const late = (body) => { // what is asked for counts two states later
            const act = body._act.bind(body), tick = body.tick.bind(body), waiting = [];
            let now = 0;
            body._act = (what) => {
                waiting.push([now + 3, what]);
                return Promise.resolve();
            };
            body.tick = () => {
                now++;
                while (waiting[0]?.[0] <= now) act(waiting.shift()[1]);
                tick();
            };
        };
        const { reason, trace } = await go(world, [0, 65, 10], { start: { x: 0.5 + off, z }, states: 300, before: late });
        assert.equal(reason, null);
        assert.ok(Math.min(...trace.map(({ y }) => y)) > 63, JSON.stringify({ z, off, hinge, facing }));
    }
});

test('hangs on the leaf of the door only for a few jumps, on whichever side that is', async () => {
    for (const [facing, hinge] of [['south', 'left'], ['south', 'right'], ['north', 'left'], ['north', 'right']]) for (const off of [-0.08, -0.04, 0.04, 0.08]) {
        const world = new SimWorld();
        house(world, 65, { facing, hinge, open: true });
        const { reason, trace } = await go(world, [0, 65, 10], { start: { x: 0.5 + off, z: 0.5 }, states: 300 });
        const jumps = trace.filter((state, i) => i && trace[i - 1].on_ground && !state.on_ground && state.y > trace[i - 1].y).length;
        assert.equal(reason, null, `${facing} ${hinge} ${off}`);
        assert.ok(jumps <= 6, `${jumps} jumps: ${facing} ${hinge} ${off}`);
    }
});

test('past the leaf of an open door, which leaves little more room than it is wide', async () => {
    // a hair beside the middle it pressed on against the leaf, and gave the door up
    for (const [facing, hinge] of [['south', 'left'], ['south', 'right'], ['north', 'left'], ['north', 'right']]) for (const off of [-0.02, 0.014, 0.05]) {
        const world = new SimWorld();
        house(world, 64, { facing, hinge, open: true });
        const { reason, trace } = await go(world, [1, 64, 10], { start: { x: 0.5 + off, z: -3.5 }, radius: 1, states: 400 });
        assert.equal(reason, null, `${facing} ${hinge} ${off}`);
        assert.ok(trace.length < 130, `${trace.length} ticks: ${facing} ${hinge} ${off}`);
    }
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

test('a door is opened with one click and without a nod, also from a step below or above it', async () => {
    // it once took a door that it had opened for shut, since only the upper half was in the picture, and shut it again
    const results = await Promise.all([63, 62, 64].map(ground => {
        // down to it with some ground in front, since what lies right between a step and a wall has to be looked at
        const world = new SimWorld((x, z) => z < (ground > 63 ? 3 : 5) ? ground : 63);
        world.fill(-20, 64, 6, 20, 67, 6, 'stone');
        world.set(0, 64, 6, 'oak_door facing=south open=false half=lower');
        world.set(0, 65, 6, 'oak_door facing=south open=false half=upper');
        return go(world, [0, 64, 14], { start: { y: ground + 1, pitch: 10 } });
    }));
    for (const result of results) {
        near(result, [0, 64, 14]);
        const { trace } = result;
        const clicks = trace.filter(({ keys }, i) => /use/.test(keys) && !/use/.test(trace[i - 1]?.keys ?? '')).length;
        assert.equal(clicks, 1);
        assert.ok(nod(trace.slice(20).map(({ pitch }) => pitch)) < 8, `nodded ${nod(trace.slice(20).map(({ pitch }) => pitch)).toFixed(0)}`);
    }
});

test('out of a house and back in, with a door that stands otherwise than it was left, and in a narrow window', async () => {
    for (const [wide, facing] of [[0.4, 'south'], [0.4, 'north'], [1.24, 'south']]) {
        const world = new SimWorld();
        world.fill(-4, 64, 0, 4, 67, 9, 'oak_planks');
        world.fill(-3, 64, 1, 3, 66, 8, 'air');
        const door = (open) => ['lower', 'upper'].forEach((half, up) => world.set(0, 64 + up, 0, `oak_door facing=${facing} open=${open} half=${half}`));
        door(false);
        const out = await go(world, [6, 64, -12], { start: { z: 5.5, pitch: 10 }, before: (body) => { body.wide = wide; } });
        near(out, [6, 64, -12]);
        for (const open of [false, true]) { // it left it open
            door(open);
            const { x, y, z, yaw, pitch } = out.end;
            const back = await go(world, [1, 64, 6], { start: { x, y, z, yaw, pitch }, before: (body) => { body.wide = wide; body.memory = out.body.memory; } });
            near(back, [1, 64, 6]);
            const blocks = back.trace.reduce((sum, { moved }) => sum + moved, 0);
            assert.ok(blocks < 26, `${blocks.toFixed(0)} blocks back in, with the door ${open ? 'open' : 'shut'}`);
        }
    }
});

test('a way that is shut while walking is given up for another', async () => {
    const world = new SimWorld();
    world.fill(-8, 64, 10, 8, 67, 10, 'stone');
    world.fill(0, 64, 10, 0, 65, 10, 'air');
    const result = await go(world, [0, 64, 15], { on_tick: ({ player }) => { if (player.pos.z > 6) world.fill(0, 64, 10, 0, 65, 10, 'stone'); } });
    near(result, [0, 64, 15]);
});

test('says why when there is no way', async () => {
    const world = new SimWorld();
    for (const [x1, z1, x2, z2] of [[-5, -5, 5, -5], [-5, 5, 5, 5], [-5, -5, -5, 5], [5, -5, 5, 5]]) world.fill(x1, 64, z1, x2, 67, z2, 'stone');
    const { reason } = await go(world, [0, 64, 12]);
    assert.match(reason, /no way/);
});

test('standing on a block put under it out of view, where it remembers air', async () => {
    const world = new SimWorld();
    world.fill(-1, 64, -1, 1, 68, 3, 'stone');
    const before = (body) => body.memory.learn({ world: 'sim', dimension: 'overworld', types: [{ name: 'air' }], cells: [-1, 0, 1].flatMap(x => [-1, 0, 1].flatMap(z => [68, 67, 66].flatMap(y => [0, x, y, z]))) });
    near(await go(world, [0, 69, 3], { start: { y: 69 }, before }), [0, 69, 3]);
});

test('round the end of a long wall, which takes more thought than fits in a state', async () => {
    const world = new SimWorld();
    world.fill(-30, 64, 7, 30, 67, 7, 'stone');
    near(await go(world, [0, 64, 12], { start: { yaw: 180 } }), [0, 64, 12]);
});

test('the head does not go down and up again around a walk, whatever it looked at before', async () => {
    for (const pitch of [-70, -20, 0, 15, 40, 85]) {
        const body = new SimBody(new SimWorld(), { pitch, yaw: 100 });
        await body.takeControl();
        const ctx = { body, check() {}, nextState: () => body.nextState() };
        try {
            for (const [x, z] of [[8, 8], [8, 20], [-3, 12], [0, 0]]) {
                assert.equal((await travel(ctx, () => ({ x: x + 0.5, y: 64, z: z + 0.5, radius: 0.6 }))).reason, null);
                for (let i = 0; i < 20; i++) await ctx.nextState();
                // the first time it may look down at ground it has not seen, and then up ahead
                if (z === 8) body.trace.length = 0;
            }
        } finally {
            body.stop();
        }
        const went = nod(body.trace.map(state => state.pitch));
        assert.ok(went < 3, `from ${pitch} it went ${went.toFixed(1)} degrees back and forth`);
    }
});

test('it looks well ahead on level ground, whatever it looked at before, and down only at a step down', async () => {
    const rest = person().run_view_down;
    for (const pitch of [0, 40, 85]) {
        const { trace } = await go(new SimWorld(), [6, 64, 50], { start: { pitch } });
        const later = trace.slice(40).map(state => state.pitch);
        assert.ok(Math.max(...later) < rest + 2 && Math.min(...later) > -2, `from ${pitch}: ${Math.min(...later).toFixed(0)} to ${Math.max(...later).toFixed(0)}`);
    }
    // three steps down on the way, then level again
    const world = new SimWorld((x, z) => 66 - Math.min(3, Math.max(0, Math.floor((z - 16) / 3))));
    const result = await go(world, [0, 64, 60], { start: { y: 67 } });
    near(result, [0, 64, 60]);
    assert.ok(result.trace.at(-1).pitch < rest + 2, `it still looks down ${result.trace.at(-1).pitch.toFixed(0)} long after the steps`);
    assert.ok(nod(result.trace.map(state => state.pitch)) < 45);
});

test('eyes that are low after digging come up only as far as the near thing it goes to, and all the way for a longer walk', async () => {
    const [near_by, far] = await Promise.all([5, 30].map(z => go(new SimWorld(), [0, 64, z], { start: { pitch: 60 } })));
    const pitches = ({ trace }) => trace.map(({ pitch }) => pitch);
    assert.ok(Math.min(...pitches(near_by)) > 14, `up to ${Math.min(...pitches(near_by)).toFixed(0)}`);
    assert.ok(pitches(near_by).every((pitch, i, all) => i === 0 || pitch <= all[i - 1] + 0.5), 'and not down again');
    assert.ok(Math.abs(pitches(far).at(-20) - 10) < 2.6, `${pitches(far).at(-20).toFixed(0)} on the longer walk`);
});

test('with see-all the eyes rest at the same height', async () => {
    const world = new SimWorld(), body = new SimBody(world, { pitch: 60 });
    body.sees_all = true;
    await body.takeControl();
    try {
        const ctx = { body, check() {}, nextState: () => body.nextState() };
        assert.equal((await travel(ctx, () => ({ x: 0.5, y: 64, z: 30.5, radius: 1 }))).reason, null);
    } finally {
        body.stop();
    }
    const pitches = body.trace.slice(30).map(state => state.pitch);
    assert.ok(Math.max(...pitches) < person().run_view_down + 2, `${Math.max(...pitches)}`);
});

/** How often the head goes 8 degrees or more one way and back again within three seconds. */
function count(pitches) {
    let nods = 0, from = 0;
    for (let i = 60; i < pitches.length; i++) {
        const part = pitches.slice(Math.max(from, i - 60), i + 1);
        if (nod(part) < 8) continue;
        nods++;
        from = i;
    }
    return nods;
}

test('the view rests at one height for a whole slope, tunnel or staircase, and does not nod at every step', async () => {
    const slope = (every) => new SimWorld((x, z) => 90 - Math.max(0, Math.floor(z / every)));
    const tunnel = new SimWorld();
    tunnel.fill(-20, 64, -4, 20, 70, 50, 'stone');
    tunnel.fill(-1, 64, -2, 1, 66, 1, 'air');
    for (const [x1, z1, x2, z2] of [[0, 2, 0, 14], [0, 14, 7, 14], [7, 14, 7, 26], [3, 26, 7, 26], [3, 26, 3, 40]]) tunnel.fill(x1, 64, z1, x2, 65, z2, 'air');
    const stairs = new SimWorld((x, z) => x === 0 && z >= 0 ? 63 + Math.min(20, Math.max(0, z - 2)) : z < 0 && z > -3 && Math.abs(x) < 2 ? 63 : 95);
    for (const [what, world, y, to, most] of [
        ['a step down every 5 blocks', slope(5), 91, [0, 81, 53], 0], ['every 8 blocks', slope(8), 91, [0, 85, 53], 0], ['every 14 blocks', slope(14), 91, [0, 88, 53], 0],
        ['a tunnel', tunnel, 64, [3, 64, 40], 0], ['up a staircase', stairs, 64, [0, 84, 30], 1],
    ]) {
        const result = await go(world, to, { start: { y } });
        near(result, to);
        const nods = count(result.trace.slice(45).map(state => state.pitch));
        assert.ok(nods <= most, `${what}: ${nods} nods`);
    }
});

test('on a gentle hill the eyes stay near the horizon, and on a steeper one they come down once at most', async () => {
    for (const every of [4, 7, 14]) {
        const world = new SimWorld((x, z) => 90 - Math.max(0, Math.floor(z / every))), y = 91 - Math.floor(50 / every);
        const result = await go(world, [0, y, 50], { start: { y: 91 } });
        near(result, [0, y, 50]);
        const walk = result.trace.slice(45).map(state => state.pitch);
        const mean = walk.reduce((sum, pitch) => sum + pitch, 0) / walk.length;
        if (every === 14) assert.ok(mean < 15, `it looks ${mean.toFixed(0)} degrees down`);
        assert.ok(count(walk) <= 1, `a step every ${every} blocks: ${count(walk)} nods`);
        assert.ok(result.trace.length < 340, `a step every ${every} blocks: ${result.trace.length} states`);
    }
});

test('down a steep slope it does not look down anew for every few steps', async () => {
    // seven or fourteen blocks down on so many. The way down needs one look
    const nods = await Promise.all([[7, 9], [7, 11], [7, 13], [14, 20], [14, 22], [14, 27]].map(async ([drop, length]) => {
        const level = (z) => 90 - Math.trunc(Math.min(Math.max(z - 10, 0), length) * drop / length);
        const end = length + 30;
        const result = await go(new SimWorld((_, z) => level(z)), [0, 91 - drop, end], { start: { y: 91, pitch: 10 } });
        near(result, [0, 91 - drop, end]);
        return count(result.trace.map(({ pitch }) => pitch));
    }));
    assert.ok(nods.every(n => n <= 1), `nods: ${nods}`);
});

test('it does not fall into a hole that a step down hides', async () => {
    // a trench one block wide and 12 deep right behind each step, which shows only from the edge
    for (const drop of [1, 2]) for (const x of [0, 9]) {
        const level = (z) => 110 - drop * Math.max(0, Math.floor((z - 3) / 6));
        const world = new SimWorld((_, z) => z > 1 && level(z) !== level(z - 1) ? level(z) - 12 : level(z));
        const body = new SimBody(world, { y: 111 });
        let left = 300;
        const ctx = { body, check() {}, nextState: () => left-- > 0 ? body.nextState() : Promise.reject(new Error('enough')) };
        await body.takeControl();
        await travel(ctx, () => ({ x: x + 0.5, y: level(29) + 1, z: 29.5, radius: 1 })).catch(error => { if (error.message !== 'enough') throw error; });
        body.stop();
        for (const state of body.trace) assert.ok(state.y > level(Math.floor(state.z)) - 1, `it fell in at ${state.z.toFixed(1)}, steps of ${drop}`);
    }
});

test('past the corner of a flight of steps is no straight line up it', () => {
    const world = new SimWorld();
    for (let i = 0; i < 5; i++) world.fill(-1, 64, 5 + i, 1, 64 + i, 5 + i, 'stone');
    const seen = { get: (x, y, z) => world.kind(x, y, z).seen };
    // beside the second step, which is two up from here
    assert.match(lineOver(seen, { x: -1.3, y: 64, z: 6.3 }, { x: 0.5, z: 5.5 }).problem, /two steps up at once/);
    assert.deepEqual(lineOver(seen, { x: 0.5, y: 64, z: 3.5 }, { x: 0.5, z: 7.5 }).rises.length, 3, 'from the front it is');
});

test('plans again when the goal moved while it found no way to where that was', async (t) => {
    const world = new SimWorld();
    world.fill(-12, 64, -12, 12, 67, 12, 'glass'); // closed off, so that there is nothing to explore
    world.fill(-11, 64, -11, 11, 67, 11, 'air');
    world.fill(-2, 64, 4, 2, 67, 8, 'glass'); // the goal begins in the middle of this
    world.fill(-1, 64, 5, 1, 66, 7, 'air');
    const body = new SimBody(world);
    body.memory.learn({ world: 'sim', dimension: 'overworld', types: ['glass', 'air', 'grass_block'].map(name => ({ name, ...name === 'air' ? {} : { bottom: 0, top: 1 } })),
        cells: Array.from({ length: 41 * 41 * 9 }, (_, i) => [i % 41 - 20, 63 + Math.floor(i / 1681), Math.floor(i / 41) % 41 - 20])
            .flatMap(([x, y, z]) => [['glass', 'air', 'grass_block'].indexOf(world.kind(x, y, z).seen.name), x, y, z]) });
    await body.takeControl();
    let out = false;
    const { advance } = Planning.prototype;
    t.mock.method(Planning.prototype, 'advance', function (limits) {
        const plan = advance.call(this, limits);
        if (plan) out = true; // it stepped out while the first plan was made
        return plan;
    });
    const goal = () => !out ? { x: 0.5, y: 64, z: 6.5, radius: 0.6 } : { x: 6.5, y: 64, z: 2.5, radius: 0.6 };
    try {
        assert.equal((await travel({ body, check() {}, nextState: () => body.nextState() }, goal)).reason, null);
    } finally {
        body.stop();
    }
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

test('gives up with a reason when the player hangs in the air, as in creative flight', async () => {
    const hover = ({ player }) => {
        player.pos.y = 70;
        player.vel.y = 0;
    };
    const { reason, trace } = await go(new SimWorld(), [10, 64, 0], { start: { y: 70 }, on_tick: hover, before: hover });
    assert.match(reason, /in the air/);
    assert.ok(trace.length < 100, `${trace.length} ticks`);
});

/** Lets it be for a while after the walk, as when nobody asks for anything more. */
function wait(body, states) {
    for (let i = 0; i < states; i++) body.tick();
}
const least = (trace) => Math.min(...trace.map(({ air }) => air));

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

/** Runs tasks on a body in a world, and gives {runner, body}. */
async function withRunner(world, start, tasks, fn) {
    const body = new SimBody(world, start);
    const runner = new TaskRunner(body, tasks);
    try {
        await fn({ runner, body });
    } finally {
        body.stop();
    }
}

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

/** What it saw before the water and the roof over it were there. */
function oldAir(body) {
    const types = [], cells = [];
    for (let x = -8; x <= 8; x++) for (let y = 55; y <= 63; y++) for (let z = -4; z <= 14; z++) cells.push(types.push({ name: 'air' }) - 1, x, y, z);
    body.memory.learn({ world: 'sim', dimension: 'overworld', types, cells });
}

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

test('it swims on where it remembers air', async () => {
    const world = new SimWorld();
    world.fill(-8, 55, -4, 8, 63, 7, 'water');
    for (const y of [57.3, 60.95]) {
        const { reason } = await go(world, [0, 64, 10], { start: { y }, before: oldAir, states: 2000 });
        assert.equal(reason, null);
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

/** Teaches it everything there is around the way. */
function learnAll(memory, world, [x1, y1, z1], [x2, y2, z2]) {
    const types = [], cells = [];
    for (let x = x1; x <= x2; x++) for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) cells.push(types.push(world.kind(x, y, z).seen) - 1, x, y, z);
    memory.learn({ world: 'sim', dimension: 'overworld', types, cells });
}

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

test('out of a pool by the ladder at its side, without sneaking down beside it', async () => {
    for (const [deep, top, foot, x, y, z, yaw] of [[3, 66, 61, 2.81, 64, 7.377, 30.1], [2, 66, 63, 2.528, 63, 8.313, 171.6]]) {
        const world = new SimWorld();
        world.fill(-4, 64 - deep, 3, 4, 63, 9, 'water');
        world.fill(-4, 64, 10, 4, top - 1, 14, 'stone');
        world.fill(0, foot, 9, 0, top - 1, 9, 'ladder facing=north');
        const { trace, reason } = await go(world, [0, top, 12], { start: { x, y, z, yaw }, radius: 1, before: ({ memory }) => learnAll(memory, world, [-6, 56, -2], [6, 71, 15]) });
        assert.equal(reason, null);
        assert.ok(trace.length < 400 && trace.at(-1).health === 20, `${trace.length} states, begun at ${x} ${y} ${z}`);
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
