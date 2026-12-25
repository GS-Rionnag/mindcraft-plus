import test from 'node:test';
import assert from 'node:assert/strict';
import { FUEL, SMELTING, missing, needs, plan, planText, recipesFor } from '../../src/body/recipes.js';

const cells = (recipe) => recipe.cells.map(({ row, column }) => [row, column]);

test('recipes are those of the game', () => {
    const [stick] = recipesFor('stick').filter(recipe => recipe.count === 4);
    assert.equal(stick.size, 2);
    assert.deepEqual(cells(stick), [[0, 0], [1, 0]]);
    const [pickaxe] = recipesFor('wooden_pickaxe');
    assert.equal(pickaxe.size, 3);
    assert.deepEqual(cells(pickaxe), [[0, 0], [0, 1], [0, 2], [1, 1], [2, 1]]);
    assert.equal(needs(pickaxe), '2 stick and 3 wooden_tool_materials of any kind');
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
