import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { MarketBody } from './helpers/market_body.js';

const SHEEP = { id: 5, type: 'sheep', x: 0.5, y: 64, z: 6.5, height: 1.3 };
const COW = { ...SHEEP, id: 6, type: 'cow', height: 1.4 };
const FRIEND = { ...SHEEP, id: 8, type: 'player', player: 'Friend', height: 1.8 };
const farmer = (offers) => ({ ...SHEEP, id: 7, type: 'villager', height: 1.95, offers });
const OFFERS = () => [
    { costs: [['wheat', 20]], result: ['emerald', 1], left: 3 },
    { costs: [['emerald', 1]], result: ['bread', 6], left: 16 },
    { costs: [['emerald', 1], ['bread', 2]], result: ['cake', 1], left: 1 },
    { costs: [['emerald', 1]], result: ['apple', 4], left: 0 },
];
const items = (...list) => list.map(([name, count = 1], slot) => ({ slot, name, count }));

/** Runs one task, and checks that no screen or button is left behind and nothing was dropped. */
async function run(options, task, params, during) {
    const body = new MarketBody(options);
    try {
        const running = new TaskRunner(body, TASKS).run(task, params);
        during?.(body);
        const result = await running;
        assert.equal(body.open, null, 'the screen is closed');
        assert.ok(!body.keys.includes('use'), 'the button is let go');
        assert.deepEqual(body.thrown, {});
        const has = (name) => body.items.filter(item => item.name === name).reduce((sum, { count }) => sum + count, 0);
        return { ...result, done: result.status === 'done', body, has };
    } finally {
        clearInterval(body.timer);
    }
}

test('shears a sheep that walks about, with one click, and tells what fell', async () => {
    const { done, message, body } = await run({ creatures: [{ ...SHEEP, walks: [0.02, 0] }], items: items(['stick'], ['shears']) }, 'useOn', { tool_name: 'shears', target: { entity_type: 'sheep' } });
    assert.ok(done, message);
    assert.match(message, /white_wool dropped/);
    assert.deepEqual(body.entity_uses, ['5,shears']);
});

test('milks a cow, and says so when nothing came of a click', async () => {
    const milk = await run({ creatures: [COW], items: items(['bucket', 2]) }, 'useOn', { tool_name: 'bucket', target: { entity_id: 6 } });
    assert.ok(milk.done, milk.message);
    assert.match(milk.message, /got 1 milk_bucket/);
    assert.equal(milk.has('bucket'), 1);
    const none = await run({ creatures: [COW], items: items(['shears']) }, 'useOn', { tool_name: 'shears', target: { entity_type: 'cow' } });
    assert.ok(!none.done);
    assert.match(none.message, /nothing that you can see came of it/);
});

test('fills a bucket from a source and not from what flows', async () => {
    const blocks = { '0,63,3': 'water', '0,63,4': 'water', '0,63,5': 'water' };
    const full = await run({ blocks, sources: ['0,63,5'], items: items(['bucket']) }, 'useOn', { tool_name: 'bucket', target: { block_type: 'water' } });
    assert.ok(full.done, full.message);
    assert.equal(full.has('water_bucket'), 1);
    const flows = await run({ blocks, items: items(['bucket']) }, 'useOn', { tool_name: 'bucket', target: { block_type: 'water' } });
    assert.ok(!flows.done);
    assert.match(flows.message, /no source/);
});

test('hoes the block it was told to', async () => {
    const { done, message, body } = await run({ blocks: { '1,63,3': 'dirt' }, items: items(['stick'], ['iron_hoe']) }, 'useOn', { tool_name: 'iron_hoe', target: { block_loc: [1, 63, 3] } });
    assert.ok(done, message);
    assert.match(message, /dirt at \(1, 63, 3\) is farmland now/);
    assert.equal(body.at([1, 63, 3]), 'farmland');
});

test('does not use on a player what can hurt, nor open screens it cannot use', async () => {
    const lava = await run({ creatures: [FRIEND], items: items(['lava_bucket']) }, 'useOn', { tool_name: 'lava_bucket', target: { player: 'Friend' } });
    const by_id = await run({ creatures: [FRIEND], items: items(['lava_bucket']) }, 'useOn', { tool_name: 'lava_bucket', target: { entity_id: 8 } });
    const chest = await run({ blocks: { '0,64,3': 'chest' } }, 'useOn', { tool_name: 'hand', target: { block_loc: [0, 64, 3] } });
    const none = await run({}, 'useOn', { tool_name: 'shears', target: { entity_type: 'sheep' } });
    for (const { done, body, message } of [lava, by_id, chest, none]) assert.ok(!done && !body.entity_uses.length && !body.uses, message);
    assert.match(by_id.message, /hurt/);
    assert.match(none.message, /no shears/);
});

