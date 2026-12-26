import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TASKS } from '../../src/body/skills/index.js';
import { bestTool, digProblem } from '../../src/body/skills/mine.js';
import { meant } from '../../src/body/skills/names.js';
import { pickFood } from '../../src/body/skills/use.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { START, world } from './helpers/fake_body.js';
import { SimWorld } from './helpers/sim_body.js';
import { SimMiner } from './helpers/sim_miner.js';
import { MiningBody } from './helpers/mining_body.js';

async function withBody(options, fn) {
    const body = new MiningBody(options);
    try {
        await fn(body, new TaskRunner(body, TASKS));
    } finally {
        clearInterval(body.timer);
    }
}
const collect = (runner, type, num) => runner.run('collectBlocks', { type, num });
const count = (body, name) => body.items.filter(item => item.name === name).reduce((sum, item) => sum + item.count, 0);

test('names mean what a person means by them', () => {
    const all = ['oak_log', 'birch_log', 'stripped_oak_log', 'crimson_stem', 'mushroom_stem', 'grass_block', 'short_grass', 'dirt', 'stone', 'cobblestone',
        'coal_ore', 'deepslate_coal_ore', 'coal_block', 'iron_block', 'oak_leaves', 'sand'];
    const names = (type) => all.filter(meant(type));
    for (const wood of ['wood', 'logs', 'a tree'.slice(2), 'Trees']) assert.deepEqual(names(wood), ['oak_log', 'birch_log', 'crimson_stem'], wood);
    assert.deepEqual(names('oak'), ['oak_log']);
    assert.deepEqual(names('oak logs'), ['oak_log']);
    assert.deepEqual(names('grass'), ['grass_block']);
    assert.deepEqual(names('minecraft:short_grass'), ['short_grass']);
    assert.deepEqual(names('dirt'), ['grass_block', 'dirt']);
    assert.deepEqual(names('stone'), ['stone']);
    assert.deepEqual(names('cobblestone'), ['stone', 'cobblestone']);
    assert.deepEqual(names('coal'), ['coal_ore', 'deepslate_coal_ore']);
    assert.deepEqual(names('coal_ore'), ['coal_ore', 'deepslate_coal_ore']);
    assert.deepEqual(names('coal_block'), ['coal_block']);
    assert.deepEqual(names('leaves'), ['oak_leaves']);
});

test('what is not safe to dig is left alone', () => {
    const problem = (at, changes = {}, state = START) => {
        const get = world(changes);
        return digProblem(state, get(...at).name, at, (...where) => get(...where) ?? undefined);
    };
    assert.equal(problem([0, 63, 2]), null);
    assert.match(problem([0, 63, 0]), /stand on/);
    assert.match(problem([1, 63, 0], {}, { ...START, x: 0.8 }), /stand on/, 'with one foot');
    assert.match(problem([0, 63, 2], { '0,63,3': 'lava' }), /lava/);
    assert.match(problem([0, 63, 2], { '0,62,2': 'lava' }), /lava/, 'under it');
    assert.match(problem([0, 63, 2], { '1,63,2': 'water' }), /water/);
    assert.match(problem([0, 66, 0], { '0,66,0': 'stone', '0,67,0': 'gravel' }), /gravel would fall/);
    assert.match(problem([0, 66, 0], { '0,66,0': 'sand' }), /fall on you/);
    assert.equal(problem([1, 65, 0], { '1,65,0': 'stone', '1,66,0': null }, { ...START, x: 0.7000001 }), null, 'one that the body stands against is not over the head');
    assert.match(problem([0, 66, 0], { '0,66,0': 'stone', '0,67,0': null }), /cannot see what is above/);
    assert.equal(problem([0, 66, 0], { '0,66,0': 'oak_log', '0,67,0': null }), null, 'a tree');
    assert.equal(problem([0, 65, 0], { '0,65,0': 'tall_grass', '0,66,0': null }), null, 'a plant that one stands in');
    assert.equal(problem([0, 64, 2], { '0,64,2': 'sand', '0,65,2': 'sand' }), null, 'sand that falls beside one');
});

