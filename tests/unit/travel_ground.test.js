import { test } from 'node:test';
import assert from 'node:assert/strict';
import { travel } from '../../src/body/skills/travel.js';
import { Planning } from '../../src/body/path/plan.js';
import { nod } from '../client/lib/nod.js';
import { SimBody, SimWorld } from './helpers/sim_body.js';
import { go, longestHalt, near } from './helpers/travel.js';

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

test('gives up with a reason when the player hangs in the air, as in creative flight', async () => {
    const hover = ({ player }) => {
        player.pos.y = 70;
        player.vel.y = 0;
    };
    const { reason, trace } = await go(new SimWorld(), [10, 64, 0], { start: { y: 70 }, on_tick: hover, before: hover });
    assert.match(reason, /in the air/);
    assert.ok(trace.length < 100, `${trace.length} ticks`);
});

test('walks down a slope under snow, which hides the ground it lies on', async () => {
    const top = (x) => 69 - Math.min(Math.max(x, 0), 8);
    const world = new SimWorld(top);
    for (let x = -12; x <= 40; x++) for (let z = -12; z <= 40; z++) world.set(x, top(x) + 1, z, 'snow');
    const to = [24, 62, 20];
    const walk = await go(world, to, { start: { x: -1.5, y: 70, z: 0.5, yaw: -50 } });
    near(walk, to);
    const halt = longestHalt(walk.trace);
    assert.ok(halt < 10, `stood still for ${halt} ticks`);
});
