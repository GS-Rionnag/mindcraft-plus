import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { SimWorld } from './helpers/sim_body.js';
import { SimMiner } from './helpers/sim_miner.js';

/** Runs tasks one after another in a small world: [[name, params], ...]. */
async function play(build, tasks, { start = {}, items = {}, gives_back = null, flows = false, tool = 1, watch = () => {}, prepare = () => {} } = {}) {
    const world = new SimWorld();
    build(world);
    let seed = 17;
    const body = new SimMiner(world, start, () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    body.items = items;
    Object.assign(body, { gives_back, flows, tool });
    prepare(body);
    let fell = 0;
    let top = body.state?.y ?? 64;
    const runner = new TaskRunner(body, TASKS);
    body.on('state', state => {
        top = state.on_ground ? state.y : Math.max(top, state.y);
        fell = Math.max(fell, top - state.y);
        watch(body);
        if (body.trace.length < 6000 || !body.has_control) return;
        body.has_control = false; // five minutes is too long for any of these
        body.emit('control', { bot: false, reason: 'input' });
    });
    const results = [];
    try {
        for (const [name, params = {}] of tasks) results.push({ ...await runner.run(name, params), y: body.state.y, turned: body.turned });
    } finally {
        body.stop();
    }
    return { results, body, world, fell };
}
const down = (distance) => ['digDown', { distance }];
const UP = ['goToSurface'];
const cave = (w, half = 2) => w.fill(-half, 50, -half, half, 52, half, 'air');

test('digDown digs a stair that one can walk back up, and turns the head little', async () => {
    const { results: [dug, back], body, fell } = await play(() => {}, [down(8), ['goTo', { target: { block_loc: [0, 64, 0] }, closeness: 1 }]]);
    assert.equal(dug.status, 'done', dug.message);
    assert.equal(Math.round(dug.y), 56);
    assert.match(dug.message, /8 blocks further down.*begins at \(0, 64, 0\).*You dug 21 grass_block/);
    assert.ok(dug.turned < 450, `turned ${dug.turned.toFixed(0)}`);
    assert.ok(fell < 1.1, `fell ${fell}`);
    assert.equal(back.status, 'done', back.message);
    assert.ok(back.y > 62.9);
    assert.deepEqual(body.keys, []);
});

test('a stair lets go of the jump that kept the player afloat, when they are on land by now', async () => {
    for (const task of [down(3), UP]) {
        const { results: [result] } = await play(w => { if (task === UP) cave(w); }, [task], { start: task === UP ? { y: 50 } : {}, prepare: body => { body.keys = ['jump']; } });
        assert.equal(result.status, 'done', result.message);
    }
});

test('digDown stops before lava, water and a drop, and says so', async () => {
    for (const [what, text] of [['lava', /because of lava at/], ['water', /because of water at/], ['air', /because of a drop at .* at least [23] blocks deep/]]) {
        const { results: [result], body } = await play(w => w.fill(-14, 54, -14, 14, 58, 14, what), [down(12)]);
        assert.equal(result.status, 'failed');
        assert.match(result.message, text);
        assert.ok(body.trace.every(({ y }) => y > 59.9), what);
    }
});

test('digDown goes round what somebody may have built, and does not touch it', async () => {
    const planks = w => w.fill(-1, 56, 4, 1, 62, 5, 'oak_planks');
    const { results: [result], body } = await play(planks, [down(8)]);
    assert.equal(result.status, 'done', result.message);
    const { results: [inside], body: other } = await play(w => w.fill(-5, 63, -5, 5, 63, 5, 'oak_planks'), [down(3)]);
    assert.equal(inside.status, 'failed');
    assert.match(inside.message, /oak_planks at .*, which somebody may have built.*You dug nothing/);
    for (const { broken } of [body, other]) assert.ok(!broken.some(text => text.includes('planks')));
});

test('goToSurface goes the way it came, when it knows that', async () => {
    const { results: [, up], body } = await play(() => {}, [down(8), UP]);
    assert.equal(up.status, 'done', up.message);
    assert.match(up.message, /the way you know/);
    assert.equal(body.broken.length, 21, 'nothing more was dug');
    const { results: [again] } = await play(() => {}, [UP]);
    assert.match(again.message, /in the open already/);
});

test('goToSurface digs a stair up out of a cave, a tunnel, a shaft and from under gravel', async () => {
    const scenes = {
        cave,
        'a wide cave': w => cave(w, 7),
        'a tunnel': w => w.fill(0, 50, 0, 0, 51, 3, 'air'),
        'a shaft open to the sky': w => w.fill(0, 50, 0, 0, 63, 0, 'air'),
        gravel: w => { cave(w); w.fill(-20, 55, -20, 20, 58, 20, 'gravel'); },
    };
    const results = await Promise.all(Object.entries(scenes).map(async ([name, build]) => ({ name, ...await play(build, [UP], { start: { y: 50 } }) })));
    for (const { name, results: [result], fell, body } of results) {
        assert.equal(result.status, 'done', `${name}: ${result.message}`);
        assert.ok(result.y > 62.9, `${name}: y ${result.y}`);
        assert.ok(result.turned < 1700, `${name}: turned ${result.turned.toFixed(0)}`);
        assert.ok(fell < 1.1, `${name}: fell ${fell}`);
        assert.equal(body.buried, 0, `${name}: gravel came down on it`);
    }
});

test('it begins where it stands, also when it remembers air under its feet', async () => {
    // the ground was made since it was last there
    const { results: [result] } = await play(cave, [UP], { start: { x: 0.2, y: 50, z: 0.8 }, prepare: body => {
        const cells = [];
        for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) cells.push(0, x, 49, z);
        body.memory.learn({ world: 'sim', dimension: 'overworld', types: [{ name: 'air' }], cells });
    } });
    assert.equal(result.status, 'done', result.message);
});