test('the best tool in the hotbar is taken, and none is worn for nothing', () => {
    const tool = (slot, speed, correct, wears = true) => ({ slot, speed, correct, wears });
    assert.deepEqual(bestTool({ needs_tool: true, tools: [tool(0, 1, false), tool(3, 2, true), tool(5, 6, true), tool(12, 8, true)] }, 0), { slot: 5 });
    assert.match(bestTool({ needs_tool: true, tools: [tool(0, 1, false), tool(12, 8, true)] }, 0).problem, /not in your hotbar/);
    assert.match(bestTool({ needs_tool: true, tools: [tool(0, 1, false)] }, 0).problem, /better tool/);
    assert.deepEqual(bestTool({ needs_tool: false, tools: [tool(0, 1, false), tool(1, 1, false, false), tool(2, 1, false, false)] }, 0), { slot: 1 });
    assert.deepEqual(bestTool({ needs_tool: false, tools: [tool(1, 1, false, false), tool(2, 1, false, false)] }, 2), { slot: 2 });
});

test('collectBlocks counts what arrived, lets go of the button and does not dig where it stands', async () => {
    await withBody({}, async (body, runner) => {
        const result = await collect(runner, 'grass', 3);
        assert.equal(result.status, 'done', result.message);
        assert.match(result.message, /3 dirt arrived/);
        assert.equal(count(body, 'dirt'), 3);
        assert.deepEqual(body.keys, []);
        assert.ok(!body.broken.includes('0,63,0,grass_block'));
    });
});

test('the head turns only to what it digs, where drops are and where more can be', async () => {
    await withBody({ blocks: { '0,64,3': 'oak_log', '1,64,3': 'oak_log', '0,65,3': 'oak_log' } }, async (body, runner) => {
        const aimed = [];
        for (const name of ['aimAt', 'aimAlong']) {
            const real = body[name].bind(body);
            body[name] = (...given) => {
                if (!body.keys.includes('forward')) aimed.push([name, ...given]);
                return real(...given);
            };
        }
        const result = await collect(runner, 'wood', 3);
        assert.equal(result.status, 'done', result.message);
        // at the logs, and to where the drops are
        assert.ok(aimed.length <= 6, JSON.stringify(aimed));
    });
});

test('it looks up a trunk that leaves hide, also where it saw air long before the tree was there', async () => {
    const tree = { '0,64,3': 'oak_log', '0,65,3': 'oak_log', '0,66,3': 'oak_log', '0,67,3': 'oak_log', '1,67,3': 'oak_leaves', '-1,67,3': 'oak_leaves' };
    await withBody({ blocks: tree }, async (body, runner) => {
        const below = () => Math.hypot(body.state.x - 0.5, body.state.z - 3.5) < 0.6;
        const hidden = (x, y, z) => x === 0 && z === 3 && y >= 66 && !below();
        const [get, view] = [body.memory.get, body.view.bind(body)];
        body.memory.get = (x, y, z) => hidden(x, y, z) ? { x, y, z, name: 'air', seen_at: Date.now() - 60000 } : get(x, y, z);
        body.view = async () => {
            const seen = await view();
            const logs = seen.blocks.oak_log;
            if (logs) logs.nearest = logs.nearest.filter(at => !hidden(...at));
            return seen;
        };
        const result = await collect(runner, 'wood', 4);
        assert.equal(result.status, 'done', result.message);
    });
});

/** Collects in a world where things fall, collide and are hidden. @returns the result, the body, and how far it went and for how many states. */
async function collectIn(build, type, num, seed = 1, start = {}, late = null, ground = undefined, full = false) {
    const sim = new SimWorld(ground);
    build(sim);
    const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    if (start === 'anywhere') start = { x: 0.5 + (random() - 0.5) * 0.8, z: 0.5 + (random() - 0.5) * 0.8 };
    const body = new SimMiner(sim, start, random);
    body.full = full;
    let far = 0;
    let lowest = Infinity;
    body.on('state', ({ x, y, z }) => {
        lowest = Math.min(lowest, y);
        far = Math.max(far, Math.hypot(x - 0.5, z - 0.5));
        if (body.trace.length < 2400 || !body.has_control) return;
        body.has_control = false; // two minutes is too long for any of these
        body.emit('control', { bot: false, reason: 'input' });
    });
    if (late) { // it has seen the empty place, and then something grew there
        for (let i = 0; i < 60; i++) await body.nextState();
        await late(sim, body);
    }
    try {
        const { status, message } = await collect(new TaskRunner(body, TASKS), type, num);
        return { status, message, body, far, lowest, states: body.trace.length };
    } finally {
        body.stop();
    }
}

