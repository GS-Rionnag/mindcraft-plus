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
