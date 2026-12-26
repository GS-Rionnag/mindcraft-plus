import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SimWorld } from './helpers/sim_body.js';
import { go, near } from './helpers/travel.js';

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