/** An oak as the game grows it. With 4 logs its leaves hang at head height. */
function oak(sim, x, z, logs, y = 64) {
    sim.fill(x - 2, y + logs - 3, z - 2, x + 2, y + logs - 2, z + 2, 'oak_leaves');
    sim.fill(x - 1, y + logs - 1, z - 1, x + 1, y + logs, z + 1, 'oak_leaves');
    sim.fill(x, y, z, x, y + logs - 1, z, 'oak_log');
}

test('from in a hole it goes to a drop on the grass, and not far away in search of it', async () => {
    const build = sim => { sim.set(0, 63, 0, 'air'); sim.set(0, 64, 3, 'oak_log'); };
    const results = await Promise.all([1, 2, 3].map(seed => collectIn(build, 'wood', 1, seed, { y: 63 })));
    for (const { status, message, far, states } of results) {
        assert.equal(status, 'done', message);
        assert.ok(far < 6 && states < 400, `went ${far.toFixed(0)} blocks away, ${states} states`);
    }
});

test('a tree whose leaves hang at head height gives its wood', async () => {
    const grow = sim => oak(sim, 4, 6, 4);
    for (const [build, late] of [[grow, null], [() => {}, grow]]) {
        const { status, message, far } = await collectIn(build, 'wood', 4, 1, {}, late);
        assert.equal(status, 'done', `${late ? 'where it saw air before: ' : ''}${message}`);
        assert.ok(far < 16, `went ${far.toFixed(0)} blocks away`);
    }
});

const slope = (x, z) => 63 + Math.max(0, Math.floor(z / 4));
const HARD = {
    'a rock face': [sim => sim.fill(-12, 64, 4, 12, 70, 12, 'stone'), 'stone', 1000],
    'a hillside': [sim => sim.fill(-12, 64, 4, 12, 68, 12, 'dirt'), 'dirt', 1000],
    'a wood on a slope': [sim => [[4, 6, 4], [-1, 9, 5], [5, 12, 4], [0, 15, 5], [-5, 13, 4]].forEach(([x, z, logs]) => oak(sim, x, z, logs, slope(x, z) + 1)), 'wood', 2000, slope],
};
for (const [name, [build, type, longest, ground]] of Object.entries(HARD)) {
    test(`${name} does not send it far away for a drop it cannot get to`, async () => {
        // starts from which it went far before
        // among trees the way round them is luck, so there it is the mean of more starts that counts
        const wood = type === 'wood';
        const results = await Promise.all((wood ? [1, 2, 3, 4, 5, 6] : [3, 4]).map(n => collectIn(build, type, 10, n * 7919 + 17, 'anywhere', null, ground)));
        for (const { status, message, far, states, body } of results) {
            const what = `${states} states, ${far.toFixed(0)} blocks away, turned ${body.turned.toFixed(0)}: ${message}`;
            assert.equal(status, 'done', what);
            assert.ok(far < 26 && (wood || states < longest && body.turned < 3000), what);
        }
        const mean = (of) => results.reduce((sum, result) => sum + of(result), 0) / results.length;
        const states = mean(result => result.states), turned = mean(({ body }) => body.turned);
        assert.ok(states < longest && turned < 3000, `${states.toFixed(0)} states and ${turned.toFixed(0)} degrees on average`);
    });
}

const wall = sim => sim.fill(-12, 64, 4, 12, 70, 12, 'stone');
const rock = sim => sim.fill(-12, 60, -12, 12, 72, 12, 'stone');
const ONE_ORE = {
    'a wall, at the feet': sim => { wall(sim); sim.set(1, 64, 4, 'iron_ore'); },
    'a wall, at the head': sim => { wall(sim); sim.set(1, 65, 4, 'iron_ore'); },
    'a wall, over the head': sim => { wall(sim); sim.set(1, 66, 4, 'iron_ore'); },
    'a cave': sim => { rock(sim); sim.fill(-4, 64, -4, 4, 67, 4, 'air'); sim.set(1, 65, 5, 'iron_ore'); },
    'the end of a tunnel': sim => { rock(sim); sim.fill(0, 64, 0, 0, 65, 4, 'air'); sim.set(0, 65, 5, 'iron_ore'); },
    'the side of a tunnel': sim => { rock(sim); sim.fill(0, 64, 0, 0, 65, 7, 'air'); sim.set(1, 65, 4, 'iron_ore'); },
};
for (const [name, build] of Object.entries(ONE_ORE)) {
    test(`one ore in ${name} is dug and picked up`, async () => {
        const results = await Promise.all([1, 2, 3, 4, 5, 6].map(n => collectIn(build, 'iron_ore', 1, n * 7919 + 17, 'anywhere')));
        const wrong = results.filter(({ status, states, body }) => status !== 'done' || states > 200 || body.turned > 500);
        assert.deepEqual(wrong.map(({ message, states, body }) => `${states} states, turned ${body.turned.toFixed(0)}: ${message.slice(0, 90)}`), []);
    });
}