test('gravel that comes down late, as on a busy server, does not end the way up', async () => {
    // it lay in the step that was open by then, or in the face, and what it hid was taken for dug
    for (const n of [1, 3, 10, 15, 22]) {
        let seed = 99 + n * 104729;
        const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
        for (let i = 0; i < 9; i++) random();
        let stands = 0; // ticks in which the server does nothing
        const { results: [result], body } = await play(w => {
            cave(w);
            w.fill(-20, 55, -20, 20, 58, 20, 'gravel');
        }, [UP], { start: { y: 50 }, prepare: body => {
            const fall = body._fall;
            body._fall = function () {
                if (stands > 0) return void stands--;
                if (random() < 0.02) stands = 5 + Math.floor(random() * 25);
                fall.call(this);
            };
        } });
        assert.equal(result.status, 'done', `${n}: ${result.message}`);
        // four blocks by hand take 72, and the server may stand still in between. It was 300 and more
        assert.ok(body.buried < 100, `${n}: ${body.buried} ticks with gravel in the face`);
    }
});

test('goToSurface does not dig into water or lava that it sees, nor into a house', async () => {
    for (const [what, text] of [['water', /because of water/], ['lava', /because of lava/], ['oak_planks', /oak_planks at .* somebody may have built/]]) {
        const { results: [result], body } = await play(w => { cave(w); w.fill(-20, 60, -20, 20, 63, 20, what); }, [UP], { start: { y: 50 } });
        assert.equal(result.status, 'failed');
        assert.match(result.message, text);
        assert.ok(!body.broken.some(line => line.includes('planks')));
    }
});

test('digDown digs again where a stair was filled up since', async () => {
    const world = new SimWorld();
    const body = new SimMiner(world);
    const runner = new TaskRunner(body, TASKS);
    try {
        assert.equal((await runner.run('digDown', { distance: 4 })).status, 'done');
        world.fill(-1, 58, 0, 1, 63, 8, 'stone');
        Object.assign(body.player.pos, { x: 0.5, y: 64, z: 0.5 });
        body.yaw = body.pitch = 0;
        body.aim = null; // as the mod, which forgets it between tasks
        await body.nextState();
        const { status, message } = await runner.run('digDown', { distance: 4 });
        assert.equal(status, 'done', message);
        assert.match(message, /4 blocks further down.*You dug .*stone/);
    } finally {
        body.stop();
    }
});

