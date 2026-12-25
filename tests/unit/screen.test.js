import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { craftingPlan } from '../../src/body/skills/craft.js';
import { ScreenBody } from './helpers/screen_body.js';

const NEAR = '0,64,2';
const AT = [0, 64, 2];
const full = (name, from = 0) => Array.from({ length: 36 - from }, (_, i) => ({ slot: i + from, name, count: 64 }));
const count = (body, name) => body.items.filter(item => item.name === name).reduce((sum, item) => sum + item.count, 0);

// no slips, and slips of one move in seven in different places
const SLIPS = [{ slips: 0 }, ...[11, 222, 3333].map(seed => ({ slips: 0.15, seed }))];

async function withBody(options, fn) {
    const body = new ScreenBody(options);
    try {
        await fn(body, (name, params) => new TaskRunner(body, TASKS).run(name, params).then(result => ({ ...result, success: result.status === 'done' })));
    } finally {
        clearInterval(body.timer);
    }
    assert.equal(body.open, null, 'the screen is closed');
}

test('logs become planks, sticks, a table and a pickaxe', async () => {
    await Promise.all(SLIPS.map(async (hand) => {
        await withBody({ ...hand, items: [{ slot: 3, name: 'oak_log', count: 5 }], blocks: { [NEAR]: 'crafting_table' } }, async (body, run) => {
            for (const [recipe_name, num, has] of [['oak_planks', 5, 20], ['stick', 2, 8], ['crafting_table', 1, 1], ['wooden_pickaxe', 1, 1]]) {
                const result = await run('craftRecipe', { recipe_name, num });
                assert.ok(result.success, `${recipe_name} ${JSON.stringify(hand)}: ${result.message}`);
                assert.equal(count(body, recipe_name), has, `${recipe_name}, slips ${JSON.stringify(hand)}`);
            }
            assert.deepEqual(body.everything(), { oak_planks: 9, stick: 6, crafting_table: 1, wooden_pickaxe: 1 }, `slips ${JSON.stringify(hand)}`);
        });
    }));
});

test('what a slip put in the off hand comes back, and what the player has there is told', async () => {
    // with these seeds a stack that is put back lands in the off hand, right after the hotbar
    await Promise.all([7919, 174218, 340517].map(seed => withBody({ slips: 0.1, seed, items: [{ slot: 8, name: 'oak_log', count: 3 }] }, async (body, run) => {
        assert.ok((await run('craftRecipe', { recipe_name: 'oak_planks', num: 3 })).success);
        assert.ok((await run('craftRecipe', { recipe_name: 'stick' })).success);
        const result = await run('craftRecipe', { recipe_name: 'crafting_table' });
        assert.ok(result.success, result.message);
        assert.equal(body.items.some(({ slot }) => slot === 40), false);
    })));
    await withBody({ items: [{ slot: 40, name: 'oak_planks', count: 4 }] }, async (body, run) => {
        assert.match((await run('craftRecipe', { recipe_name: 'crafting_table' })).message, /in your off hand/);
    });
});

test('crafting says what is missing', async () => {
    await withBody({ items: [{ slot: 0, name: 'oak_planks', count: 2 }] }, async (body, run) => {
        const table = await run('craftRecipe', { recipe_name: 'crafting_table' });
        assert.equal(table.success, false);
        assert.match(table.message, /still need 2 .*planks/);
        assert.match((await run('craftRecipe', { recipe_name: 'bedrock' })).message, /no crafting recipe/);
        body.items = [{ slot: 0, name: 'oak_planks', count: 3 }, { slot: 1, name: 'stick', count: 2 }];
        assert.match((await run('craftRecipe', { recipe_name: 'wooden_pickaxe' })).message, /takes a crafting table.*see none/);
        const part = await run('craftRecipe', { recipe_name: 'stick', num: 5 });
        assert.equal(part.success, false);
        assert.match(part.message, /crafted 4 stick.*still need/);
    });
});

test('a result without room is not dropped', async () => {
    await withBody({ items: [{ slot: 0, name: 'iron_ingot', count: 64 }, ...full('dirt', 1)] }, async (body, run) => {
        const result = await run('craftRecipe', { recipe_name: 'iron_nugget', num: 3 });
        assert.equal(result.success, false);
        assert.match(result.message, /inventory is full/);
        assert.deepEqual(body.thrown, {});
        assert.equal(count(body, 'iron_ingot'), 64);
    });
});