// the row right in front of the wall is one lower or higher than where it starts
const UNEVEN = {
    'one lower, at y 63': [63, 63],
    'one lower, at y 64': [63, 64],
    'one lower, at y 65': [63, 65],
    'one higher, at y 65': [65, 65],
    'one higher, at y 66': [65, 66],
};
for (const [name, [floor, y]] of Object.entries(UNEVEN)) {
    test(`one ore in a wall with the floor in front of it ${name}, is dug and picked up`, async () => {
        const build = sim => {
            rock(sim);
            sim.fill(-4, 64, -4, 4, 68, 4, 'air');
            sim.fill(-4, Math.min(floor, 64), 4, 4, 64, 4, floor < 64 ? 'air' : 'stone');
            sim.set(1, y, 5, 'iron_ore');
        };
        const results = await Promise.all([1, 2, 3, 4, 5, 6].map(n => collectIn(build, 'iron_ore', 1, n * 7919 + 17, 'anywhere')));
        const wrong = results.filter(({ status, body }) => body.broken.length && (status !== 'done' || body.turned > 700));
        assert.deepEqual(wrong.map(({ message, states, body }) => `${states} states, turned ${body.turned.toFixed(0)}: ${message.slice(0, 90)}`), []);
        assert.ok(results.some(({ status }) => status === 'done'));
    });
}

for (const [name, below] of [['a gap in the floor', 'air'], ['lava', 'lava']]) {
    test(`it does not step off the edge into ${name} in front of an ore`, async () => {
        const build = sim => {
            wall(sim);
            sim.fill(1, 52, -3, 12, 63, 3, 'air');
            if (below === 'lava') sim.fill(1, 62, -3, 12, 63, 3, 'lava');
            sim.set(1, 65, 4, 'iron_ore');
        };
        // starts from which it slid off along the wall. From (1, 3.4) the walker itself can go over the edge, step or no step
        const starts = [0.55, 1, 1.15].flatMap(x => [3.1, 3.65].map(z => ({ x, z })));
        const results = await Promise.all(starts.map((start, n) => collectIn(build, 'iron_ore', 1, n * 7919 + 17, start, null, undefined, true)));
        assert.ok(results.some(({ body }) => body.broken.length));
        assert.deepEqual(results.map(({ lowest }, i) => ({ ...starts[i], lowest })).filter(({ lowest }) => lowest < 63.9), []);
    });
}

test('the hole of the ore beside it is not taken for the floor to stand on', async () => {
    const build = sim => { wall(sim); sim.set(0, 65, 4, 'iron_ore'); sim.set(1, 65, 4, 'iron_ore'); };
    // the player looks level at the wall, and so never saw the floor in front of it
    const starts = [{ x: 0.4, z: 3.2, yaw: 9, pitch: -6 }, { x: 1.35, z: 3.05, yaw: 0, pitch: 5 }, { x: 0.6, z: 3.1, yaw: -10, pitch: -5 }];
    for (const { status, message, body, far } of await Promise.all(starts.flatMap(start => [1, 2, 3, 4].map(seed => collectIn(build, 'iron_ore', 2, seed * 7919 + 17, start))))) {
        assert.equal(status, 'done', message);
        assert.ok(far < 5 && body.turned < 700, `went ${far.toFixed(0)} blocks away, turned ${body.turned.toFixed(0)}`);
    }
});

test('three ores apart from each other in a wall are all picked up', async () => {
    const build = sim => { wall(sim); sim.set(-4, 65, 4, 'iron_ore'); sim.set(1, 64, 4, 'iron_ore'); sim.set(6, 66, 4, 'iron_ore'); };
    for (const { status, message, far } of await Promise.all([1, 2, 3, 4, 5, 6].map(n => collectIn(build, 'iron_ore', 3, n * 7919 + 17, 'anywhere')))) {
        assert.equal(status, 'done', message);
        assert.ok(far < 12, `went ${far.toFixed(0)} blocks away`);
    }
});

