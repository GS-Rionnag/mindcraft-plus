import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { ClientBody } from '../../src/body/client_body.js';
import { ClientLink, clientConfig } from '../../src/body/client_link.js';
import { WorldMemory } from '../../src/body/memory.js';
import { lineOver } from '../../src/body/skills/ground.js';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { FakeBody, START, world } from './helpers/fake_body.js';

// ---- the link ----

const TOKEN = 'a'.repeat(64);

async function withLink(fn) {
    const link = new ClientLink({ port: 0, token: TOKEN });
    await link.listen();
    try {
        await fn(link, (headers) => new Promise((resolve) => {
            const socket = new WebSocket(`ws://127.0.0.1:${link.port}/`, { headers });
            socket.once('open', () => resolve(socket));
            socket.once('error', () => resolve(null));
        }));
    } finally {
        await link.close();
    }
}

test('the link takes one mod with the token, and nobody else', async () => {
    await withLink(async (link, connect) => {
        assert.equal(link.server.address().address, '127.0.0.1');
        assert.equal(await connect({}), null, 'no token');
        assert.equal(await connect({ authorization: `Bearer ${'b'.repeat(64)}` }), null, 'wrong token');
        assert.equal(await connect({ authorization: `Bearer ${TOKEN}`, origin: 'http://localhost:8080' }), null, 'a web page');
        assert.ok(await connect({ authorization: `Bearer ${TOKEN}` }));
        assert.equal(await connect({ authorization: `Bearer ${TOKEN}` }), null, 'a second one');
    });
});

test('nothing that comes after the hello of another version is passed on', async () => {
    await withLink(async (link, connect) => {
        const events = [];
        link.on('event', event => events.push(event));
        const mod = await connect({ authorization: `Bearer ${TOKEN}` });
        const closed = new Promise(resolve => { mod.once('close', resolve); });
        // in one piece, as when Node was busy
        mod._socket.cork();
        mod.send(JSON.stringify({ event: 'hello', protocol: 6 }));
        for (let i = 0; i < 5; i++) mod.send(JSON.stringify({ event: 'state', world: 'server:play.example.net#1' }));
        mod._socket.uncork();
        await closed;
        assert.deepEqual(events, []);
    });
});

test('questions are answered by id, refused with the mod\'s reason, and fail when it disconnects', async () => {
    await withLink(async (link, connect) => {
        const mod = await connect({ authorization: `Bearer ${TOKEN}` });
        mod.on('message', data => {
            const { id, op } = JSON.parse(data.toString());
            if (op === 'inventory') mod.send(JSON.stringify({ id, items: [], selected: 3 }));
            if (op === 'hold') mod.send(JSON.stringify({ id, error: 'The owner has control.' }));
            if (op === 'view') mod.terminate();
        });
        assert.equal((await link.ask('inventory')).selected, 3);
        await assert.rejects(link.ask('hold', { keys: [] }), /owner has control/);
        await assert.rejects(link.ask('view'), /disconnected/);
        await assert.rejects(link.ask('view'), /not connected/);
    });
});

test('the token is made once and kept', () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'mindcraft-client-'));
    try {
        const file = path.join(folder, 'sub', 'client.json');
        const config = clientConfig(file);
        assert.ok(existsSync(file));
        assert.equal(config.token.length, 64);
        assert.deepEqual(clientConfig(file), config);
    } finally {
        rmSync(folder, { recursive: true });
    }
});

// ---- memory ----

const GRASS = { name: 'grass_block', bottom: 0, top: 1 };
const look = (cells, { world = 'a', dimension = 'overworld', types = [GRASS, { name: 'air' }], entities } = {}) => ({ world, dimension, types, cells, entities });

