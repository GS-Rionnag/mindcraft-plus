import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TASKS } from '../../src/body/skills/index.js';
import { nightTold } from '../../src/body/skills/night.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { SimWorld } from './helpers/sim_body.js';
import { SimNight } from './helpers/sim_night.js';

async function atNight(world, options, name, params = {}, on_tick) {
    const body = new SimNight(world, {}, options);
    body.on_tick = on_tick;
    try {
        return { body, world, ...await new TaskRunner(body, TASKS).run(name, params) };
    } finally {
        body.stop();
    }
}
const ground = (world) => {
    const holes = [];
    for (let x = -8; x <= 8; x++) for (let z = -8; z <= 8; z++) for (let y = 58; y <= 66; y++) if ((world.kind(x, y, z).boxes.length > 0) !== y <= 63) holes.push([x, y, z]);
    return holes;
};

test('a shelter: in a hole with a lid until the morning, and the ground is level again', async () => {
    let covered = false;
    const { status, message, body, world } = await atNight(new SimWorld(), { time: 22900 }, 'takeShelter', {}, ({ player, world: around, time }) => {
        if (time === 23900) covered = player.pos.y < 62 && [0, 1, 2, 3].some(up => around.kind(Math.floor(player.pos.x), Math.floor(player.pos.y) + up, Math.floor(player.pos.z)).boxes.length > 0);
    });
    assert.equal(status, 'done', message);
    assert.ok(covered);
    assert.deepEqual(ground(world), []);
    assert.match(message, /dug a hole 3 deep at \(.*The ground is level again/s);
    assert.ok(Math.abs(body.state.y - 64) < 0.01);
    assert.deepEqual(body.keys, []);
});

test('no shelter by day, nor where the ground is hollow', async () => {
    assert.match((await atNight(new SimWorld(), { time: 6000 }, 'takeShelter')).message, /It is day/);
    const world = new SimWorld();
    world.fill(-8, 60, -8, 8, 61, 8, 'air');
    const { status, message } = await atNight(world, {}, 'takeShelter');
    assert.equal(status, 'failed');
    assert.match(message, /no place to dig/);
});

test('what it dug out counts when the edge hides it at the bottom, but not what gives nothing', async () => {
    const hidden = await atNight(new SimWorld(), { time: 22900, seen_from: 63 }, 'takeShelter');
    assert.equal(hidden.status, 'done', hidden.message);
    const world = new SimWorld();
    world.fill(-8, 61, -8, 8, 62, 8, 'clay');
    assert.match((await atNight(world, {}, 'takeShelter')).message, /too few blocks/);
});

test('it goes into no hole that it could not close, and leaves only that one open', async () => {
    const full = Array.from({ length: 36 }, (_, slot) => ({ slot, name: `thing_${slot}`, count: 1 }));
    const { status, message, body, world } = await atNight(new SimWorld(), { items: full }, 'takeShelter');
    assert.equal(status, 'failed');
    assert.match(message, /too few blocks to close it and climb out with/);
    assert.equal(ground(world).length, 3);
    assert.ok(Math.abs(body.state.y - 64) < 0.01);
});

test('a night in a bed that stands there', async () => {
    const world = new SimWorld();
    world.set(2, 64, 5, 'red_bed');
    const { status, message, body } = await atNight(world, {}, 'goToBed');
    assert.equal(status, 'done', message);
    assert.match(message, /slept in the red_bed.*morning/);
    assert.equal(body.sleeping, false);
});

test('by day the bed is not used, and the reason is the one the game gives', async () => {
    const world = new SimWorld();
    world.set(2, 64, 5, 'red_bed');
    const { status, message } = await atNight(world, { time: 3000 }, 'goToBed');
    assert.equal(status, 'failed');
    assert.match(message, /only sleep at night/);
});

test('a bed it carries is put down, and taken along again', async () => {
    const { status, message, body, world } = await atNight(new SimWorld(), { items: [{ slot: 0, name: 'blue_bed', count: 1, block: true }] }, 'goToBed');
    assert.equal(status, 'done', message);
    assert.match(message, /put your blue_bed down.*slept.*took your blue_bed with you/s);
    assert.equal(body.items.find(({ name }) => name === 'blue_bed')?.count, 1);
    assert.deepEqual(ground(world), []);
});

test('no bed in the Nether, and no night without one', async () => {
    const body = new SimNight(new SimWorld(), {}, {});
    const state = body._state.bind(body);
    body._state = () => ({ ...state(), dimension: 'the_nether' });
    const { message } = await new TaskRunner(body, TASKS).run('goToBed', {});
    body.stop();
    assert.match(message, /blows up/);
    assert.match((await atNight(new SimWorld(), {}, 'goToBed')).message, /see no bed, and carry none/);
});

test('for the choice it tells the time, how far a bed is and who is near, and by day only the time', async () => {
    const world = new SimWorld();
    world.set(2, 64, 5, 'red_bed');
    const told = async (time, change) => {
        const body = new SimNight(world, {}, { time });
        try {
            for (let i = 0; i < 20; i++) await body.nextState();
            change?.(body);
            return nightTold(body);
        } finally {
            body.stop();
        }
    };
    assert.match(await told(6000), /^Time: 12:0\d, day, and night in 5 minutes$/);
    assert.match(await told(18000), /^Time: 00:0\d, night, and light again in 5 minutes\nNearest bed you know of: red_bed, [456] blocks away\nEnemies in view: none$/);
    const zombie = { id: 7, type: 'zombie', x: 4, y: 64, z: 3, width: 0.6, height: 1.95, living: true, enemy: true };
    assert.match(await told(13000, body => { body.memory.learn({ world: body.state.world, dimension: 'overworld', types: [], cells: [], entities: [zombie] }); }), /Enemies in view: zombie \d blocks away/);
    assert.match(await told(18000, body => { body.time = null; }), /^Time: not known/);
});