test('the owner can stop at any click with nothing lost', async () => {
    await Promise.all(Array.from({ length: 39 }, (_, i) => i + 1).map(async (stop_at) => {
        await withBody({ stop_at, items: [{ slot: 0, name: 'oak_planks', count: 7 }, { slot: 20, name: 'stick', count: 9 }], blocks: { [NEAR]: 'crafting_table' } }, async (body, run) => {
            await run('craftRecipe', { recipe_name: 'wooden_pickaxe', num: 2 }).catch(() => {});
            const { oak_planks = 0, stick = 0, wooden_pickaxe = 0 } = body.everything();
            assert.deepEqual([oak_planks + 3 * wooden_pickaxe, stick + 2 * wooden_pickaxe], [7, 9], `stopped at click ${stop_at}`);
            assert.deepEqual(body.thrown, {});
        });
    }));
});

test('equip wears armour, swaps it, and takes things in hand from anywhere', async () => {
    await Promise.all(SLIPS.map(async (hand) => {
        const items = [{ slot: 12, name: 'iron_helmet', count: 1 }, { slot: 39, name: 'leather_helmet', count: 1 }, { slot: 13, name: 'iron_boots', count: 1 },
            { slot: 14, name: 'shield', count: 1 }, { slot: 30, name: 'iron_pickaxe', count: 1 }, ...full('dirt').slice(0, 9)];
        await withBody({ ...hand, items }, async (body, run) => {
            const at = (name) => body.items.find(item => item.name === name)?.slot;
            for (const [item_name, slot] of [['iron_helmet', 39], ['iron_boots', 36], ['shield', 40]]) {
                const result = await run('equip', { item_name });
                assert.ok(result.success, result.message);
                assert.equal(at(item_name), slot, item_name);
            }
            assert.ok(at('leather_helmet') < 36);
            assert.ok((await run('equip', { item_name: 'iron_pickaxe' })).success);
            assert.equal(at('iron_pickaxe'), body.selected);
            assert.equal(count(body, 'dirt'), 9 * 64);
            assert.ok((await run('equip', { item_name: 'hand' })).success);
            assert.equal(at('iron_pickaxe') === body.selected, false);
            assert.match((await run('equip', { item_name: 'diamond_sword' })).message, /You have no diamond_sword/);
            assert.deepEqual(body.thrown, {});
        });
    }));
});

test('discard throws away exactly as many as asked', async () => {
    await Promise.all(SLIPS.map(async (hand) => {
        await Promise.all([[5, 5], [60, 60], [70, 70], [500, 94]].map(async ([asked, gone]) => {
            await withBody({ ...hand, items: [{ slot: 4, name: 'dirt', count: 64 }, { slot: 11, name: 'dirt', count: 30 }, { slot: 5, name: 'stick', count: 3 }] }, async (body, run) => {
                const result = await run('discard', { items: { dirt: asked } });
                assert.deepEqual(body.thrown, { dirt: gone }, `${asked}, slips ${JSON.stringify(hand)}`);
                assert.equal(count(body, 'dirt'), 94 - gone);
                assert.equal(result.success, asked === gone, result.message);
            });
        }));
    }));
});

test('items go into a chest and come out again', async () => {
    await Promise.all(SLIPS.map(async (hand) => {
        const chests = { [NEAR]: [{ slot: 0, name: 'bread', count: 10 }, { slot: 7, name: 'iron_ingot', count: 64 }, { slot: 8, name: 'iron_ingot', count: 6 }] };
        await withBody({ ...hand, chests, blocks: { [NEAR]: 'chest' }, items: [{ slot: 0, name: 'cobblestone', count: 64 }, { slot: 9, name: 'coal', count: 12 }] }, async (body, run) => {
            const before = body.everything();
            const seen = await run('viewChest', {});
            assert.match(seen.message, /10 bread/);
            assert.match(seen.message, /70 iron_ingot/);
            const taken = await run('takeFromChest', { items: { bread: 3, iron_ingot: 65 } });
            assert.ok(taken.success, taken.message);
            assert.deepEqual([count(body, 'bread'), count(body, 'iron_ingot')], [3, 65]);
            const put = await run('putInChest', { items: { cobblestone: 40, coal: 12 }, chest: { block_loc: AT } });
            assert.ok(put.success, put.message);
            assert.deepEqual([count(body, 'cobblestone'), count(body, 'coal')], [24, 0]);
            const short = await run('takeFromChest', { items: { bread: 50, diamond: 1 } });
            assert.match(short.message, /only 7 of the 50 bread/);
            assert.match(short.message, /no diamond/);
            assert.deepEqual(body.everything(), before);
            assert.deepEqual(body.thrown, {});
        });
    }));
});

