import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { inInventory } from '../../src/body/skills/screen.js';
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

// what it is worth in planks
const wood = (all) => (all.oak_log ?? 0) * 4 + (all.birch_log ?? 0) * 4 + (all.oak_planks ?? 0) + (all.birch_planks ?? 0) + (all.stick ?? 0) / 2 + (all.crafting_table ?? 0) * 4 + (all.wooden_pickaxe ?? 0) * 4;
const placed = (body) => Object.values(body.changes).filter(name => name === 'crafting_table').length;
/** Everything there is, with the tables that it placed. */
const allOf = (body) => ({ ...body.everything(), crafting_table: (body.everything().crafting_table ?? 0) + placed(body) });

test('ten logs become a pickaxe in one task and one opening of the inventory, with its own table or one it sees', async () => {
    await Promise.all(SLIPS.flatMap(hand => [{}, { [NEAR]: 'crafting_table' }].map(async (blocks) => {
        await withBody({ ...hand, items: [{ slot: 14, name: 'oak_log', count: 10 }], blocks }, async (body, run) => {
            let opened = 0;
            const { openInventory } = body;
            body.openInventory = () => { opened++; return openInventory.call(body); };
            const known = NEAR in blocks;
            const what = JSON.stringify([hand, blocks]);
            const { success, message } = await run('craftRecipe', { recipe_name: 'wooden_pickaxe' });
            assert.ok(success, `${what}: ${message}`);
            assert.equal(opened, 1, what);
            assert.equal(placed(body), 1, what);
            assert.deepEqual(body.thrown, {}, what);
            assert.deepEqual(body.everything(), known ? { oak_log: 8, oak_planks: 3, stick: 2, wooden_pickaxe: 1 } : { oak_log: 7, oak_planks: 3, stick: 2, wooden_pickaxe: 1 }, what);
            assert.match(message, known ? /Made for it: 8 oak_planks, 4 stick\. Of these you have left: 3 oak_planks, 2 stick\. The crafting table you used stands at \(0, 64, 2\)/
                : /You crafted 1 wooden_pickaxe, and have 1 now\. Made for it: 12 oak_planks, 4 stick, 1 crafting_table\. Of these you have left: 3 oak_planks, 2 stick\. You placed a crafting table, and it stands at \(/);
        });
    })));
});

test('it makes nothing but planks, sticks and the table, out of what it has', async () => {
    const LOGS = { oak_log: 5 };
    for (const [recipe_name, bag, num, wanted] of [
        ['stone_pickaxe', { ...LOGS, cobblestone: 5 }, 1, { stone_pickaxe: 1, cobblestone: 2 }],
        ['stone_pickaxe', { ...LOGS, cobblestone: 5, bamboo: 3 }, 1, { stone_pickaxe: 1, bamboo: 3 }],
        ['wooden_pickaxe', { birch_log: 1, oak_log: 1, spruce_log: 1 }, 1, { wooden_pickaxe: 1 }],
        ['chest', { birch_log: 1, oak_log: 1, crafting_table: 1 }, 1, { chest: 1 }],
        ['oak_door', { birch_log: 3, oak_log: 2, bamboo: 2 }, 1, { oak_door: 3, bamboo: 2 }],
        ['torch', { ...LOGS, coal: 3 }, 3, { torch: 12, oak_log: 4 }],
        ['stick', { bamboo: 3, oak_log: 1 }, 1, { stick: 1, bamboo: 1, oak_log: 1 }],
        ['stick', { bamboo: 3 }, 1, { stick: 1, bamboo: 1 }],
        ['campfire', { oak_log: 5, coal: 1 }, 1, { campfire: 1 }],
        ['stone_pickaxe', LOGS, 1, /made nothing.*still need 3 cobblestone or blackstone/],
        ['iron_pickaxe', { ...LOGS, iron_block: 1 }, 1, /still need 3 iron_ingot\.$/],
        ['iron_pickaxe', { ...LOGS, raw_iron: 3, coal: 2 }, 1, /still need 3 iron_ingot\.$/],
        ['wooden_pickaxe', { oak_log: 2 }, 1, /see no crafting table.*still need 1 planks of any kind \(1 log makes them\)/],
        ['chest', { oak_log: 6 }, 3, /cannot craft chest 3 times.*8 planks of any kind each time.*enough for 2 times/],
    ]) {
        const items = Object.entries(bag).map(([name, n], i) => ({ slot: i + 7, name, count: n }));
        const what = `${recipe_name} from ${JSON.stringify(bag)}`;
        await withBody({ items: structuredClone(items) }, async (body, run) => {
            const { success, message } = await run('craftRecipe', { recipe_name, num });
            assert.deepEqual(body.thrown, {}, what);
            if (wanted instanceof RegExp) {
                assert.equal(success, false, what);
                assert.match(message, wanted, what);
                assert.deepEqual(body.items, items, `${what} is untouched`);
                assert.equal(body.clicks + placed(body), 0, what);
                return;
            }
            assert.ok(success, `${what}: ${message}`);
            for (const [name, n] of Object.entries(wanted)) assert.equal(count(body, name), n, `${name}, ${what}: ${message}`);
        });
    }
});

test('the owner can stop at any click from logs to the pickaxe with nothing lost', async () => {
    for (const blocks of [{}, { [NEAR]: 'crafting_table' }]) {
        const before = 40 + (NEAR in blocks ? 4 : 0);
        let stopped = 0;
        await Promise.all(Array.from({ length: 45 }, (_, i) => i + 1).map(stop_at => withBody({ stop_at, items: [{ slot: 14, name: 'oak_log', count: 10 }], blocks }, async (body, run) => {
            const { status } = await run('craftRecipe', { recipe_name: 'wooden_pickaxe' }).catch(error => ({ status: error.message }));
            if (status === 'interrupted') stopped++;
            assert.equal(wood(allOf(body)), before, `stopped at click ${stop_at}: ${JSON.stringify(allOf(body))}`);
            assert.deepEqual(body.thrown, {});
            if (status === 'interrupted') assert.equal(body.has_control, false);
        })));
        assert.ok(stopped > 15, `${stopped}`);
    }
});

test('it does not look over the whole view for a table that it remembers', async () => {
    await withBody({ items: [{ slot: 0, name: 'oak_planks', count: 3 }, { slot: 1, name: 'stick', count: 2 }], blocks: { [NEAR]: 'crafting_table' } }, async (body, run) => {
        const { view } = body;
        const asked = [];
        body.view = (range, only) => {
            asked.push(only);
            return view.call(body, range, only);
        };
        body.memory.nearest = (name) => name === 'crafting_table' ? { x: 0, y: 64, z: 2, name } : undefined;
        const { success, message } = await run('craftRecipe', { recipe_name: 'wooden_pickaxe' });
        assert.ok(success, message);
        assert.deepEqual(asked, [['crafting_table']], 'only the glance that finds where it is');
    });
});

test('a known table that is gone is not looked for: it takes its own', async () => {
    await withBody({ items: [{ slot: 0, name: 'oak_log', count: 10 }] }, async (body, run) => {
        body.memory.nearest = (name) => name === 'crafting_table' ? { x: 3, y: 64, z: 5, name } : undefined;
        const { success, message } = await run('craftRecipe', { recipe_name: 'wooden_pickaxe' });
        assert.ok(success, message);
        assert.match(message, /You placed a crafting table/);
    });
});

test('a known table that is gone: it looks round for another when it has no wood for its own', async () => {
    await withBody({ items: [{ slot: 0, name: 'oak_planks', count: 3 }, { slot: 1, name: 'stick', count: 2 }], blocks: { '0,64,-3': 'crafting_table' } }, async (body, run) => {
        let turned = false, looked = false;
        const { view, lookRound, blocksAt } = body;
        body.view = async () => {
            const { blocks, ...rest } = await view.call(body);
            if (!turned) delete blocks.crafting_table; // it is behind the player
            return { blocks, ...rest };
        };
        body.lookRound = (how) => { turned = true; return lookRound.call(body, how); };
        body.blocksAt = (all) => { looked ||= all.some(at => at.join() === '3,64,5'); return blocksAt.call(body, all); };
        body.memory.nearest = (name) => name === 'crafting_table' && !looked ? { x: 3, y: 64, z: 5, name } : undefined;
        const { success, message } = await run('craftRecipe', { recipe_name: 'wooden_pickaxe' });
        assert.ok(success, message);
        assert.match(message, /crafting_table at \(3, 64, 5\) is gone[^]*The crafting table you used stands at \(0, 64, -3\)/);
    });
});

/** Lets the owner take over in the first state in which something is so. */
function stopWhen(body, isSo) {
    const { tick } = body;
    body.tick = () => {
        tick.call(body);
        if (body.has_control && isSo()) body.owner('key');
    };
}

test('stopped after the result came out it tells of it', async () => {
    for (const [recipe_name, num, bag, least] of [['wooden_pickaxe', 1, { oak_planks: 3, stick: 2 }, 1], ['torch', 40, { coal: 40, stick: 40 }, 1], ['torch', 40, { coal: 40, stick: 40 }, 160]]) {
        const items = Object.entries(bag).map(([name, n], slot) => ({ slot, name, count: n }));
        await withBody({ items, blocks: { [NEAR]: 'crafting_table' }, pace: 2 }, async (body, run) => {
            stopWhen(body, () => count(body, recipe_name) >= least);
            const { status, message } = await run('craftRecipe', { recipe_name, num });
            assert.equal(status, 'interrupted');
            assert.match(message, new RegExp(`Crafting ${recipe_name} was cut off\\. You had 0 ${recipe_name} before, and have ${count(body, recipe_name)} now\\.`));
        });
    }
});

test('stopped at any state after its table was placed it tells where that stands', async () => {
    for (const bag of [{ oak_log: 10 }, { oak_planks: 3, stick: 2, crafting_table: 1 }]) {
        await Promise.all(Array.from({ length: 24 }, (_, i) => i).map(after => {
            const items = Object.entries(bag).map(([name, n], slot) => ({ slot, name, count: n }));
            return withBody({ items }, async (body, run) => {
                let states = 0;
                stopWhen(body, () => placed(body) && states++ >= after);
                const { status, message } = await run('craftRecipe', { recipe_name: 'wooden_pickaxe' });
                if (status === 'done') return;
                const [at] = Object.keys(body.changes).filter(key => body.changes[key] === 'crafting_table');
                assert.ok(message.includes(`You placed a crafting table, and it stands at (${at.replaceAll(',', ', ')})`), `${after} states after it: ${message}`);
            });
        }));
    }
});

test('a table with a name is kept while there is another', async () => {
    for (const [named, other] of [[2, 20], [20, 2], [1, 3], [12, 20]]) {
        const items = [{ slot: 0, name: 'oak_planks', count: 3 }, { slot: 8, name: 'stick', count: 2 }, { slot: named, name: 'crafting_table', count: 1, named: true }, { slot: other, name: 'crafting_table', count: 1 }];
        await withBody({ items }, async (body, run) => {
            const { success, message } = await run('craftRecipe', { recipe_name: 'wooden_pickaxe' });
            assert.ok(success, message);
            assert.deepEqual(body.items.filter(({ name }) => name === 'crafting_table').map(item => !!item.named), [true], `named in ${named}, the other in ${other}`);
        });
    }
});

test('with see-all it says once that every table is closed in', async () => {
    await withBody({ items: [{ slot: 0, name: 'oak_planks', count: 3 }, { slot: 1, name: 'stick', count: 2 }] }, async (body, run) => {
        Object.assign(body, { sees_all: true, learnRegion: () => Promise.resolve(), view: () => Promise.resolve({ blocks: { crafting_table: { count: 1, nearest: [] } }, entities: [] }) });
        const { message } = await run('craftRecipe', { recipe_name: 'wooden_pickaxe' });
        assert.equal(message.split('closed in by other blocks').length, 2, message);
    });
});

test('a table that the owner wants left alone is not used: it takes its own', async () => {
    await withBody({ items: [{ slot: 0, name: 'oak_log', count: 10 }], blocks: { [NEAR]: 'crafting_table' } }, async (body, run) => {
        assert.ok(body.notes.forbid(AT, 'leave my table alone').done);
        const { success, message } = await run('craftRecipe', { recipe_name: 'wooden_pickaxe' });
        assert.ok(success, message);
        assert.match(message, /You placed a crafting table, and it stands at \((?!0, 64, 2\))/);
    });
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
        assert.match((await run('craftRecipe', { recipe_name: 'wooden_pickaxe' })).message, /at a crafting table, which takes 4 planks.*see no crafting table.*still need 4 planks/);
        const part = await run('craftRecipe', { recipe_name: 'stick', num: 5 });
        assert.equal(part.success, false);
        assert.match(part.message, /made nothing.*still need 7 planks of any kind \(2 logs make them\)\. What you have is enough for 1 times/);
        assert.equal(count(body, 'oak_planks'), 3);
        assert.equal(body.clicks, 0, 'and it opened nothing');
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

test('a crafting table that cannot be used does not keep one from using another', async () => {
    const items = () => [{ slot: 0, name: 'oak_planks', count: 5 }, { slot: 20, name: 'stick', count: 9 }];
    for (const [sees_all, other] of [[false, true], [true, true], [false, false]]) {
        const blocks = { [NEAR]: 'crafting_table', ...(other && { '7,64,3': 'crafting_table' }) };
        await withBody({ items: items(), blocks }, async (body, run) => {
            Object.assign(body, { sees_all, learnRegion: () => Promise.resolve() });
            const { partOf } = body;
            body.partOf = (at) => at.join() === NEAR ? Promise.resolve({}) : partOf.call(body, at); // behind something
            const { success, message } = await run('craftRecipe', { recipe_name: 'wooden_pickaxe' });
            assert.equal(success, other, message);
            if (!other) assert.match(message, /You cannot click on the crafting_table at \(0, 64, 2\).*To make one of your own you still need 2 planks/);
            assert.equal(count(body, 'wooden_pickaxe'), other ? 1 : 0);
        });
    }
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

test('a slow server gets one click on a chest, and the screen it opens is worked in', async () => {
    for (const lag of [1, 6, 30]) {
        await withBody({ lag, chests: { [NEAR]: [{ slot: 0, name: 'bread', count: 10 }] }, blocks: { [NEAR]: 'chest' } }, async (body, run) => {
            const result = await run('takeFromChest', { items: { bread: 4 } });
            assert.ok(result.success, `lag ${lag}: ${result.message}`);
            assert.equal(count(body, 'bread'), 4);
            assert.equal(body.uses, 1, `clicks with a lag of ${lag}`);
        });
    }
    await withBody({ blocks: { [NEAR]: 'chest' }, chests: { [NEAR]: [] } }, async (body, run) => {
        body.stuck_lid = true;
        assert.match((await run('viewChest', {})).message, /did not open/);
        assert.equal(body.uses, 2, 'it tries once more, after a long wait');
    });
});

test('what the server takes back is not told as done', async () => {
    for (const undo of [2, 8, 15]) {
        await withBody({ undo, chests: { [NEAR]: [{ slot: 0, name: 'diamond', count: 5 }] }, blocks: { [NEAR]: 'chest' }, items: [{ slot: 0, name: 'coal', count: 5 }] }, async (body, run) => {
            for (const [name, items] of [['takeFromChest', { diamond: 5 }], ['putInChest', { coal: 5 }]]) {
                const result = await run(name, { items });
                assert.equal(result.success, false, `${name}, undone after ${undo}: ${result.message}`);
                assert.doesNotMatch(result.message, /You (took|put)/);
                assert.match(result.message, /server/, `${name}, undone after ${undo}`);
                assert.doesNotMatch(result.message, /full/);
            }
            assert.equal(count(body, 'coal'), 5);
        });
    }
});

test('what is left over from crafting has to fit too', async () => {
    await withBody({ items: [{ slot: 0, name: 'honey_bottle', count: 16 }, ...full('dirt', 1)] }, async (body, run) => {
        const result = await run('craftRecipe', { recipe_name: 'sugar', num: 16 });
        assert.equal(result.success, false);
        assert.match(result.message, /inventory is full/);
        assert.deepEqual(body.thrown, {});
    });
    await withBody({ items: [{ slot: 0, name: 'honey_bottle', count: 16 }, ...full('dirt', 2)] }, async (body, run) => {
        assert.ok((await run('craftRecipe', { recipe_name: 'sugar', num: 16 })).success);
        assert.deepEqual(body.thrown, {});
        assert.deepEqual([count(body, 'sugar'), count(body, 'glass_bottle')], [48, 16]);
    });
});

test('the empty bucket of lava that was burned comes back', async () => {
    await withBody({ furnaces: { [NEAR]: [] }, blocks: { [NEAR]: 'furnace' }, items: [{ slot: 0, name: 'raw_iron', count: 3 }, { slot: 1, name: 'lava_bucket', count: 1 }] }, async (body, run) => {
        const result = await run('smeltItem', { item_name: 'raw_iron', num: 3 });
        assert.ok(result.success, result.message);
        assert.match(result.message, /bucket back/);
        assert.equal(count(body, 'bucket'), 1);
    });
});

test('a fire that goes out ends the wait, and the rest comes back', async () => {
    await withBody({ furnaces: { [NEAR]: [] }, blocks: { [NEAR]: 'furnace' }, speed: 20, items: [{ slot: 0, name: 'raw_iron', count: 3 }, { slot: 1, name: 'coal', count: 1 }] }, async (body, run) => {
        const task = run('smeltItem', { item_name: 'raw_iron', num: 3 });
        while (!body.boxes[NEAR][2].count) await body.nextState();
        body.boxes[NEAR].fire = 1;
        const result = await task;
        assert.equal(result.success, false);
        assert.match(result.message, /fire went out/);
        assert.equal(count(body, 'raw_iron') + count(body, 'iron_ingot'), 3);
        assert.ok(count(body, 'iron_ingot') > 0);
    });
});

test('a result that a slip took out counts', async () => {
    // with this seed a slip lands on the result with nothing on the cursor
    await withBody({ slips: 0.1, seed: 744386, items: [{ slot: 8, name: 'oak_log', count: 3 }] }, async (body, run) => {
        for (const recipe_name of ['oak_planks', 'stick', 'crafting_table']) assert.ok((await run('craftRecipe', { recipe_name, num: recipe_name === 'oak_planks' ? 3 : 1 })).success);
        assert.equal(count(body, 'crafting_table'), 1);
    });
});

test('what is on the cursor is put down before the screen closes', async () => {
    await withBody({ items: [{ slot: 0, name: 'dirt', count: 5 }] }, async (body) => {
        const task = { run: ctx => inInventory(ctx, work => work.click(36)) };
        await new TaskRunner(body, { task }).run('task', {});
        assert.deepEqual(body.cursor_at_close, { count: 0 });
        assert.equal(count(body, 'dirt'), 5);
    });
});

test('a slip does not make it move more than was asked', async () => {
    await Promise.all(Array.from({ length: 40 }, (_, i) => 7919 * (i + 1)).map(seed => withBody({ slips: 0.1, seed, blocks: { [NEAR]: 'chest' },
        chests: { [NEAR]: [{ slot: 0, name: 'bread', count: 5 }, { slot: 1, name: 'bread', count: 5 }, { slot: 2, name: 'coal', count: 64 }, { slot: 3, name: 'coal', count: 20 }] } }, async (body, run) => {
        const result = await run('takeFromChest', { items: { bread: 2, coal: 70 } });
        if (result.success) assert.deepEqual([count(body, 'bread'), count(body, 'coal')], [2, 70], `seed ${seed}`);
    })));
});

test('a task that is replaced while a chest opens leaves no screen, and the next one gets going', async () => {
    for (const [lag, wait] of [[1, 1], [6, 1], [6, 4], [30, 10]]) {
        await withBody({ lag, chests: { [NEAR]: [] }, blocks: { [NEAR]: 'chest' } }, async (body) => {
            const runner = new TaskRunner(body, TASKS);
            const first = runner.run('viewChest', {});
            while (!body.uses) await body.nextState();
            for (let i = 0; i < wait; i++) await body.nextState();
            const next = runner.run('lookAt', { target: { block_type: 'chest' } });
            assert.equal((await first).status, 'interrupted');
            assert.equal((await next).status, 'done', `lag ${lag}, replaced after ${wait}`);
            assert.equal(body.open, null);
        });
    }
});

test('a screen left open from before is closed before any task, or the task says why not', async () => {
    await withBody({ blocks: { [NEAR]: 'chest' } }, async (body, run) => {
        body.has_control = true;
        await body.openInventory();
        await body.nextState();
        assert.ok((await run('lookAt', { target: { block_type: 'chest' } })).success);
        assert.equal(body.open, null);
        await body.openInventory();
        await body.nextState();
        const real = body.closeScreen;
        body.closeScreen = () => Promise.reject(new Error('Closing the screen now would drop items.'));
        const stuck = await run('lookAt', { target: { block_type: 'chest' } });
        assert.equal(stuck.success, false);
        assert.match(stuck.message, /still open.*would drop items/);
        body.closeScreen = real;
        await body.closeScreen();
    });
});

test('a server that takes back each click while the next is made does not keep it clicking', async () => {
    const cases = [[64, 23], [64, 64], [64, 64, 64]].flatMap(stacks => [4, 6].flatMap(pace => [1, 2, 4, 7, 10].map(undo => ({ stacks, pace, undo }))));
    await Promise.all(cases.flatMap(({ stacks, pace, undo }) => ['takeFromChest', 'putInChest'].map(async (name) => {
        const coal = stacks.map((count, slot) => ({ slot, name: 'coal', count }));
        const there = name === 'takeFromChest';
        const all = stacks.reduce((sum, count) => sum + count, 0);
        await withBody({ pace, undo, stop_at: 300, chests: { [NEAR]: there ? coal : [] }, blocks: { [NEAR]: 'chest' }, items: there ? [] : coal }, async (body, run) => {
            const what = `${name} ${stacks}, clicks of ${pace}, undone after ${undo}`;
            const result = await run(name, { items: { coal: all } });
            assert.equal(result.status, 'failed', `${what}: ${result.message}`);
            assert.doesNotMatch(result.message, /You (took|put)|full/, what);
            assert.ok(body.clicks < 100, `${what}: ${body.clicks} clicks`);
            assert.equal(count(body, 'coal'), there ? 0 : all, what);
        });
    })));
});

test('what comes back onto the cursor was not put in the chest', async () => {
    for (const undo of [2, 8, 15]) {
        await withBody({ undo, only_box: true, chests: { [NEAR]: [] }, blocks: { [NEAR]: 'chest' }, items: [{ slot: 0, name: 'coal', count: 64 }] }, async (body, run) => {
            const result = await run('putInChest', { items: { coal: 40 } });
            assert.equal(result.success, false, `undone after ${undo}: ${result.message}`);
            assert.match(result.message, /^The server did not allow it.*still have 64 coal/);
        });
    }
});

test('a furnace that is protected is not told as emptied', async () => {
    for (const undo of [2, 8, 15]) {
        await withBody({ undo, furnaces: { [NEAR]: [{ slot: 2, name: 'iron_ingot', count: 8 }] }, blocks: { [NEAR]: 'furnace' } }, async (body, run) => {
            const result = await run('clearFurnace', {});
            assert.equal(result.success, false, `undone after ${undo}: ${result.message}`);
            assert.match(result.message, /server did not allow it.* 8 iron_ingot stayed/);
            assert.doesNotMatch(result.message, /You took/);
            assert.equal(count(body, 'iron_ingot'), 0);
        });
    }
});

test('a burning furnace is emptied, whenever the next item gets done', async () => {
    const items = [{ slot: 0, name: 'raw_iron', count: 12 }, { slot: 1, name: 'coal', count: 3 }, { slot: 2, name: 'iron_ingot', count: 9 }];
    const speed = 200;
    await Promise.all(Array.from({ length: 40 }, (_, i) => speed - 40 + i).map(done => withBody({ pace: 5, speed, furnaces: { [NEAR]: items }, blocks: { [NEAR]: 'furnace' } }, async (body, run) => {
        Object.assign(body.boxes[NEAR], { fire: 1e6, done });
        const result = await run('clearFurnace', {});
        assert.ok(result.success, `${done}: ${result.message}`);
        assert.deepEqual([count(body, 'coal'), count(body, 'raw_iron') + count(body, 'iron_ingot')], [3, 21]);
        assert.match(result.message, new RegExp(`${count(body, 'iron_ingot')} iron_ingot`));
        assert.match(result.message, new RegExp(`${count(body, 'raw_iron')} raw_iron`));
    })));
    // one got done on the server just before the click on the input, and the game hears of it after
    await withBody({ speed: 1e9, furnaces: { [NEAR]: items }, blocks: { [NEAR]: 'furnace' } }, async (body, run) => {
        body.boxes[NEAR].fire = 1e9;
        const task = run('clearFurnace', {});
        while (!count(body, 'raw_iron')) await body.nextState();
        body.items.find(({ name }) => name === 'raw_iron').count--;
        body.boxes[NEAR][2] = { name: 'iron_ingot', count: 1 };
        const result = await task;
        assert.ok(result.success, result.message);
        assert.deepEqual([count(body, 'raw_iron'), count(body, 'iron_ingot')], [11, 10]);
        assert.match(result.message, /10 iron_ingot/);
    });
});

test('what of the output has no room stays in the output', async () => {
    for (const input of [[], [{ slot: 0, name: 'raw_iron', count: 5 }]]) {
        const items = [{ slot: 0, name: 'iron_ingot', count: 34 }, ...full('dirt', 1)];
        await withBody({ furnaces: { [NEAR]: [...input, { slot: 2, name: 'iron_ingot', count: 50 }] }, blocks: { [NEAR]: 'furnace' }, items }, async (body, run) => {
            const result = await run('clearFurnace', {});
            assert.match(result.message, /You took 30 iron_ingot[^]*inventory is full: .*20 iron_ingot/);
            assert.deepEqual(body.cursor_at_close, { count: 0 });
            assert.deepEqual(body.boxes[NEAR][2], { name: 'iron_ingot', count: 20 });
        });
    }
});

test('what is picked up during a click stays with the player', async () => {
    const chests = { [NEAR]: [0, 1, 2].map(slot => ({ slot, name: 'coal', count: 64 })) };
    for (const name of ['takeFromChest', 'putInChest']) {
        const taking = name === 'takeFromChest';
        await Promise.all(Array.from({ length: 24 }, (_, i) => withBody({ pace: 5, chests: taking ? chests : { [NEAR]: [] }, blocks: { [NEAR]: 'chest' }, items: taking ? [] : chests[NEAR].map(item => ({ ...item })) }, async (body, run) => {
            const task = run(name, { items: { coal: 192 } });
            while (!body.open) await body.nextState();
            for (let j = 0; j < i; j++) await body.nextState();
            body.give('diamond', 3);
            const result = await task;
            assert.ok(result.success, result.message);
            assert.equal(count(body, 'diamond'), 3, `${name}, picked up after ${i}`);
        })));
    }
});

test('what arrives after the screen of a chest or furnace is waited for', async () => {
    for (const late of [1, 3]) {
        await withBody({ late, chests: { [NEAR]: [{ slot: 0, name: 'bread', count: 10 }] }, blocks: { [NEAR]: 'chest' } }, async (body, run) => {
            assert.match((await run('viewChest', {})).message, /10 bread/);
            assert.ok((await run('takeFromChest', { items: { bread: 4 } })).success);
        });
        await withBody({ late, furnaces: { [NEAR]: [{ slot: 2, name: 'iron_ingot', count: 8 }] }, blocks: { [NEAR]: 'furnace' } }, async (body, run) => {
            assert.match((await run('clearFurnace', {})).message, /You took 8 iron_ingot/);
        });
    }
});

test('a task that cuts another off finds what was on the cursor back in the inventory', async () => {
    for (const back of [1, 4, 14]) {
        await withBody({ pace: 4, back, chests: { [NEAR]: [] }, blocks: { [NEAR]: 'chest' }, items: [{ slot: 0, name: 'coal', count: 20 }] }, async (body) => {
            const runner = new TaskRunner(body, TASKS);
            const first = runner.run('putInChest', { items: { coal: 14 } });
            while (!body.cursor.count) await body.nextState();
            const next = await runner.run('discard', { items: { coal: 20 } });
            assert.equal((await first).status, 'interrupted');
            assert.equal(next.status, 'done', `back after ${back}: ${next.message}`);
        });
    }
});

test('a stop gives control back at once, also with something on the cursor or in the grid', async () => {
    const chest = { chests: { [NEAR]: [] }, blocks: { [NEAR]: 'chest' }, items: [{ slot: 0, name: 'coal', count: 20 }] };
    const crafting = { items: [{ slot: 0, name: 'oak_planks', count: 8 }] };
    for (const [options, name, params, held] of [
        [chest, 'putInChest', { items: { coal: 14 } }, body => body.cursor.count],
        [crafting, 'craftRecipe', { recipe_name: 'crafting_table' }, body => body.open?.grid?.some(({ count }) => count)],
    ]) {
        await withBody({ pace: 4, back: 4, ...options }, async (body) => {
            const runner = new TaskRunner(body, TASKS);
            const task = runner.run(name, params);
            while (!held(body)) await body.nextState();
            runner.stop('stopped');
            let states = 0;
            for (; body.has_control && states < 100; states++) await body.nextState();
            assert.ok(states <= 12, `${name}: ${states} states until the owner had control`);
            assert.equal((await task).status, 'interrupted');
            while (body.coming_back.length) await body.nextState();
            assert.deepEqual(body.thrown, {});
        });
    }
});

test('a hopper that keeps feeding a furnace is not a server that refuses', async () => {
    await withBody({ furnaces: { [NEAR]: [{ slot: 0, name: 'raw_iron', count: 5 }] }, blocks: { [NEAR]: 'furnace' } }, async (body, run) => {
        const tick = body.tick.bind(body);
        let ticks = 0;
        body.tick = () => {
            const [input] = body.boxes[NEAR];
            if (++ticks % 8 === 0) body.boxes[NEAR][0] = { name: 'raw_iron', count: (input.count ?? 0) + 1 };
            tick();
        };
        const result = await run('clearFurnace', {});
        assert.equal(result.success, false);
        assert.match(result.message, /You took \d+ raw_iron[^]*More came in meanwhile: \d+ raw_iron/);
        assert.doesNotMatch(result.message, /server|full/);
    });
});

test('a hopper or another player that empties the chest does not make the inventory full', async () => {
    const withChest = (fn) => withBody({ pace: 4, chests: { [NEAR]: [{ slot: 0, name: 'coal', count: 64 }] }, blocks: { [NEAR]: 'chest' } }, async (body, run) => {
        const task = run('takeFromChest', { items: { coal: 64 } });
        while (!body.open) await body.nextState();
        fn(body.boxes[NEAR]);
        const result = await task;
        assert.equal(result.success, false);
        assert.doesNotMatch(result.message, /full|server/);
        return result.message;
    });
    await withChest(box => { box[0] = { count: 0 }; });
    await withChest(box => { box[0] = { name: 'coal', count: 63 }; });
    // and it goes on to the next chest
    const chests = { [NEAR]: [{ slot: 0, name: 'coal', count: 9 }], '2,64,0': [{ slot: 0, name: 'coal', count: 9 }] };
    await withBody({ pace: 4, chests, blocks: { [NEAR]: 'chest', '2,64,0': 'chest' } }, async (body, run) => {
        const task = run('takeFromChest', { items: { coal: 9 } });
        while (!body.open) await body.nextState();
        body.open.box[0] = { count: 0 };
        const result = await task;
        assert.ok(result.success, result.message);
    });
});

test('when the chest closes or the owner stops, it is still told what was moved', async () => {
    const chests = { [NEAR]: [{ slot: 0, name: 'bread', count: 5 }], '2,64,0': [{ slot: 0, name: 'bread', count: 4 }] };
    const blocks = { [NEAR]: 'chest', '2,64,0': 'chest' };
    const endings = { closed: [body => body._leave(), 'failed'], stopped: [body => body.owner('key'), 'interrupted'] };
    for (const [end, status] of Object.values(endings)) {
        await withBody({ chests, blocks }, async (body, run) => {
            const task = run('takeFromChest', { items: { bread: 9 } });
            while (count(body, 'bread') < 9) await body.nextState();
            for (let i = 0; i < 5; i++) await body.nextState();
            end(body);
            const result = await task;
            assert.equal(result.status, status);
            assert.match(result.message, /You took 9 bread, as far as you saw/);
        });
        await withBody({ chests: { [NEAR]: [] }, blocks: { [NEAR]: 'chest' }, items: [{ slot: 0, name: 'coal', count: 12 }] }, async (body, run) => {
            const task = run('putInChest', { items: { coal: 12 } });
            while (count(body, 'coal')) await body.nextState();
            for (let i = 0; i < 5; i++) await body.nextState();
            end(body);
            const result = await task;
            assert.equal(result.status, status);
            assert.match(result.message, /You put 12 coal in the chest, as far as you saw/);
        });
        // on the way to the second chest
        await withBody({ chests, blocks }, async (body, run) => {
            const task = run('takeFromChest', { items: { bread: 9 } });
            while (!body.closed) await body.nextState();
            if (status === 'failed') body.refusal = 'No screens now.';
            else end(body);
            const result = await task;
            assert.equal(result.status, status);
            assert.match(result.message, /You took [54] bread\./);
        });
    }
});

test('when the mod says that it cannot open a chest, that is told and nothing is clicked', async () => {
    await withBody({ refusal: 'Use Item/Place Block is set to Toggle.', chests: { [NEAR]: [] }, blocks: { [NEAR]: 'chest' } }, async (body, run) => {
        for (const [name, params] of [['viewChest', {}], ['takeFromChest', { items: { bread: 1 } }]]) {
            const result = await run(name, params);
            assert.equal(result.message, 'Use Item/Place Block is set to Toggle.');
            assert.equal(result.status, 'failed');
        }
        assert.equal(body.uses, 0);
    });
});

test('what is picked up while the chest is open does not count as taken back either', async () => {
    for (let after = 0; after < 30; after += 3) {
        await withBody({ chests: { [NEAR]: [] }, blocks: { [NEAR]: 'chest' }, items: [{ slot: 0, name: 'coal', count: 12 }] }, async (body, run) => {
            const task = run('putInChest', { items: { coal: 12 } });
            while (!body.boxes[NEAR].some(stack => stack.count)) await body.nextState();
            for (let i = 0; i < after; i++) await body.nextState();
            body.give('coal', 10);
            const result = await task;
            assert.ok(result.success, `${after}: ${result.message}`);
            assert.match(result.message, /put 12 coal/);
        });
    }
});

test('what is picked up meanwhile does not count as taken back', async () => {
    await withBody({ chests: { [NEAR]: [] }, blocks: { [NEAR]: 'chest' }, items: [{ slot: 0, name: 'coal', count: 12 }] }, async (body, run) => {
        const task = run('putInChest', { items: { coal: 12 } });
        while (!body.uses) body.give('coal', 1), await body.nextState(); // on the way to the chest
        const result = await task;
        assert.ok(result.success, result.message);
        assert.match(result.message, /put 12 coal/);
    });
});

test('an empty bucket that has to stay in the furnace is told', async () => {
    const items = [{ slot: 0, name: 'raw_iron', count: 4 }, { slot: 1, name: 'lava_bucket', count: 1 }, ...full('dirt', 2)];
    await withBody({ furnaces: { [NEAR]: [] }, blocks: { [NEAR]: 'furnace' }, items }, async (body, run) => {
        const task = run('smeltItem', { item_name: 'raw_iron', num: 3 });
        while (body.boxes[NEAR][1].name !== 'bucket') await body.nextState();
        body.give('gravel', 1); // into the slot the lava was in
        const result = await task;
        assert.match(result.message, /bucket is still in the furnace/, result.message);
    });
});
