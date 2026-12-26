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
async function run(options, task, params, during, after) {
    const body = new MarketBody(options);
    try {
        const runner = new TaskRunner(body, TASKS);
        const running = runner.run(task, params);
        during?.(body, runner);
        const result = await running;
        await after?.(body, runner, result);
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

const BREAD = (price = 1) => [{ costs: [['emerald', price]], result: ['bread', 6], left: 99 }];
const TEN = { villager: { entity_id: 7 }, index: 1, num: 10 };
const count = (body, name) => body.items.filter(item => item.name === name).reduce((sum, item) => sum + item.count, 0);

test('a resume after a stop makes only the trades that are left, wherever the stop came', async () => {
    let cut = 0;
    await Promise.all(Array.from({ length: 60 }, (_, i) => i).map(async (after) => {
        let states = 0;
        await run({ creatures: [farmer(BREAD())], items: items(['emerald', 40]), pace: 1 }, 'tradeWithVillager', TEN,
            sim => sim.on('state', () => { if (sim.open && sim.has_control && states++ === after) sim.owner('key'); }),
            async (body, runner, { status, message }) => {
                if (status !== 'interrupted') return;
                const made = count(body, 'bread') / 6;
                if (made) assert.match(message, new RegExp(`You made ${made} of 10 trades before it ended`), `${after}`);
                if (made && made < 10) cut++;
                const { message: rest } = await runner.resume();
                assert.deepEqual([count(body, 'emerald'), count(body, 'bread')], [30, 60], `stopped ${after} states after the screen opened: ${message}, ${rest}`);
            });
    }));
    assert.ok(cut > 5, `${cut}`);
});

test('a trade that went through as the owner took over counts too', async () => {
    await run({ creatures: [farmer(BREAD())], items: items(['emerald', 40]) }, 'tradeWithVillager', TEN, sim => {
        const { clickSlot } = sim;
        sim.clickSlot = async (...how) => {
            const screen = await clickSlot.apply(sim, how);
            if (sim.cursor.count !== 30 || count(sim, 'bread')) return screen;
            sim.owner('key'); // before the bot hears what came of the click
            throw new Error('The owner has control.');
        };
    }, async (body, runner, { message }) => {
        assert.match(message, /You made 5 of 10 trades/);
        await runner.resume();
        assert.deepEqual([count(body, 'emerald'), count(body, 'bread')], [30, 60]);
    });
});

test('it tells how many trades were made when the villager is gone in the middle, or the screen will not close', async () => {
    const gone = await run({ creatures: [farmer(BREAD())], items: items(['emerald', 40]) }, 'tradeWithVillager', TEN, sim => {
        const { clickSlot } = sim;
        sim.clickSlot = (...how) => {
            if (sim.open && sim.cursor.count >= 30) {
                sim._leave();
                sim.creatures = [];
            }
            return sim.open ? clickSlot.apply(sim, how) : Promise.resolve(null);
        };
    });
    assert.ok(!gone.done);
    assert.match(gone.message, /You made 5 of 10 trades before it ended\.\nThe screen closed/);
    const full = await run({ creatures: [farmer(BREAD())], items: items(['emerald', 40]) }, 'tradeWithVillager', { ...TEN, num: 2 }, sim => {
        const { closeScreen } = sim;
        sim.closeScreen = async () => {
            await closeScreen.call(sim);
            throw new Error('Closing the screen now would drop items.');
        };
    });
    assert.match(full.message, /You made 2 of 2 trades before it ended\.\nClosing the screen now/);
});

test('uses nothing up on a villager that takes no click', async () => {
    const show = (more, list) => run({ creatures: [{ ...farmer(BREAD()), deaf: true, ...more }], items: list }, 'showVillagerTrades', { villager: { entity_id: 7 } });
    const asleep = await show({ sleeping: true, height: 0.2 }, items(['ender_pearl', 5]));
    assert.match(asleep.message, /asleep in bed/);
    assert.deepEqual(asleep.body.clicked, []);
    const USED = ['ender_pearl', 'lava_bucket', 'splash_potion', 'name_tag', 'oak_boat', 'written_book', 'iron_helmet', 'bow', 'egg'];
    const names = USED.map(name => [name]);
    await Promise.all(USED.map(async name => {
        const { body, message, has } = await show({}, items([name]));
        assert.match(message, /somebody else trades with/);
        assert.deepEqual([body.clicked.length, body.wasted, has(name)], [2, [], 1], name);
    }));
    // no slot of the hotbar is free: one with something harmless, else what is in hand goes into the inventory
    const harmless = await show({}, items(...names.slice(1), ['stone', 3]));
    assert.deepEqual(harmless.body.wasted, ['stone', 'stone'], 'which the game does not use on a creature');
    const packed = await show({}, items(...names));
    assert.deepEqual(packed.body.wasted, []);
    assert.equal(packed.body.clicked.length, 2);
    const no_room = await show({}, [...items(...names), ...Array.from({ length: 27 }, (_, i) => ({ slot: i + 9, name: 'dirt', count: 64 }))]);
    assert.match(no_room.message, /Everything in your hotbar could be used up/);
    const off_hand = await show({}, [{ slot: 40, name: 'splash_potion', count: 1 }]);
    assert.match(off_hand.message, /splash_potion in your off hand could be used up/);
    for (const { body } of [no_room, off_hand]) assert.deepEqual(body.clicked, []);
});

const WOLF = { ...SHEEP, id: 11, type: 'wolf', height: 0.85 };
test('uses nothing harmful on pets, nor beside anybody who is not to be hurt', async () => {
    const use = (tool_name, target, ...creatures) => run({ creatures, items: items([tool_name]), blocks: { '0,63,5': 'stone' } }, 'useOn', { tool_name, target });
    const BLOCK = { block_loc: [0, 63, 5] };
    const wolf = { entity_type: 'wolf' };
    await Promise.all(['lava_bucket', 'splash_potion', 'crossbow', 'pufferfish_bucket'].map(async tool => {
        for (const [target, ...creatures] of [[wolf, { ...WOLF, tame: true }], [wolf, { ...WOLF, named: true }], [wolf, WOLF, { ...FRIEND, x: 2 }], [{ player: 'Friend' }, FRIEND],
            [BLOCK, FRIEND], [BLOCK, farmer(BREAD())], [BLOCK, { ...WOLF, tame: true }], [undefined, farmer(BREAD())], [undefined, { ...WOLF, tame: true }]]) {
            const { status, message, body } = await use(tool, target, ...creatures);
            assert.equal(status, 'failed', message);
            assert.match(message, /hurt/, `${tool} on ${JSON.stringify(target)}`);
            assert.deepEqual(body.clicked, [], `${tool} on ${JSON.stringify(target)}`);
        }
        // what was asked for by its id, and what is nobody's
        for (const [target, ...creatures] of [[{ entity_id: 11 }, { ...WOLF, tame: true }], [wolf, WOLF], [BLOCK, WOLF], [BLOCK, { ...FRIEND, x: 5 }]]) {
            assert.equal((await use(tool, target, ...creatures)).body.clicked.length, 1, `${tool} on ${JSON.stringify(target)}`);
        }
    }));
    assert.equal((await use('bone_meal', BLOCK, FRIEND)).body.clicked.length, 1, 'what hurts nobody');
});

test('opens no screen that it cannot close', async () => {
    const cart = { ...SHEEP, id: 9, type: 'chest_minecart', height: 0.7 };
    const hand = (target) => run({ creatures: [cart] }, 'useOn', { tool_name: 'hand', target });
    for (const { message, body } of [await hand({ entity_type: 'chest_minecart' }), await hand({ entity_id: 9 }), await run({ items: items(['written_book']) }, 'useOn', { tool_name: 'written_book' })]) {
        assert.match(message, /opens a screen/);
        assert.deepEqual(body.clicked, []);
    }
    // one that it does not know of
    const other = await run({ creatures: [{ ...cart, type: 'odd_minecart' }] }, 'useOn', { tool_name: 'hand', target: { entity_id: 9 } }, null, body => { body.open = null; });
    assert.match(other.message, /The click opened a screen.*The owner has to close it/);
});

test('does not pay more than it was told, and pays the new price when asked again', async () => {
    const trader = farmer(BREAD());
    await run({ creatures: [trader], items: items(['emerald', 40]) }, 'showVillagerTrades', { villager: TEN.villager }, null, async (body, runner) => {
        trader.offers = BREAD(3);
        const dearer = await runner.run('tradeWithVillager', TEN);
        assert.equal(dearer.status, 'failed');
        assert.match(dearer.message, /You traded nothing: it is not the trade you know any more, but 1\. 6 bread for 3 emerald/);
        assert.equal(count(body, 'emerald'), 40);
        const again = await runner.run('tradeWithVillager', TEN);
        assert.equal(again.status, 'done', again.message);
        assert.equal(count(body, 'emerald'), 10);
        trader.offers = BREAD(1);
        assert.equal((await runner.run('tradeWithVillager', { ...TEN, num: 1 })).status, 'done', 'a lower one is fine');
    });
    // and when it rises between two trades
    const rises = farmer(BREAD());
    const { message, has } = await run({ creatures: [rises], items: items(['emerald', 40]) }, 'tradeWithVillager', TEN, sim => {
        const { clickSlot } = sim;
        sim.clickSlot = async (...how) => {
            await clickSlot.apply(sim, how);
            if (sim.cursor.count >= 18) rises.offers = BREAD(5);
            return sim._show();
        };
    });
    assert.match(message, /That was 3 of 10 trades: it is not the trade you know/);
    assert.equal(has('emerald'), 37);
});

test('what is picked up meanwhile is no sign of a trade', async () => {
    const { done, message } = await run({ creatures: [farmer(BREAD())], items: items(['emerald', 40]) }, 'tradeWithVillager', { ...TEN, num: 1 }, sim => {
        const { closeScreen } = sim;
        sim.closeScreen = () => { // the server takes the trade back, and seeds come in
            sim.items = [{ slot: 0, name: 'emerald', count: 40 }, { slot: 3, name: 'wheat_seeds', count: 3 }];
            sim.cursor = { count: 0 };
            sim.pay = [{ count: 0 }, { count: 0 }];
            return closeScreen.call(sim);
        };
    });
    assert.ok(!done);
    assert.equal(message, 'The server did not allow it.');
});

/** Something else that has to be done, as a fight by a standing order, once after so many states with a screen open. */
const comesAt = (sim, after) => {
    let states = 0;
    sim.on('state', () => { if (sim.open && sim.has_control) states++; });
    return { react: () => states > after ? { level: 2, name: 'kill', chosen: true, run: async (ctx) => {
        states = -Infinity;
        for (let i = 0; i < 5; i++) await ctx.nextState();
        return { text: 'You killed a zombie on the way.' };
    } } : null, note: () => null, choose() {} };
};

test('a fight in the middle of a trade closes the screen, and then the trades that are left are made, and not one more', async () => {
    let cut = 0;
    await Promise.all(Array.from({ length: 40 }, (_, i) => i).map(async (after) => {
        const body = new MarketBody({ creatures: [farmer(BREAD())], items: items(['emerald', 40]), pace: 1 });
        try {
            const { status, message } = await new TaskRunner(body, TASKS, comesAt(body, after)).run('tradeWithVillager', TEN);
            assert.equal(status, 'done', `${after}: ${message}`);
            assert.deepEqual([count(body, 'emerald'), count(body, 'bread'), body.open], [30, 60, null], `${after}: ${message}`);
            if (/You killed a zombie on the way\.[^]*You went on with tradeWithVillager/.test(message)) cut++;
        } finally {
            clearInterval(body.timer);
        }
    }));
    assert.ok(cut > 5, `${cut}`);
});

test('a fight comes in before the next click, and not only when the work in the screen is over', async () => {
    const body = new MarketBody({ items: items(['oak_log', 20]), pace: 2 });
    let clicks = 0;
    const fights = comesAt(body, 6), { react } = fights;
    fights.react = () => {
        const reaction = react();
        if (reaction) clicks ||= body.clicks;
        return reaction;
    };
    try {
        const { status, message } = await new TaskRunner(body, TASKS, fights).run('craftRecipe', { recipe_name: 'wooden_pickaxe' });
        assert.equal(status, 'done', message);
        assert.ok(clicks > 0 && clicks < 8, `after ${clicks} clicks`);
    } finally {
        clearInterval(body.timer);
    }
});

test('a fight in the middle of crafting does not end it either, and it crafts no more than asked', async () => {
    let cut = 0;
    // with a hand that slips now and then, or not. Planks by hand, and pickaxes at a table with all that takes made on the way
    const jobs = [['oak_planks', 6, { oak_log: 14, oak_planks: 24 }], ['wooden_pickaxe', 2, { wooden_pickaxe: 2 }]];
    await Promise.all(jobs.flatMap(([recipe_name, num, leaves]) => Array.from({ length: 40 }, (_, i) => i).map(async (after) => {
        const body = new MarketBody({ items: items(['oak_log', 20]), blocks: { '0,64,2': 'crafting_table' }, pace: 1, slips: after % 2 && 0.15, seed: 100 + after * 7 });
        try {
            const { status, message } = await new TaskRunner(body, TASKS, comesAt(body, after)).run('craftRecipe', { recipe_name, num });
            assert.equal(status, 'done', `${after}: ${message}`);
            for (const [name, left] of Object.entries(leaves)) assert.equal(count(body, name), left, `${name}, ${after}: ${message}`);
            assert.equal(body.open, null);
            if (/You killed a zombie on the way\.[^]*You went on with craftRecipe/.test(message)) cut++;
        } finally {
            clearInterval(body.timer);
        }
    })));
    assert.ok(cut > 5, `${cut}`);
});