test('shows what a villager offers', async () => {
    const { done, message } = await run({ creatures: [farmer(OFFERS())] }, 'showVillagerTrades', { villager: { entity_id: 7 } });
    assert.ok(done, message);
    assert.match(message, /1\. 1 emerald for 20 wheat\n2\. 6 bread for 1 emerald\n3\. 1 cake for 1 emerald and 2 bread\n4\. 4 apple for 1 emerald \(sold out/);
});

test('trades as often as asked, and neither more nor less', async () => {
    for (const num of [1, 2, 5, 12]) {
        const { done, message, has } = await run({ creatures: [farmer(OFFERS())], items: items(['emerald', 20], ['stone', 64]) }, 'tradeWithVillager', { villager: { entity_id: 7 }, index: 2, num });
        assert.ok(done, message);
        assert.deepEqual([has('emerald'), has('bread'), has('stone')], [20 - num, 6 * num, 64], message);
        assert.match(message, new RegExp(`gave ${num} emerald and got ${6 * num} bread`));
    }
});

test('pays with two things', async () => {
    const { done, message, has } = await run({ creatures: [farmer(OFFERS())], items: items(['bread', 3], ['emerald', 2]) }, 'tradeWithVillager', { villager: { entity_id: 7 }, index: 3 });
    assert.ok(done, message);
    assert.deepEqual([has('emerald'), has('bread'), has('cake')], [1, 1, 1]);
});

test('says why it traded less than asked', async () => {
    const trade = (list, index, num, more = {}) => run({ creatures: [farmer(OFFERS())], items: list, ...more }, 'tradeWithVillager', { villager: { entity_id: 7 }, index, num });
    const sold_out = await trade(items(['wheat', 64], ['wheat', 64]), 1, 5);
    assert.match(sold_out.message, /3 of 5 trades: it is sold out/);
    assert.deepEqual([sold_out.has('wheat'), sold_out.has('emerald')], [68, 3]);
    const poor = await trade(items(['emerald', 2]), 2, 4);
    assert.match(poor.message, /2 of 4 trades: you have not enough/);
    assert.equal(poor.has('bread'), 12);
    const full = await trade([{ slot: 0, name: 'emerald', count: 64 }, ...Array.from({ length: 35 }, (_, i) => ({ slot: i + 1, name: 'stone', count: 64 }))], 2, 1);
    assert.match(full.message, /inventory is full/);
    assert.equal(full.has('emerald'), 64);
    const wrong = await trade(items(['emerald', 2]), 9, 1);
    assert.match(wrong.message, /no trade 9/);
    const denied = await trade(items(['emerald', 2]), 2, 1, { deny: true });
    assert.ok(!denied.done);
    assert.equal(denied.has('emerald'), 2);
    for (const { done } of [sold_out, poor, full, wrong]) assert.ok(!done);
});

test('one without offers, or that is no villager', async () => {
    const child = await run({ creatures: [{ ...farmer([]), offers: undefined }] }, 'showVillagerTrades', { villager: { entity_id: 7 } });
    assert.match(child.message, /does not trade/);
    const cow = await run({ creatures: [COW] }, 'showVillagerTrades', { villager: { entity_id: 6 } });
    assert.match(cow.message, /is a cow, not a villager/);
    assert.ok(!child.done && !cow.done);
});

test('the owner stops it in the middle of a trade and keeps everything', async () => {
    const { done, has, body } = await run({ creatures: [farmer(OFFERS())], items: items(['emerald', 20]), pace: 3 }, 'tradeWithVillager', { villager: { entity_id: 7 }, index: 2, num: 10 },
        sim => sim.on('state', () => { if (sim.cursor.count >= 12 && sim.has_control) sim.owner('key'); }));
    assert.ok(!done);
    assert.equal(has('emerald') * 6 + has('bread'), 120, 'nothing is lost');
    assert.deepEqual(body.keys, []);
});