test('a torch goes up on the wall where it gets dark, and only there', async () => {
    const { results: [result], body } = await play(() => {}, [down(24)], { items: { torch: 9 } });
    assert.equal(result.status, 'done', result.message);
    const lit = body.placed.length;
    assert.ok(lit >= 1 && lit <= 5, `${lit} torches`);
    assert.match(result.message, new RegExp(`You placed ${lit} torch`));
    assert.ok(result.turned < 1700, `turned ${result.turned.toFixed(0)}`);
    assert.ok(body.placed.every(text => Number(text.split(',')[1]) < 61), body.placed.join(' '));
    const { body: near } = await play(() => {}, [down(4)], { items: { torch: 9 } });
    assert.equal(near.placed.length, 0);
});

test('the owner stops it in the middle, and nothing stays held', async () => {
    let at = 0;
    const { results: [result], body } = await play(() => {}, [down(20)], { watch: (sim) => {
        if (sim.broken.length !== 4 || at) return;
        at = sim.trace.length;
        sim.has_control = false; // the mod lets go by itself
        sim.keys = [];
        sim.emit('control', { bot: false, reason: 'input' });
    } });
    assert.equal(result.status, 'interrupted');
    assert.equal(body.broken.length, 4);
    assert.deepEqual(body.keys, []);
});

test('goToSurface says so where there is no surface, and to a mod that does not tell the light', async () => {
    for (const [change, text] of [[{ dimension: 'the_nether', sky: 0 }, /no surface/], [{ sky: undefined }, /too old/]]) {
        const { results: [result] } = await play(cave, [UP], { start: { y: 50 }, watch: ({ state }) => Object.assign(state, change) });
        assert.equal(result.status, 'failed');
        assert.match(result.message, text);
    }
});

test('digDown leaves a block alone that holds a door, a torch, a rail or a ladder', async () => {
    const all = (w, name, y) => { for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) w.set(x, y, z, name); };
    for (const name of ['torch', 'rail', 'oak_door facing=north half=lower']) {
        const { results: [result], body } = await play(w => {
            for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) if (x || z) w.set(x, 63, z, 'stone');
            all(w, name, 64);
        }, [down(3)]);
        assert.equal(result.status, 'failed', name);
        assert.deepEqual(body.broken, [], name);
    }
});

test('digDown begins on the block that carries it, not over the edge beside it', async () => {
    const { results: [result], fell } = await play(w => w.fill(-8, 50, 1, 8, 63, 8, 'air'), [down(3)], { start: { x: 0.5, y: 64, z: 1.2 } });
    assert.ok(fell < 1.2, `fell ${fell}`);
    assert.ok(result.y > 60.9, result.message);
});

test('a block that comes back is not dug for ever', async () => {
    for (const ticks of [2, 3, 5, 8]) for (const [task, start] of [[down(3), {}], [UP, { y: 50 }]]) {
        const { results: [result], body } = await play(w => { if (task === UP) cave(w); }, [task], { gives_back: ticks, start });
        assert.equal(result.status, 'failed');
        assert.match(result.message, /comes back when you dig it/);
        assert.ok(body.broken.length <= 6, `${body.broken.length}`);
        assert.match(result.message, /You dug nothing/, `after ${ticks} ticks`);
    }
});

test('a block that comes back once, as on a server that lags, is dug again', async () => {
    for (let nth = 0; nth < 12; nth++) for (const ticks of [2, 6]) {
        const watch = (body) => { body.gives_back = body.broken.length === nth ? ticks : null; };
        const { results: [result] } = await play(() => {}, [down(4)], { watch });
        // one that comes back under its feet it does not dig
        if (ticks > 2 && / could not step to /.test(result.message)) continue;
        assert.equal(result.status, 'done', `block ${nth}, after ${ticks} ticks: ${result.message}`);
    }
});

