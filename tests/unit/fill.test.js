import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { SimWorld } from './helpers/sim_body.js';
import { SimMiner } from './helpers/sim_miner.js';

/** Fills a box in a small world, and then walks away. watch runs on every state. */
async function fill(build, [x1, y1, z1, x2, y2, z2], { type = 'cobblestone', items = { cobblestone: 100 }, watch = () => {} } = {}) {
    const world = new SimWorld();
    build(world);
    let seed = 17;
    const body = new SimMiner(world, {}, () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    body.items = items;
    let fell = 0;
    let top = 64;
    const runner = new TaskRunner(body, TASKS);
    body.on('state', state => {
        top = state.on_ground ? state.y : Math.max(top, state.y);
        fell = Math.max(fell, top - state.y);
        watch(body, runner);
        if (body.trace.length < 5000 || !body.has_control) return;
        body.has_control = false; // too long for any of these
        body.emit('control', { bot: false, reason: 'input' });
    });
    try {
        const result = await runner.run('fillBlocks', { type, x1, y1, z1, x2, y2, z2 });
        const { turned } = body;
        const keys = [...body.keys];
        const away = body.has_control ? await runner.run('goTo', { target: { block_loc: [9, 64, 9] }, closeness: 2 }) : null;
        const inside = ([x, y, z]) => x >= x1 && x <= x2 && y >= y1 && y <= y2 && z >= z1 && z <= z2;
        const outside = body.placed.filter(text => !inside(text.split(',').map(Number)));
        let there = 0;
        for (let x = x1; x <= x2; x++) for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) if (world.kind(x, y, z).seen.name === type) there++;
        return { ...result, body, world, fell, turned, keys, away, outside, there };
    } finally {
        body.stop();
    }
}
const nothing = () => {};

test('fillBlocks builds walls, floors and boxes, places nothing beside them and can walk away', async () => {
    for (const [name, box] of Object.entries({
        pillar: [3, 64, 3, 3, 66, 3], wall: [-2, 64, 4, 2, 66, 4], 'high wall': [-2, 64, 4, 2, 67, 4],
        'floor around itself': [-1, 64, -1, 1, 64, 1], box: [2, 64, 2, 4, 66, 4],
    })) {
        const volume = (box[3] - box[0] + 1) * (box[4] - box[1] + 1) * (box[5] - box[2] + 1);
        const { status, message, there, outside, fell, away, keys, body, turned } = await fill(nothing, box);
        assert.equal(status, 'done', `${name}: ${message}`);
        assert.equal(there, volume, name);
        assert.match(message, new RegExp(`^${volume} of ${volume} blocks are cobblestone now: you placed ${volume}\\.$`));
        assert.equal(100 - (body.items.cobblestone ?? 0), volume, name);
        assert.deepEqual(outside, [], name);
        assert.ok(fell < 3.1, `${name}: fell ${fell}`);
        assert.ok(turned < 90 * volume + 300, `${name}: turned ${turned.toFixed(0)}`);
        assert.equal(away.status, 'done', `${name}: ${away.message}`);
        assert.deepEqual(keys, [], name);
    }
});

test('fillBlocks digs natural ground out of the way, and leaves what somebody built', async () => {
    const { status, message, world, there } = await fill(w => { w.fill(2, 64, 3, 3, 64, 3, 'dirt'); w.set(4, 64, 3, 'oak_planks'); }, [2, 64, 3, 4, 65, 3]);
    assert.equal(status, 'failed');
    assert.equal(world.kind(4, 64, 3).seen.name, 'oak_planks');
    assert.equal(there, 5);
    assert.match(message, /5 of 6 .*You dug 2 dirt.*1 not done, because oak_planks is there already: \(4, 64, 3\)/);
});

test('fillBlocks never places into an animal, and says that it is in the way', async () => {
    const cow = { id: 7, type: 'cow', x: 3.5, y: 64, z: 3.5, height: 1.4 };
    const look = body => body.memory.learn({ world: 'sim', dimension: 'overworld', types: [], cells: [], entities: [cow] });
    const { status, message, world } = await fill(nothing, [1, 64, 3, 5, 64, 3], { watch: look });
    assert.equal(status, 'failed');
    assert.equal(world.kind(3, 64, 3).seen.name, 'air');
    assert.match(message, /because cow is in the way: .*\(3, 64, 3\)/);
    assert.equal(world.kind(1, 64, 3).seen.name, 'cobblestone');
    assert.equal(world.kind(5, 64, 3).seen.name, 'cobblestone');
});

test('fillBlocks says when the blocks run out, and what it does not have', async () => {
    const short = await fill(nothing, [-2, 64, 4, 2, 64, 4], { items: { cobblestone: 3 } });
    assert.equal(short.status, 'failed');
    assert.match(short.message, /3 of 5 .*you have no cobblestone left/);
    const none = await fill(nothing, [-2, 64, 4, 2, 64, 4], { items: { dirt: 3 } });
    assert.equal(none.message, 'You have no cobblestone.');
    const big = await fill(nothing, [0, 64, 0, 20, 84, 20]);
    assert.match(big.message, /too many/);
});

test('fillBlocks with air digs away what is in the box and nothing else', async () => {
    const { status, message, world } = await fill(w => w.fill(2, 64, 2, 5, 65, 4, 'oak_planks'), [2, 64, 2, 4, 65, 4], { type: 'air' });
    assert.equal(status, 'done', message);
    assert.match(message, /You dug 18 oak_planks/);
    assert.equal(world.kind(5, 64, 3).seen.name, 'oak_planks');
    assert.equal(world.kind(3, 63, 3).seen.name, 'grass_block');
});

test('the owner stops fillBlocks at once, with everything let go', async () => {
    let at = null;
    const { status, body } = await fill(nothing, [-2, 64, 4, 2, 66, 4], { watch: own => {
        if (at !== null || own.placed.length < 4) return;
        at = own.trace.length;
        own.has_control = false;
        own.keys = []; // the mod lets go
        own.emit('control', { bot: false, reason: 'input' });
    } });
    assert.notEqual(status, 'done');
    assert.equal(body.placed.length, 4);
    assert.deepEqual(body.keys, []);
});

test('fillBlocks builds on top of a chest, for which it sneaks, and from there to the sides', async () => {
    const { status, message, there } = await fill(w => w.set(0, 64, 4, 'chest'), [-1, 65, 4, 1, 65, 4]);
    assert.equal(status, 'done', message);
    assert.equal(there, 3);
});
