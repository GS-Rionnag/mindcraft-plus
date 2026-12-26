import test from 'node:test';
import assert from 'node:assert/strict';
import { FUEL, SMELTING, groups, lacking, missing, needs, plan, planText, recipesFor, withParts } from '../../src/body/recipes.js';

const cells = (recipe) => recipe.cells.map(({ row, column }) => [row, column]);

test('recipes are those of the game', () => {
    const [stick] = recipesFor('stick').filter(recipe => recipe.count === 4);
    assert.equal(stick.size, 2);
    assert.deepEqual(cells(stick), [[0, 0], [1, 0]]);
    const [pickaxe] = recipesFor('wooden_pickaxe');
    assert.equal(pickaxe.size, 3);
    assert.deepEqual(cells(pickaxe), [[0, 0], [0, 1], [0, 2], [1, 1], [2, 1]]);
    assert.equal(needs(pickaxe), '2 stick and 3 planks of any kind');
    assert.deepEqual(recipesFor('dirt'), []);
    assert.deepEqual(recipesFor('constructor'), []);
});

test('it knows what minecraft-data does not', () => {
    assert.ok(recipesFor('oak_planks')[0].cells[0].options.includes('stripped_oak_wood'));
    assert.ok(recipesFor('black_wool')[0].cells.some(cell => cell.options.includes('yellow_wool')));
    assert.ok(recipesFor('red_shulker_box').length && recipesFor('red_bundle').length);
    assert.equal(SMELTING.raw_iron, 'iron_ingot');
    assert.equal(FUEL.coal, 8);
    assert.equal(FUEL.crimson_planks, undefined);
});

test('what is missing counts mixed kinds together', () => {
    const [chest] = recipesFor('chest');
    assert.deepEqual(missing(chest, { oak_planks: 5, birch_planks: 3 }), []);
    assert.equal(missing(chest, { oak_planks: 5 })[0].count, 3);
    assert.equal(missing(chest, { oak_planks: 5 }, 2)[0].count, 11);
});

test('plans begin with what there is', () => {
    const birch = plan('wooden_pickaxe', 1, { birch_log: 2 });
    assert.deepEqual(birch.missing, {});
    assert.deepEqual(birch.steps.at(-1), { smelt: false, from: { stick: 2, birch_planks: 3 }, item: 'wooden_pickaxe', count: 1, table: true });
    assert.deepEqual(plan('iron_pickaxe', 1, { stick: 2 }).missing, { raw_iron: 3 });
    assert.deepEqual(plan('chest', 1, { oak_log: 1, birch_planks: 3 }).missing, { oak_log: 1 });
    assert.deepEqual(plan('iron_block', 1, { iron_nugget: 5 }).missing, { raw_iron: 9 });
    assert.match(planText('stick', 1, { stick: 3 }), /already have 3 stick/);
    assert.match(planText('dirt', 1, {}), /has to be found/);
});

test('every plan adds up', () => {
    const items = ['wooden_pickaxe', 'red_bed', 'piston', 'enchanting_table', 'iron_nugget', 'iron_block', 'bamboo_block', 'cake', 'beacon', 'tnt', 'white_wool', 'black_dye', 'netherite_ingot', 'stone_bricks'];
    for (const have of [{}, { oak_log: 3, iron_ingot: 2, stick: 1 }, { birch_planks: 5, white_wool: 3, iron_block: 1 }, { iron_nugget: 5, gold_ingot: 1 }]) {
        for (const item of items) for (const count of [1, 7]) {
            const { missing: lacking, steps } = plan(item, count, { ...have, [item]: 0 });
            const stock = { ...have, [item]: 0 };
            for (const [name, n] of Object.entries(lacking)) stock[name] = (stock[name] ?? 0) + n;
            for (const { from, item: made, count: n } of steps) {
                for (const [name, used] of Object.entries(from)) {
                    stock[name] = (stock[name] ?? 0) - used;
                    assert.ok(stock[name] >= 0, `${item}: ${name}`);
                }
                stock[made] = (stock[made] ?? 0) + n;
            }
            assert.ok(stock[item] >= count, item);
            assert.ok(!('undefined' in lacking), item);
        }
    }
});

