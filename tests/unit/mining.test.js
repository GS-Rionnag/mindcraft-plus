import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TASKS } from '../../src/body/skills/index.js';
import { bestTool, digProblem } from '../../src/body/skills/mine.js';
import { meant } from '../../src/body/skills/names.js';
import { pickFood } from '../../src/body/skills/use.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { START, world } from './helpers/fake_body.js';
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
    assert.match(problem([0, 66, 0], { '0,66,0': 'stone', '0,67,0': null }), /cannot see what is above/);
    assert.equal(problem([0, 66, 0], { '0,66,0': 'oak_log', '0,67,0': null }), null, 'a tree');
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
        const at_logs = aimed.filter(([name, point]) => name === 'aimAt' && point.z === 3.5);
        assert.ok(aimed.length - at_logs.length <= 2, JSON.stringify(aimed));
        assert.ok(at_logs.length <= 4, `${at_logs.length} aims for 3 logs`);
    });
});

test('it looks up a trunk that leaves hide, also where it saw air long before the tree was there', async () => {
    const tree = { '0,64,3': 'oak_log', '0,65,3': 'oak_log', '0,66,3': 'oak_log', '0,67,3': 'oak_log' };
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
    for (let x = -6; x < 7; x++) blocks[`${x},64,3`] = 'glass';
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
    await withBody({ items: [potion, puffer, { ...bread, count: 2 }] }, async (body, runner) => {
        body.state.food = 10;
        assert.match((await runner.run('consume', { item_name: 'food' })).message, /consumed 1 bread/);
        assert.match((await runner.run('consume', { item_name: 'pufferfish' })).message, /consumed 1 pufferfish/);
    });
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