test('the mod is told all kinds of tree to look for, also when none was seen yet', async () => {
    const asked = [];
    const watch = (sim, body) => {
        const { view } = body;
        body.view = (range, names) => {
            asked.push(names);
            return view.call(body, range, names);
        };
    };
    const { status, message } = await collectIn(sim => sim.fill(-1, 64, -8, -1, 65, -8, 'oak_log'), 'wood', 1, 1, {}, watch);
    assert.equal(status, 'done', message);
    assert.ok(asked[0].includes('oak_log') && asked[0].includes('birch_log'), `${asked[0]}`);
    assert.ok(!asked[0].includes('stone'));
});

test('a log on a ledge two blocks up is picked up from under it', async () => {
    const build = sim => { sim.fill(-1, 64, 4, 1, 65, 4, 'stone'); sim.set(0, 66, 4, 'oak_log'); };
    for (const { status, message, states } of await Promise.all([1, 3].map(n => collectIn(build, 'wood', 1, n * 7919 + 17, 'anywhere')))) {
        assert.equal(status, 'done', message);
        assert.ok(states < 210, `${states} states`);
    }
});

test('a leaf that the crosshair keeps landing on, beside the block, is taken away', async () => {
    await withBody({ blocks: { '0,64,3': 'oak_log', '0,65,2': 'oak_leaves' } }, async (body, runner) => {
        Object.defineProperty(body, 'blocker', { get: () => body.point?.[2] > 3 && body.at([0, 65, 2]) === 'oak_leaves' ? { block: [0, 65, 2], name: 'oak_leaves' } : null });
        const { status, message } = await collect(runner, 'wood', 1);
        assert.equal(status, 'done', message);
        assert.ok(body.broken.includes('0,65,2,oak_leaves'));
    });
});

test('a block that was hidden is tried again once others are gone', async () => {
    await withBody({ blocks: { '0,64,3': 'oak_log', '2,64,3': 'oak_log' } }, async (body, runner) => {
        const digging = body.digging.bind(body);
        let asked = 0;
        body.digging = at => at[0] === 0 && body.at([2, 64, 3]) === 'oak_log' && ++asked ? Promise.resolve({}) : digging(at);
        const { status, message } = await collect(runner, 'wood', 2);
        assert.equal(status, 'done', message);
        assert.ok(asked);
    });
    await withBody({ blocks: { '0,64,3': 'oak_log' } }, async (body, runner) => {
        body.digging = () => Promise.resolve({});
        assert.match((await collect(runner, 'wood', 1)).message, /1 left alone because it is out of view/);
    });
});

test('with the nearest given up on, it goes to one that is on the screen, and does not look around first', async () => {
    const world = sim => {
        sim.set(0, 72, 1, 'oak_log'); // too high up
        sim.set(1, 65, 12, 'oak_log');
    };
    for (const stands of [20, 100, 400]) { // ticks it has been there, with the other one on the screen
        const { status, message, body } = await collectIn(world, 'oak_log', 1, 1, { view_ticks: 20 }, async (sim, body) => {
            body.memory.learn({ world: 'sim', dimension: 'overworld', types: [{ name: 'oak_log', bottom: 0, top: 1 }], cells: [0, 0, 72, 1] }); // seen on the way here
            body.lookRound = () => assert.fail('it looked around');
            for (let i = 60; i < stands; i++) await body.nextState();
        });
        assert.equal(status, 'done', message);
        assert.ok(body.trace.every(({ yaw }) => Math.abs(yaw) < 60));
    }
});

test('drops that came by themselves are not looked for again', async () => {
    const { message, body } = await collectIn(sim => oak(sim, 4, 6, 5), 'wood', 10);
    assert.match(message, /see no more wood.*5 oak_log arrived/);
    assert.doesNotMatch(message, /Drops lie/);
    assert.ok(body.turned < 1100, `turned ${body.turned.toFixed(0)} degrees`);
});