/** Does what withParts says, and the craft itself, with nothing but what is in the bag. @returns {Object} what is left. */
function carryOut(recipe, times, have, steps, table) {
    const stock = { ...have };
    const craft = (some, crafts, keep = {}) => {
        for (const { options, cells: slots } of groups(some)) {
            let need = slots.length * crafts;
            for (const name of options) {
                const used = Math.max(0, Math.min(need, (stock[name] ?? 0) - (keep[name] ?? 0)));
                stock[name] = (stock[name] ?? 0) - used;
                need -= used;
            }
            assert.equal(need, 0, `${need} short for ${needs(some)}`);
        }
    };
    for (const step of steps) {
        craft(step.recipe, step.times, step.keep);
        stock[step.item] = (stock[step.item] ?? 0) + step.times * step.recipe.count;
    }
    if (table) stock.crafting_table--;
    craft(recipe, times);
    return Object.fromEntries(Object.entries(stock).filter(([, count]) => count));
}

// what is in the bag, whether a table has to be made, the steps, and what is missing
const BAGS = [
    ['wooden_pickaxe', 1, { oak_log: 10 }, true, '3 oak_planks, 1 stick, 1 crafting_table'],
    ['wooden_pickaxe', 1, { oak_log: 10 }, false, '2 oak_planks, 1 stick'],
    ['wooden_pickaxe', 1, { oak_log: 7, oak_planks: 4 }, false, '1 oak_planks, 1 stick'],
    ['wooden_pickaxe', 1, { oak_log: 1, birch_log: 1, spruce_log: 1 }, true, '1 oak_planks, 1 birch_planks, 1 spruce_planks, 1 stick, 1 crafting_table'],
    ['wooden_pickaxe', 1, { oak_log: 2, bamboo: 3 }, false, '2 oak_planks, 1 stick'],
    ['wooden_pickaxe', 1, { oak_planks: 2, spruce_planks: 3 }, false, '1 stick'],
    ['wooden_pickaxe', 1, { oak_log: 2 }, true, null, '1 planks of any kind (1 log makes them)'],
    ['wooden_pickaxe', 1, {}, true, null, '9 planks of any kind (3 logs make them)'],
    ['wooden_pickaxe', 1, { bamboo_block: 3 }, false, '3 bamboo_planks, 1 stick'],
    ['wooden_pickaxe', 1, { stripped_warped_stem: 2 }, false, '2 warped_planks, 1 stick'],
    ['stone_pickaxe', 1, { oak_log: 7, oak_planks: 1, stick: 2, cobblestone: 8 }, false, ''],
    ['stone_pickaxe', 1, { oak_log: 7 }, true, null, '3 cobblestone or blackstone or cobbled_deepslate'],
    ['stone_pickaxe', 1, {}, false, null, '3 cobblestone or blackstone or cobbled_deepslate and 2 planks of any kind (1 log makes them)'],
    ['stone_sword', 1, { oak_log: 7, oak_planks: 1, cobblestone: 5, bamboo: 3 }, false, '1 oak_planks, 1 stick'],
    ['iron_pickaxe', 1, { oak_log: 3, iron_block: 1 }, false, null, '3 iron_ingot'],
    ['iron_pickaxe', 1, { oak_log: 3, raw_iron: 3, coal: 2 }, false, null, '3 iron_ingot'],
    ['iron_pickaxe', 1, { iron_ingot: 3, oak_door: 4 }, false, null, '2 planks of any kind (1 log makes them)'],
    ['chest', 1, { birch_log: 1, oak_log: 1 }, false, '1 birch_planks, 1 oak_planks'],
    ['chest', 2, { oak_log: 5, birch_planks: 1 }, false, '4 oak_planks'],
    ['oak_door', 1, { birch_log: 4, oak_log: 2 }, true, '2 oak_planks, 1 birch_planks, 1 crafting_table'],
    ['oak_door', 1, { birch_log: 9, oak_log: 1 }, false, null, '2 oak_planks (1 log makes them)'],
    ['campfire', 1, { oak_log: 4, coal: 1 }, false, '1 oak_planks, 1 stick'],
    ['campfire', 1, { oak_log: 3, coal: 1 }, false, null, '2 planks of any kind (1 log makes them)'],
    ['torch', 4, { oak_log: 3, coal: 4 }, false, '1 oak_planks, 1 stick'],
    ['torch', 4, { oak_log: 3 }, false, null, '4 coal or charcoal'],
    ['white_bed', 1, { oak_log: 3, white_wool: 2, string: 4 }, false, null, '1 white_wool'],
    ['shield', 1, { oak_log: 3, iron_ingot: 1 }, true, '3 oak_planks, 1 crafting_table'],
    ['oak_boat', 1, { oak_log: 2 }, false, '2 oak_planks'],
    ['crafting_table', 1, { oak_log: 1 }, false, '1 oak_planks'],
    ['oak_planks', 1, { birch_log: 1 }, false, null, '1 logs'],
];