test('memory keeps the newest look at a place, seen air too, and tells what changed', () => {
    const memory = new WorldMemory();
    memory.enter('a', 'overworld');
    const changes = [];
    memory.on('changed', blocks => changes.push(...blocks));
    assert.equal(memory.get(3, 64, -5), undefined);
    memory.learn(look([0, 3, 64, -5]));
    const { seen_at, ...block } = memory.get(3, 64, -5);
    assert.deepEqual(block, { x: 3, y: 64, z: -5, ...GRASS });
    assert.ok(Math.abs(Date.now() - seen_at) < 100);
    memory.learn(look([0, 3, 64, -5]));
    assert.deepEqual(changes, [], 'the first look and the same again are no change');
    memory.learn(look([1, 3, 64, -5]));
    assert.equal(memory.get(3, 64, -5).name, 'air');
    assert.deepEqual(changes, [[3, 64, -5]]);
    assert.equal(memory.get(3, 65, -5), undefined, 'its neighbour is still unknown');
});

test('memory is kept for each world and dimension, and shared between none', () => {
    const memory = new WorldMemory();
    memory.enter('a', 'overworld');
    memory.learn(look([0, 1, 64, 1]));
    for (const [world, dimension] of [['a', 'the_nether'], ['b', 'overworld']]) {
        memory.enter(world, dimension);
        assert.equal(memory.get(1, 64, 1), undefined);
        assert.equal(memory.nearest('grass_block', { x: 0, y: 64, z: 0 }), undefined);
    }
    memory.learn(look([0, 2, 64, 2])); // still on its way when the player had left
    assert.equal(memory.get(2, 64, 2), undefined);
    memory.enter('a', 'overworld');
    assert.equal(memory.get(1, 64, 1).name, 'grass_block');
    assert.equal(memory.get(2, 64, 2).name, 'grass_block');
});

test('memory has a bound, and lets go of what was looked at longest ago', () => {
    const memory = new WorldMemory({ max_sections: 20 });
    memory.enter('a', 'overworld');
    for (let i = 0; i < 100; i++) {
        memory.learn(look([0, i * 16, 64, 0]));
        for (const section of memory.place.sections.values()) section.last -= 1; // time passes
    }
    assert.ok(memory.count <= 20 && memory.count === memory.place.sections.size, `${memory.count}`);
    assert.equal(memory.get(0, 64, 0), undefined);
    assert.ok(memory.get(99 * 16, 64, 0));
});

test('memory finds the nearest of a type, also far out and below zero, and where entities were last', () => {
    const memory = new WorldMemory();
    memory.enter('a', 'overworld');
    memory.learn(look([0, -300, -60, 700, 0, -40, -60, 7, 1, 0, 64, 0], { types: [{ name: 'gold_block', bottom: 0, top: 1 }, { name: 'air' }] }));
    const from = { x: 0, y: 64, z: 0 };
    assert.deepEqual([memory.nearest('gold_block', from)].map(({ x, y, z }) => [x, y, z]), [[-40, -60, 7]]);
    assert.equal(memory.nearest('gold_block', from, 50), undefined);
    assert.equal(memory.nearest('diamond_ore', from), undefined);
    memory.learn(look([], { entities: [{ id: 7, type: 'cow', x: 1, y: 64, z: 1 }] }));
    memory.learn(look([], { entities: [{ id: 7, type: 'cow', x: 5, y: 64, z: 1 }] }));
    assert.equal(memory.entity(7).x, 5);
    assert.equal(memory.entities.length, 1);
});

// ---- the ground ----

const line = (changes, length = 5, from = START) => {
    const get = world(changes);
    return lineOver({ get: (...at) => get(...at) ?? undefined }, from, { x: from.x, z: from.z + length });
};

test('open ground, plants, slabs, steps and a drop of one block can be walked', () => {
    assert.equal(line().problem, undefined);
    assert.equal(line({ '0,64,3': 'short_grass' }).problem, undefined);
    assert.deepEqual(line({ '0,64,3': 'stone_slab' }).rises, []);
    const step = line({ '0,64,3': 'stone' });
    assert.equal(step.problem, undefined);
    assert.ok(step.rises.length === 1 && step.rises[0] > 2 && step.rises[0] <= 2.5, 'where the body meets it');
    const lower = {};
    for (let z = 3; z < 9; z++) for (let x = -1; x < 2; x++) Object.assign(lower, { [`${x},63,${z}`]: 'air' });
    assert.equal(line(lower).floor, 63);
    assert.equal(line({ '1,63,3': 'air', '1,62,3': 'air' }, 5, { ...START, x: 0.8 }).problem, undefined, 'beside a hole');
});