test('stone needs a pickaxe in the hotbar, and is left alone without one', async () => {
    const blocks = { '0,64,3': 'stone', '1,64,3': 'stone' };
    await withBody({ blocks, items: [{ slot: 4, name: 'wooden_pickaxe', count: 1 }] }, async (body, runner) => {
        assert.match((await collect(runner, 'stone', 2)).message, /2 cobblestone arrived/);
        assert.equal(body.selected, 4);
    });
    await withBody({ blocks }, async (body, runner) => {
        const result = await collect(runner, 'stone', 1);
        assert.equal(result.status, 'failed');
        assert.match(result.message, /better tool/);
        assert.equal(body.hits.length, 0);
    });
});

test('a block that does not break, or comes back, is given up on', async () => {
    const one = { '0,64,3': 'oak_log' };
    await withBody({ blocks: one }, async (body, runner) => {
        body.stubborn = true;
        assert.match((await collect(runner, 'wood', 1)).message, /does not break/);
        assert.deepEqual(body.keys, []);
    });
    await withBody({ blocks: { '0,64,3': 'bedrock' }, unbreakable: ['bedrock'] }, async (body, runner) => {
        assert.match((await collect(runner, 'bedrock', 1)).message, /cannot be broken/);
        assert.equal(body.hits.length, 0);
    });
    await withBody({ blocks: one, protect: true }, async (body, runner) => {
        const result = await collect(runner, 'wood', 1);
        assert.equal(result.status, 'failed');
        assert.match(result.message, /does not break|come back/);
    });
});

test('drops that cannot be picked up are not counted', async () => {
    await withBody({ blocks: { '0,64,3': 'oak_log' } }, async (body, runner) => {
        const push = body.drops.push.bind(body.drops);
        body.drops.push = drop => push({ ...drop, stuck: true });
        const result = await collect(runner, 'wood', 1);
        assert.equal(result.status, 'failed');
        assert.match(result.message, /Nothing arrived.*lie where you could not/);
    });
});

test('blocks that give nothing end it after a while', async () => {
    const blocks = {};
    for (let x = -6; x < 7; x++) for (const y of [64, 65]) blocks[`${x},${y},3`] = 'glass';
    await withBody({ blocks }, async (body, runner) => {
        assert.match((await collect(runner, 'glass', 5)).message, /last \d+ blocks gave you nothing/);
    });
});

test('nothing in view, and the owner stopping it in mid-dig', async () => {
    await withBody({}, async (body, runner) => {
        assert.match((await collect(runner, 'diamond_ore', 1)).message, /see no diamond_ore/);
        const running = collect(runner, 'grass', 3);
        while (!body.keys.includes('attack')) await body.nextState();
        body.owner('input');
        assert.equal((await running).status, 'interrupted');
        assert.deepEqual(body.keys, []);
        assert.equal(body.has_control, false);
    });
});

test('in creative mode it says that nothing can be collected', async () => {
    await withBody({}, async (body, runner) => {
        body.state.gamemode = 'creative';
        assert.match((await collect(runner, 'grass', 1)).message, /creative mode/);
    });
});

test('consume eats one from the hotbar, and says what it cannot', async () => {
    const items = () => [{ slot: 2, name: 'bread', count: 3, food: true, nutrition: 5 }, { slot: 3, name: 'stick', count: 1 }, { slot: 20, name: 'apple', count: 1, food: true }];
    await withBody({ items: items() }, async (body, runner) => {
        body.state.food = 10;
        const eat = (item_name) => runner.run('consume', { item_name });
        assert.match((await eat('bread')).message, /from 10 to 15/);
        assert.equal(count(body, 'bread'), 2);
        assert.deepEqual(body.keys, []);
        assert.match((await eat('food')).message, /consumed 1 bread/);
        assert.match((await eat('stick')).message, /nothing you can eat/);
        assert.match((await eat('apple')).message, /not in your hotbar/);
        assert.match((await eat('cake')).message, /You have no cake/);
    });
});