test('a full inventory, a full chest and a chest that stays shut are told', async () => {
    await withBody({ chests: { [NEAR]: [{ slot: 0, name: 'bread', count: 10 }] }, blocks: { [NEAR]: 'chest' }, items: full('dirt') }, async (body, run) => {
        assert.match((await run('takeFromChest', { items: { bread: 1 } })).message, /inventory is full: 10 bread stayed/);
        body.boxes[NEAR].forEach((_, i, box) => { box[i] = { name: 'sand', count: 64 }; });
        assert.match((await run('putInChest', { items: { dirt: 5 } })).message, /chest is full/);
        body.stuck_lid = true;
        assert.match((await run('viewChest', {})).message, /did not open/);
        assert.match((await run('viewChest', { chest: { block_loc: [1, 63, 2] } })).message, /is grass_block, not a chest/);
    });
});

test('iron is smelted, and the furnace emptied', async () => {
    await Promise.all(SLIPS.map(async (hand) => {
        await withBody({ ...hand, furnaces: { [NEAR]: [] }, blocks: { [NEAR]: 'furnace' }, items: [{ slot: 0, name: 'raw_iron', count: 12 }, { slot: 1, name: 'coal', count: 5 }] }, async (body, run) => {
            const result = await run('smeltItem', { item_name: 'raw_iron', num: 9 });
            assert.ok(result.success, result.message);
            assert.deepEqual([count(body, 'iron_ingot'), count(body, 'raw_iron'), count(body, 'coal')], [9, 3, 3], `slips ${JSON.stringify(hand)}`);
            assert.match((await run('smeltItem', { item_name: 'raw_iron', num: 9 })).message, /You have 3 raw_iron, not 9/);
            assert.match((await run('smeltItem', { item_name: 'dirt' })).message, /cannot be smelted/);
            body.boxes[NEAR][0] = { name: 'raw_iron', count: 2 };
            body.speed = 1e9; // it does not get done
            const cleared = await run('clearFurnace', {});
            assert.match(cleared.message, /2 raw_iron/);
            assert.equal(count(body, 'raw_iron'), 5);
        });
    }));
});

test('no fuel is told, with what would do', async () => {
    await withBody({ furnaces: { [NEAR]: [] }, blocks: { [NEAR]: 'furnace' }, items: [{ slot: 0, name: 'raw_iron', count: 12 }] }, async (body, run) => {
        assert.match((await run('smeltItem', { item_name: 'raw_iron', num: 12 })).message, /not enough fuel.*2 coal/);
        assert.equal(count(body, 'raw_iron'), 12);
    });
});

test('a plan comes from what the bot carries', () => {
    assert.match(craftingPlan({ items: [{ slot: 0, name: 'oak_log', count: 3 }] }, 'wooden_pickaxe', 1), /planks[^]*stick[^]*wooden_pickaxe/);
});

test('the head moves only for a reason', async () => {
    const chests = { [NEAR]: [{ slot: 0, name: 'bread', count: 10 }], '4,64,0': [{ slot: 0, name: 'coal', count: 3 }] };
    await withBody({ chests, blocks: { [NEAR]: 'chest', '4,64,0': 'chest' }, items: [{ slot: 0, name: 'oak_log', count: 2 }] }, async (body, run) => {
        const moves = [];
        for (const name of ['aimAt', 'aimAlong']) {
            const real = body[name].bind(body);
            body[name] = (...to) => {
                moves.push(name);
                return real(...to);
            };
        }
        const during = async (...task) => {
            moves.length = 0;
            assert.ok((await run(...task)).success);
            return moves.join();
        };
        assert.equal(await during('takeFromChest', { items: { bread: 3 }, chest: { block_loc: AT } }), 'aimAt', 'one move to the chest and none after it');
        assert.equal(await during('takeFromChest', { items: { bread: 3 } }), 'aimAt', 'no looking around with a chest in view');
        assert.equal(await during('craftRecipe', { recipe_name: 'oak_planks' }), '');
        assert.equal(await during('equip', { item_name: 'oak_log' }), '');
    });
});
