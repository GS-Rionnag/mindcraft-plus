import { test } from 'node:test';
import assert from 'node:assert/strict';
import { added, heading } from '../client/lib/heading.js';
import { random } from './helpers/flooded.js';
import { SimWorld } from './helpers/sim_body.js';
import { go } from './helpers/travel.js';

const state = (yaw, i, pitch = 5) => ({ x: 0, y: 64, z: i, yaw, pitch });

test('tells turns, and those that are taken back at once, small ones too', () => {
    // 10 degrees one way and back at once, then 40 degrees after two seconds, which stay
    const yaws = [0, 5, 10, 10, 5, 0, ...Array(40).fill(0), 20, 40, 40];
    const how = heading(yaws.map((yaw, i) => state(yaw, i)));
    assert.deepEqual([how.turns, how.back, how.back_small, how.moving, how.still, how.blocks], [3, 1, 1, 6, 40, yaws.length - 1]);
    assert.equal(heading([179, -179, -177].map((yaw, i) => state(yaw, i))).turns, 1, 'over the back it is one turn');
});

/** Low hills with single blocks and trees here and there. */
function hills(seed) {
    const { next, between } = random(seed);
    const [a, b, c, d] = [0, 0, 0, 0].map(() => next() * 6);
    const world = new SimWorld((x, z) => 63 + Math.round(1.5 * Math.sin(x / 7 + a) + 1.5 * Math.sin(z / 9 + b) + Math.sin((x + z) / 5 + c) - Math.sin(a) * 1.5 - Math.sin(b) * 1.5 - Math.sin(c)));
    for (let i = 0; i < 70; i++) {
        const x = between(-25, 25), z = between(4, 62), y = world.ground(x, z) + 1;
        if (next() < 0.5) world.set(x, y, z, 'stone');
        else world.fill(x, y, z, x, y + 3, z, 'oak_log');
    }
    return { world, goal: [Math.round(6 * Math.sin(d) * 3), 0, 60] };
}

test('keeps one direction over hills, between trees', async () => {
    const looks = [];
    for (let seed = 1; seed <= 12; seed++) {
        const { world, goal: [x, , z] } = hills(seed);
        const start = { x: 0.5, y: world.ground(0, 0) + 1, z: 0.5 };
        const { reason, trace } = await go(world, [x + 0.5, world.ground(x, z) + 1, z + 0.5], { start, radius: 1.5 });
        assert.equal(reason, null, `seed ${seed}`);
        looks.push(heading(trace));
    }
    const { back, blocks } = added(looks);
    assert.ok(back / blocks * 100 < 8, `${(back / blocks * 100).toFixed(1)} turns taken back in 100 blocks`);
});

/** Runs 40 blocks along z, and gives how often it jumped, with what else came of it. */
async function run(world, before) {
    const { reason, trace, end } = await go(world, [0, 64, 40], { start: { x: 0.5, y: 64, z: 0.5 }, before });
    assert.equal(reason, null);
    return { jumps: trace.filter(({ keys }, i) => keys.includes('jump') && !trace[i - 1]?.keys.includes('jump')).length, trace, end };
}

test('jumps as it runs over open ground, with the view still, and only there', async () => {
    const open = await run(new SimWorld());
    assert.ok(open.jumps >= 5, `${open.jumps} jumps`);
    assert.equal(heading(open.trace).turns, 0);
    assert.ok(Math.abs(open.end.z - 40.5) < 1, `ended at ${open.end.z}`);

    const roofed = new SimWorld();
    roofed.fill(-9, 66, -4, 9, 66, 50, 'stone');
    assert.equal((await run(roofed)).jumps, 0, 'under a roof two blocks up');
    const higher = new SimWorld();
    higher.fill(-9, 67, -4, 9, 67, 50, 'stone');
    assert.equal((await run(higher)).jumps, 0, 'under a roof three blocks up');
    const ridge = new SimWorld((x) => Math.abs(x) <= 1 ? 63 : 50);
    assert.equal((await run(ridge)).jumps, 0, 'on a ridge');
    const lava = new SimWorld();
    lava.fill(-1, 63, -4, -1, 63, 50, 'lava');
    lava.fill(1, 63, -4, 1, 63, 50, 'lava');
    assert.equal((await run(lava)).jumps, 0, 'between lava');
    const hungry = (body) => {
        const { nextState } = body;
        body.nextState = async () => ({ ...await nextState.call(body), food: 10 });
    };
    assert.equal((await run(new SimWorld(), hungry)).jumps, 0, 'hungry');
});