test('"food" is real food that does no harm, and there is a plain reason when there is none', async () => {
    const [potion, puffer, bread, apple, steak, golden] = [['potion'], ['pufferfish', 1], ['bread', 5], ['apple', 4], ['cooked_beef', 8], ['golden_apple', 4]]
        .map(([name, nutrition], slot) => ({ slot, name, count: 1, food: true, nutrition }));
    const all = [potion, puffer, bread, apple, steak, golden];
    assert.equal(pickFood(all, 10).name, 'cooked_beef');
    assert.equal(pickFood(all, 5).name, 'bread', 'nothing wasted');
    assert.equal(pickFood([golden, apple], 10).name, 'apple');
    assert.equal(pickFood([potion, golden], 10).name, 'golden_apple');
    assert.match(pickFood([potion, puffer], 10).problem, /pufferfish, which can harm you/);
    assert.match(pickFood([potion, { ...bread, slot: 20 }], 10).problem, /bread is in your inventory and not in your hotbar/);
    assert.match(pickFood([potion], 10).problem, /no food/);
    assert.match(pickFood([golden, { ...bread, slot: 20 }], 10).problem, /bread is in your inventory/, 'not the golden one for that');
    assert.match(pickFood([golden], 0).problem, /not hungry.*worth keeping/);
    const untold = [potion, bread].map(({ nutrition, ...item }) => item);
    assert.equal(pickFood(untold, 10).name, 'bread', 'a mod from before nutrition');
    await withBody({ items: [potion, puffer, { ...bread, count: 2 }] }, async (body, runner) => {
        body.state.food = 10;
        assert.match((await runner.run('consume', { item_name: 'food' })).message, /consumed 1 bread/);
        assert.match((await runner.run('consume', { item_name: 'pufferfish' })).message, /consumed 1 pufferfish/);
    });
});

test('berries are eaten and not planted', async () => {
    const berries = { slot: 0, name: 'sweet_berries', count: 3, food: true, block: true, nutrition: 2 };
    await withBody({ items: [berries] }, async (body, runner) => {
        body.has_control = true;
        await body.aimAt({ x: 0.5, y: 63.99, z: 2.5 });
        body.has_control = false;
        body.state.food = 10;
        const { message } = await runner.run('consume', { item_name: 'sweet_berries' });
        assert.match(message, /from 10 to 15/);
        assert.ok(!Object.values(body.changes).includes('sweet_berries'));
    });
});

for (const name of ['short_grass', 'snow']) test(`berries are not planted through ${name} either`, async () => {
    const berries = { slot: 0, name: 'sweet_berries', count: 3, food: true, block: true, nutrition: 2 };
    await withBody({ items: [berries] }, async (body, runner) => {
        body.blocker = { block: [0, 64, 2], name };
        body.state.food = 10;
        assert.equal((await runner.run('consume', { item_name: 'food' })).status, 'failed');
        assert.equal(count(body, 'sweet_berries'), 3);
    });
});

test('a carrot is eaten where there are blocks all around', async () => {
    const carrot = { slot: 0, name: 'carrot', count: 3, food: true, block: true, nutrition: 3 };
    for (const [around, eaten] of [['stone', true], ['farmland', false]]) {
        await withBody({ items: [{ ...carrot }] }, async (body, runner) => {
            body.blocker = { block: [0, 65, 1], name: around };
            body.state.food = 10;
            const { status, message } = await runner.run('consume', { item_name: 'food' });
            assert.equal(status, eaten ? 'done' : 'failed', message);
            assert.equal(count(body, 'carrot'), eaten ? 2 : 3);
        });
    }
});

/** placeHere with real sight lines, beside water with only some ground: {status, message, placed, aims}. blocks: what stands there. */
async function placing(ground, blocks, { off: [ox, oy, oz] = [0, 0, 0], state } = {}) {
    const sim = new SimWorld(() => 63 + oy);
    if (ground) {
        sim.fill(ox - 5, oy + 62, oz - 5, ox + 5, oy + 63, oz + 5, 'water');
        for (const [x, z] of [[-1, 0], [0, 0], ...ground]) sim.set(ox + x, oy + 63, oz + z, 'stone');
    }
    for (const [at, name] of Object.entries(blocks)) sim.set(...at.split(',').map((v, i) => Number(v) + [ox, oy, oz][i]), name);
    const body = new SimMiner(sim, { x: ox - 0.1, y: oy + 64, z: oz + 0.3 });
    body.items = { cobblestone: 16 };
    state?.(body);
    const points = new Set();
    for (const name of ['aimAt', 'aimAlong']) {
        const real = body[name].bind(body);
        body[name] = (...to) => {
            points.add(JSON.stringify(to));
            return real(...to);
        };
    }
    try {
        for (let i = 0; i < 20; i++) await body.nextState(); // it has looked at what is in front
        const { status, message } = await new TaskRunner(body, TASKS).run('placeHere', { type: 'cobblestone' });
        return { status, message, placed: body.placed, aims: points.size };
    } finally {
        body.stop();
    }
}

