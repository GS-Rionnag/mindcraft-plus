import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { ClientBody } from '../../src/body/client_body.js';
import { ClientLink, clientConfig } from '../../src/body/client_link.js';
import { SeenBlocks, stripPositions, walkProblem } from '../../src/body/skills/ground.js';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';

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

// ---- the ground ----

/** A flat world of grass at y 63, with changes as {'x,y,z': name or null for not seen}. Feet are at 64. */
const world = (changes = {}) => (x, y, z) => {
    const change = changes[`${x},${y},${z}`];
    if (change === null) return null;
    const name = change ?? (y <= 63 ? 'grass_block' : 'air');
    if (name === 'air' || name === 'short_grass') return { x, y, z, name };
    if (name === 'water' || name === 'lava') return { x, y, z, name, liquid: true };
    return { x, y, z, name, bottom: 0, top: name.endsWith('_slab') ? 0.5 : name.endsWith('_fence') ? 1.5 : 1 };
};

const START = { x: 0.5, y: 64, z: 0.5 };
const SOUTH = { x: 0, z: 1 };

function problem(changes, length = 5, from = START) {
    const get = world(changes);
    const seen = new SeenBlocks(stripPositions(from, SOUTH, length).map(at => get(...at)).filter(block => block));
    return walkProblem(seen, from, SOUTH, length);
}

test('open ground, plants, slabs and a drop of one block can be walked', () => {
    assert.equal(problem(), null);
    assert.equal(problem({ '0,64,3': 'short_grass' }), null);
    assert.equal(problem({ '0,64,3': 'stone_slab' }), null);
    const lower = {};
    for (let z = 3; z < 9; z++) for (let x = -1; x < 2; x++) Object.assign(lower, { [`${x},63,${z}`]: 'air' });
    assert.equal(problem(lower), null);
    assert.equal(problem({ '1,63,3': 'air', '1,62,3': 'air' }, 5, { ...START, x: 0.8 }), null, 'beside a hole');
});

test('walls, steps up, holes, liquids and things that hurt are not walked into', () => {
    assert.match(problem({ '0,64,3': 'stone' }).problem, /stone, a step up/);
    assert.match(problem({ '0,64,3': 'stone', '0,65,3': 'stone' }).problem, /stone in the way at \(0, 64, 3\)/);
    assert.match(problem({ '0,65,3': 'stone' }).problem, /stone in the way at \(0, 65, 3\)/);
    assert.match(problem({ '0,64,3': 'oak_fence' }).problem, /oak_fence in the way/);
    assert.match(problem({ '0,63,3': 'air', '0,62,3': 'air' }).problem, /a drop/);
    assert.match(problem({ '0,63,3': 'water' }).problem, /water/);
    assert.match(problem({ '0,63,3': 'lava' }).problem, /lava/);
    assert.match(problem({ '0,63,3': 'magma_block' }).problem, /magma_block/);
    assert.match(problem({ '1,64,3': 'cactus' }, 5, { ...START, x: 0.8 }).problem, /cactus/, 'brushed past');
});

test('what was not seen counts as unknown, and not as air or ground', () => {
    for (const hidden of ['0,63,3', '0,64,3', '0,65,3']) {
        const found = problem({ [hidden]: null });
        assert.ok(found?.unseen, hidden);
    }
    assert.ok(problem({ '0,63,3': 'air', '0,62,3': null }).unseen, 'the bottom of a hole');
    assert.equal(problem({ '0,63,0': null, '0,64,0': null, '0,65,0': null }), null, 'where one stands');
});

// ---- skills, on a body in a small simulated world ----

class FakeBody extends EventEmitter {
    constructor({ blocks = {}, view = { blocks: {}, entities: [] } } = {}) {
        super();
        this.world = world(blocks);
        this.seen = view;
        this.state = { ...START, eye: 65.62, yaw: 0, pitch: 0, on_ground: true, health: 20, food: 20 };
        this.keys = [];
        this.has_control = false;
        this.log = [];
        this.timer = setInterval(() => this.tick(), 1);
    }

    tick() {
        const { state } = this;
        if (this.aim) Object.assign(state, this.aim(state));
        state.aimed = !!this.aim;
        if (this.has_control && !state.waiting_for && this.keys.includes('forward')) {
            const speed = this.keys.includes('sprint') ? 0.28 : 0.2;
            state.x -= Math.sin(state.yaw * Math.PI / 180) * speed;
            state.z += Math.cos(state.yaw * Math.PI / 180) * speed;
        }
        this.emit('state', { ...state });
    }

    nextState() { return new Promise(resolve => { this.once('state', resolve); }); }
    view() { return Promise.resolve(this.seen); }
    blocksAt(positions) { return Promise.resolve(positions.map(at => this.world(...at)).filter(block => block)); }
    aimAt({ x, z }) { return this._act('aimAt', () => { this.aim = s => ({ yaw: Math.atan2(-(x - s.x), z - s.z) * 180 / Math.PI }); }); }
    aimAlong(yaw) { return this._act('aimAlong', () => { this.aim = () => ({ yaw }); }); }
    hold(keys) { return this._act('hold', () => { this.keys = keys; }); }
    takeControl() { this.has_control = true; this.log.push('take'); return Promise.resolve(); }
    releaseControl() { this.owner('released'); return Promise.resolve(); }

    _act(name, act) {
        if (!this.has_control) return Promise.reject(new Error('The owner has control.'));
        act();
        return Promise.resolve();
    }

    /** The owner takes control, as the mod does it: every key is let go first. */
    owner(reason) {
        this.keys = [];
        this.has_control = false;
        this.emit('control', { bot: false, reason });
    }
}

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

test('goTo stops before a hole and before ground it cannot see', async () => {
    for (const ground of ['air', null]) {
        const blocks = {};
        for (let z = 6; z < 9; z++) for (let x = -1; x < 2; x++) for (const y of [61, 62, 63]) blocks[`${x},${y},${z}`] = ground;
        await withBody({ blocks }, async (body, runner) => {
            const result = await runner.run('goTo', { target: { block_loc: [0, 64, 14] } });
            assert.match(result.message, ground ? /a drop/ : /have not seen/);
            assert.ok(body.state.z < 5.9, `ended at ${body.state.z}`);
        });
    }
});

test('goTo does not walk to a place it cannot see', async () => {
    await withBody({ blocks: { '0,64,14': null, '0,63,14': null } }, async (body, runner) => {
        assert.match((await runner.run('goTo', { target: { block_loc: [0, 64, 14] } })).message, /cannot see/);
        assert.equal(body.state.z, START.z);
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