test('gravel that slides over the stone it digs does not make it take that for dug, nor for a block that comes back', async () => {
    for (const [what, thick] of [['gravel', 3], ['gravel', 4], ['gravel', 5], ['sand', 4]]) for (const yaw of [0, 90, 180, -90]) {
        const { results: [result], body } = await play(w => w.fill(-14, 63 - thick, -14, 14, 63, 14, what), [down(9)], { start: { yaw } });
        assert.equal(result.status, 'done', `${what} ${thick}, ${yaw}: ${result.message}`);
        assert.equal(Number(/(\d+) grass_block/.exec(result.message)[1]), body.broken.filter(text => text.endsWith('grass_block')).length, result.message);
    }
});

test('lava that shows while it walks stops it and it goes back', async () => {
    // beside the upper blocks of the third step
    for (const y of [61, 62]) for (const x of [-1, 1]) {
        const { results: [result], body } = await play(w => w.set(x, y, 3, 'lava'), [down(8)]);
        assert.equal(result.status, 'failed', result.message);
        assert.match(result.message, /because of lava/);
        assert.ok(body.trace.every(({ z }) => z < 2.7), `went on to ${Math.max(...body.trace.map(({ z }) => z))}`);
    }
});

/** Stone all around, and lava in one place. */
const lava = (...at) => w => {
    w.fill(-14, 30, -14, 14, 63, 14, 'stone');
    w.fill(0, 40, -6, 0, 42, 0, 'air');
    w.set(...at, 'lava');
};

test('lava that a stair down opens does not reach it, and it climbs out', async () => {
    for (const at of [[-1, 60, 6], [0, 60, 7], [0, 61, 6]]) for (const tool of [1.5, 3.6]) {
        const { results: [result], body } = await play(lava(...at), [down(8)], { flows: true, tool });
        assert.equal(result.status, 'failed', result.message);
        assert.match(result.message, /because of lava.*You went back up from it.*You are at \(0, 64, 0\)/);
        assert.doesNotMatch(result.message, /you can walk back up/);
        assert.equal(body.in_lava, 0, `${at}`);
    }
});

test('goToSurface closes the hole to lava that it opened, and says so', async () => {
    for (const at of [[1, 46, 5], [0, 48, 7], [0, 44, 3]]) {
        const { results: [result], body } = await play(lava(...at), [UP], { start: { y: 40 }, flows: true, tool: 1.5 });
        assert.match(result.message, /because of lava.*You closed the hole to the lava with 1 cobblestone/);
        assert.equal(body.in_lava, 0, `${at}`);
    }
});

test('goToSurface does not dig under hanging gravel, gets out of a closed hole, and crosses a flat hall', async () => {
    const stone = w => w.fill(-14, 30, -14, 14, 62, 14, 'stone');
    const { results: [gravel], body } = await play(w => {
        stone(w);
        w.fill(-2, 40, -3, 2, 41, 3, 'air');
        w.fill(-9, 42, -9, 9, 44, 9, 'gravel');
    }, [UP], { start: { y: 40 } });
    assert.match(gravel.message, /because of gravel at .*, which would come down on you/);
    assert.equal(body.buried, 0);
    const { results: [hole] } = await play(w => { stone(w); w.fill(0, 58, 0, 0, 59, 0, 'air'); }, [UP], { start: { y: 58 } });
    assert.equal(hole.status, 'done', hole.message);
    const { results: [hall] } = await play(w => { stone(w); w.fill(-13, 50, -13, 13, 55, 13, 'air'); }, [UP], { start: { y: 50 } });
    assert.equal(hall.status, 'done', hall.message);
});

test('digDown does not step on sand that has nothing under it', async () => {
    const { results: [result], fell } = await play(w => { w.fill(-9, 40, -9, 9, 59, 9, 'air'); w.fill(-9, 60, -9, 9, 60, 9, 'gravel'); }, [down(6)]);
    assert.equal(result.status, 'failed');
    assert.ok(fell < 1.1, `fell ${fell}`);
});