test('placeHere names the block that is in the way of the only free ground', async () => {
    // its own stone, right in front, hides the ground behind it
    const { status, message, placed } = await placing([[0, 1], [0, 2]], { '0,64,1': 'cobblestone' });
    assert.equal(status, 'failed', message);
    assert.match(message, /The only free ground within 3 blocks is \(0, 64, 2\), where the cobblestone at \(0, 64, 1\) is in the way/);
    assert.deepEqual(placed, []);
    assert.doesNotMatch(message, /tried/);
    assert.match((await placing([], {})).message, /there is no free, level ground/);
    // where that happened on the first filmed day, when it said that it had tried four places
    const day = { off: [-179, -1, 82] };
    assert.match((await placing([[0, 1], [0, 2]], { '0,64,1': 'cobblestone' }, day)).message, /only free ground .* \(-179, 63, 84\), where the cobblestone at \(-179, 63, 83\) is in the way/);
    assert.deepEqual((await placing([[0, 1], [0, 2], [2, 0]], { '0,64,1': 'cobblestone' }, day)).placed, ['-177,63,82,cobblestone']);
});

test('placeHere takes another place when a stone hides the first, wherever that is', async () => {
    for (const other of [[2, 0], [-3, 0], [-1, -2], [1, -2]]) {
        const { status, message, placed, aims } = await placing([[0, 1], [0, 2], other], { '0,64,1': 'cobblestone' });
        assert.equal(status, 'done', `${other}: ${message}`);
        assert.deepEqual(placed, [`${other[0]},64,${other[1]},cobblestone`]);
        assert.match(message, /^You placed cobblestone on the ground at \(-?\d, 64, -?\d\), level with your feet\. You have 15 cobblestone left\.$/m);
        assert.ok(aims <= 5, `${other}: ${aims} moves of the head`);
    }
});

test('placeHere looks round before it says that there is no place, for what it remembers can have changed', async () => {
    const cells = [];
    for (let x = -5; x <= 5; x++) for (let z = -5; z <= 5; z++) cells.push(0, x, 63, z, 1, x, 64, z);
    const water = (body) => body.memory.learn({ world: 'sim', dimension: 'overworld', types: [{ name: 'water', liquid: 1 }, { name: 'air' }], cells });
    const { status, message, placed } = await placing([[0, 1], [0, 2], [-2, -1]], { '0,64,1': 'cobblestone' }, { state: water });
    assert.equal(status, 'done', message);
    assert.deepEqual(placed, ['-2,64,-1,cobblestone']);
});

test('placeHere places one block though more of it is picked up meanwhile', async () => {
    const { status, message, placed } = await placing(null, {}, { state: (body) => {
        const { _use } = body;
        body._use = () => {
            const before = body.placed.length;
            _use.call(body);
            body.items.cobblestone += body.placed.length - before;
        };
    } });
    assert.equal(status, 'done', message);
    assert.equal(placed.length, 1, placed.join(' and '));
    assert.match(message, /You have 16 cobblestone left/);
});

test('placeHere on open ground moves the head no more than it has to, and goes on elsewhere when nothing stays', async () => {
    const open = await placing(null, {});
    assert.equal(open.status, 'done', open.message);
    assert.ok(open.aims <= 2, `${open.aims} moves of the head`);
    // a server that takes each back
    const places = new Set();
    const { status, message } = await placing(null, {}, { state: (body) => { body._use = () => { if (body.state.target) places.add(body.state.target.block.join()); }; } });
    assert.equal(status, 'failed');
    assert.equal(places.size, 5, 'five different places');
    assert.match(message, /you clicked on the ground at (\(.*?\) and ){4}\(.*?\), and it did not stay there/);
});

test('placeHere places one block on free ground, and not on a chest', async () => {
    await withBody({ items: [{ slot: 1, name: 'dirt', count: 5, block: true }], blocks: { '0,63,2': 'chest' } }, async (body, runner) => {
        const result = await runner.run('placeHere', { type: 'dirt' });
        assert.equal(result.status, 'done', result.message);
        assert.equal(count(body, 'dirt'), 4);
        assert.equal(Object.values(body.changes).filter(name => name === 'dirt').length, 1);
        assert.notEqual(body.changes['0,64,2'], 'dirt');
        assert.match((await runner.run('placeHere', { type: 'torch' })).message, /You have no torch/);
    });
});
