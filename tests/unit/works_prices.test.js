import { test } from 'node:test';
import assert from 'node:assert/strict';
import { breakTicks, diggingTicks, priceTable } from '../../src/body/works/prices.js';

test('the ticks to crack a block are the game\'s', () => {
    const tools = (kind) => [null, ...['wooden', 'stone', 'iron', 'diamond'].map(of => `${of}_${kind}`)];
    const row = (name, kind) => tools(kind).map(tool => breakTicks(name, tool));
    for (const name of ['dirt', 'sand']) assert.deepEqual(row(name, 'shovel'), [15, 8, 4, 3, 2], name);
    for (const name of ['grass_block', 'gravel']) assert.deepEqual(row(name, 'shovel'), [18, 9, 5, 3, 3], name);
    assert.deepEqual(row('stone', 'pickaxe'), [150, 23, 12, 8, 6]); // by hand the game takes 151: it adds up in floats
    assert.equal(breakTicks('iron_ore', 'iron_pickaxe'), 15);
    assert.equal(breakTicks('iron_ore', 'wooden_pickaxe'), 150); // the wrong tool, but quicker than a hand
    assert.equal(breakTicks('bedrock', 'diamond_pickaxe'), Infinity);
    assert.equal(breakTicks('sulfur'), Infinity);
});

test('the table takes the quickest tool in the hotbar, and says what it wears', () => {
    const table = priceTable(['iron_pickaxe', 'bread', 'stone_shovel', 'dirt']);
    assert.deepEqual(table.stone, { ticks: 8, wear: 3 });
    assert.deepEqual(table.dirt, { ticks: 4, wear: 1 });
    assert.deepEqual(table.oak_leaves, { ticks: 6, wear: 0 });
    assert.equal(table.cinnabar, undefined);
    assert.deepEqual(priceTable([]).stone, { ticks: 150, wear: 0 });
});

test('low stairs cost what the design reckons', () => {
    const with15 = (each) => Math.round(diggingTicks(each) + 15);
    assert.deepEqual([3, 6, 9].map(n => with15(Array(n).fill(18))), [105, 195, 285]);
    assert.deepEqual([3, 6, 9].map(n => with15(Array(n).fill(8))), [68, 120, 173]);
});