test('walls, holes, liquids, low ceilings and things that hurt end a straight line', () => {
    assert.match(line({ '0,64,3': 'stone', '0,65,3': 'stone' }).problem, /stone in the way at \(0, 65, 3\)/);
    assert.match(line({ '0,65,3': 'stone' }).problem, /stone in the way at \(0, 65, 3\)/);
    assert.match(line({ '0,64,3': 'oak_fence' }).problem, /oak_fence in the way/);
    assert.match(line({ '0,63,3': 'air', '0,62,3': 'air' }).problem, /a drop/);
    assert.match(line({ '0,63,3': 'water' }).problem, /water/);
    assert.match(line({ '0,63,3': 'lava' }).problem, /lava/);
    assert.match(line({ '0,63,3': 'magma_block' }).problem, /magma_block/);
    assert.match(line({ '1,64,3': 'cactus' }, 5, { ...START, x: 0.8 }).problem, /cactus/, 'brushed past');
    assert.match(line({ '0,64,3': 'stone', '0,66,2': 'stone' }).problem, /over your head/, 'no room to jump up');
});

test('what was not seen counts as unknown, and not as air or ground', () => {
    for (const hidden of ['0,63,3', '0,64,3', '0,65,3']) assert.ok(line({ [hidden]: null }).unseen, hidden);
    assert.ok(line({ '0,63,3': 'air', '0,62,3': null }).unseen, 'the bottom of a hole');
    assert.ok(line({ '0,64,3': 'stone', '0,66,2': null }).unseen, 'the room over a jump');
    assert.equal(line({ '0,63,0': null, '0,64,0': null, '0,65,0': null }).problem, undefined, 'where one stands');
});

// ---- skills, on a body in a small simulated world ----

async function withBody(options, fn) {
    const body = new FakeBody(options);
    try {
        await fn(body, new TaskRunner(body, TASKS));
    } finally {
        clearInterval(body.timer);
    }
}

const until = async (body, done) => { while (!done(await body.nextState())); };

test('goTo walks to a spot in sight, lets go of the keys and reports', async () => {
    await withBody({}, async (body, runner) => {
        const result = await runner.run('goTo', { target: { block_loc: [0, 64, 14] }, closeness: 1 });
        assert.equal(result.status, 'done');
        assert.match(result.message, /You walked to/);
        assert.ok(Math.abs(body.state.z - 14.5) < 1.3, `ended at ${body.state.z}`);
        assert.deepEqual(body.keys, []);
        assert.ok(body.has_control, 'the driver decides when to hand control back');
    });
});

test('goTo says why it cannot get somewhere, and stays away from the hole', async () => {
    const blocks = {};
    for (let z = 6; z < 12; z++) for (let x = -90; x < 91; x++) for (const y of [57, 58, 59, 60, 61, 62, 63]) blocks[`${x},${y},${z}`] = 'air';
    for (let z = -20; z < 6; z++) for (const x of [-9, 9]) for (const y of [64, 65, 66]) blocks[`${x},${y},${z}`] = 'stone';
    for (let x = -9; x < 10; x++) for (const y of [64, 65, 66]) blocks[`${x},${y},-20`] = 'stone';
    await withBody({ blocks }, async (body, runner) => {
        const result = await runner.run('goTo', { target: { block_loc: [0, 64, 14] }, closeness: 1 });
        assert.equal(result.status, 'failed');
        assert.match(result.message, /could not get to .*no way there/);
        assert.ok(body.state.z < 6.2, `ended at ${body.state.z}`);
    });
});