test('planks, sticks and the table are made out of whatever wood there is, and nothing else is', () => {
    for (const [item, times, have, table, how, lacks] of BAGS) {
        const what = `${times} ${item} from ${JSON.stringify(have)}`;
        const recipe = recipesFor(item).toSorted((a, b) => b.size - a.size)[0];
        const { steps, missing: short } = withParts(recipe, times, have, table);
        if (lacks) {
            assert.ok(lacking(short).startsWith(lacks) || lacks === '1 logs' && /^1 .*log/.test(lacking(short)), `${what}: ${lacking(short)}`);
            continue;
        }
        assert.deepEqual(short, [], what);
        assert.deepEqual(steps.map(({ item: name, times: n }) => `${n} ${name}`).sort(), how ? how.split(', ').sort() : [], what);
        const left = carryOut(recipe, times, have, steps, table);
        if (have.bamboo) assert.equal(left.bamboo, have.bamboo, what);
    }
});

test('with what is missing added, everything can be made', () => {
    let seed = 7;
    const upto = (n) => (seed = seed * 48271 % 2147483647) % (n + 1);
    const wood = ['oak_log', 'birch_log', 'oak_planks', 'birch_planks', 'stick', 'bamboo_block', 'stripped_oak_log', 'cobblestone', 'iron_ingot', 'coal', 'iron_block', 'bamboo'];
    let made = 0;
    for (let round = 0; round < 3000; round++) {
        const item = ['wooden_pickaxe', 'stone_sword', 'chest', 'oak_door', 'torch', 'campfire', 'shield', 'birch_boat', 'iron_pickaxe'][upto(8)];
        const [recipe] = recipesFor(item);
        const have = Object.fromEntries(wood.filter(() => upto(2) === 0).map(name => [name, 1 + upto(5)]));
        const times = 1 + upto(2), table = upto(1) === 1;
        const { steps, missing: short } = withParts(recipe, times, have, table);
        if (!short.length) {
            const left = carryOut(recipe, times, have, steps, table);
            for (const name of ['iron_block', 'bamboo']) assert.equal(left[name], have[name], name);
            made++;
            continue;
        }
        for (const { words, count } of short) {
            const name = words.includes('any kind') ? words.startsWith('logs') ? 'oak_log' : 'oak_planks' : words.split(' or ')[0];
            have[name] = (have[name] ?? 0) + count;
        }
        const again = withParts(recipe, times, have, table);
        assert.deepEqual(again.missing, [], `${times} ${item} from ${JSON.stringify(have)}`);
        carryOut(recipe, times, have, again.steps, table);
    }
    assert.ok(made > 500, `${made}`);
});