test('goTo goes by what was seen before when it is out of view', async () => {
    await withBody({}, async (body, runner) => {
        body.blocksAt = () => Promise.resolve([]);
        body.memory.nearest = (name) => ({ name, x: 0, y: 64, z: 14, seen_at: Date.now() - 60000 });
        const result = await runner.run('goTo', { target: { block_type: 'gold_block' }, closeness: 1 });
        assert.equal(result.status, 'done');
        assert.ok(Math.abs(body.state.z - 14.5) < 1.3, `ended at ${body.state.z}`);
        assert.match(result.message, /no longer there/, 'it is told that the gold is gone');
    });
});

test('looking for something that is not in view says so, without knowing more', async () => {
    await withBody({}, async (body, runner) => {
        assert.match((await runner.run('lookAt', { target: { block_type: 'diamond_ore' } })).message, /do not see any diamond_ore/);
    });
});

test('the owner stops a task, nothing runs until allowed, and resume starts it again from there', async () => {
    await withBody({}, async (body, runner) => {
        const reasons = [];
        runner.on('stopped', reason => reasons.push(reason));
        const running = runner.run('goTo', { target: { block_loc: [0, 64, 14] }, closeness: 1 });
        await until(body, state => state.z > 4);
        body.owner('input');
        assert.equal((await running).status, 'interrupted');
        const stopped_at = body.state.z;
        assert.equal((await runner.run('lookAt', { target: { block_loc: [0, 64, 14] } })).status, 'refused');
        assert.equal(body.has_control, false);
        assert.deepEqual(reasons, ['input']);

        const result = await runner.resume();
        assert.equal(result.name, 'goTo');
        assert.equal(result.status, 'done');
        assert.ok(stopped_at < 9 && Math.abs(body.state.z - 14.5) < 1.3);
        assert.equal(await runner.resume(), null, 'only once');
    });
});

test('a new task takes the place of the running one, and a new request forgets nothing it should not', async () => {
    await withBody({}, async (body, runner) => {
        const first = runner.run('goTo', { target: { block_loc: [0, 64, 40] } });
        await until(body, state => state.z > 2);
        const second = runner.run('lookAt', { target: { block_loc: [0, 64, 5] } });
        assert.equal((await first).status, 'interrupted');
        assert.equal((await second).status, 'done');
        assert.equal(runner.unfinished, null, 'the driver ended it, not the owner');
    });
});

test('a walk waits while the owner has chat open', async () => {
    await withBody({}, async (body, runner) => {
        const running = runner.run('goTo', { target: { block_loc: [0, 64, 14] } });
        await until(body, state => state.z > 3);
        body.state.waiting_for = 'chat';
        for (let i = 0; i < 100; i++) await body.nextState();
        const waited_at = body.state.z;
        assert.ok(waited_at < 6);
        delete body.state.waiting_for;
        assert.match((await running).message, /You walked to/);
    });
});

test('the body hands control over when the client disconnects', () => {
    const link = new EventEmitter();
    const body = new ClientBody(link);
    const events = [];
    body.on('control', event => events.push(event));
    link.emit('event', { event: 'control', bot: true, reason: 'taken' });
    link.emit('event', { event: 'state', x: 1 });
    link.emit('disconnected');
    assert.deepEqual(events, [{ bot: true, reason: 'taken' }, { bot: false, reason: 'disconnected' }]);
    assert.equal(body.state, null);
});

test('what was seen before a death, or before it left the game, counts as seen before it was away', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 1000 });
    const link = new EventEmitter();
    const body = new ClientBody(link);
    const be = (more) => {
        t.mock.timers.tick(1000);
        link.emit('event', { event: 'state', world: 'server:a', dimension: 'overworld', x: 0, y: 64, z: 0, ...more });
        return body.memory.back_at;
    };
    assert.equal(be(), 2000);
    assert.equal(be(), 2000, 'only walking about');
    assert.equal(be({ dead: true }), 4000);
    assert.equal(be(), 4000);
    link.emit('disconnected');
    assert.equal(be(), 6000);
});
