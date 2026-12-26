import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GroundWay } from '../../src/body/calm/ground_way.js';
import { AIR, Blocks, FULL, LEAVES, UNKNOWN } from '../../src/body/calm/physics.js';
import { canStop } from '../../src/body/calm/leave.js';
import { WorldMemory } from '../../src/body/memory.js';
import { Scout } from '../../src/body/calm/scout.js';

const SEEN = [{ name: 'stone', bottom: 0, top: 1 }, { name: 'air' }];

/** A field along z of which only the part up to z = `seen` was seen. */
function field(seen) {
    const blocks = new Blocks(21, 12, 60);
    blocks.fill(0, 0, 0, 20, 11, 59, UNKNOWN);
    blocks.fill(0, 0, 0, 20, 5, seen, FULL);
    blocks.fill(0, 6, 0, 20, 11, seen, AIR);
    return new Scout(blocks, { x: 10.5, y: 6, z: 50.5 });
}
const state = { x: 10.5, y: 6, z: 5.5, yaw: 0 };

test('the planner gets the body back where its way was seen and lies ahead', () => {
    assert.equal(field(59).after(state), true);
    assert.equal(field(59).after({ ...state, yaw: 180 }), false); // it would have to turn round first
    assert.equal(field(4).after({ ...state, z: 8.5 }), false); // nobody has seen what it stands on
});

test('not where nobody has seen the ground three blocks on, until somebody has', () => {
    const scout = field(8), cells = [];
    assert.equal(scout.after(state), false);
    for (let x = 0; x <= 20; x++) for (let z = 9; z < 60; z++) for (let y = 0; y < 12; y++) cells.push(y < 6 ? 0 : 1, 100 + x, 50 + y, 200 + z);
    scout.learn(SEEN, cells, { x: 100, y: 50, z: 200 });
    const answers = Array.from({ length: 20 }, () => scout.after(state)); // the way is worked out anew over some states
    assert.equal(answers.at(-1), true);
});

test('its way leads round leaves, and over them where there is no other', () => {
    const over = (wide) => {
        const blocks = new Blocks(21, 12, 60);
        blocks.fill(0, 0, 0, 20, 5, 59, FULL);
        blocks.fill(10 - wide, 5, 15, 10 + wide, 5, 35, LEAVES);
        return new GroundWay(blocks, { x: 10.5, y: 6, z: 50.5 }).floorUnder(state).left;
    };
    assert.ok(over(3) < 52, `${over(3)}`); // 45 straight on
    assert.ok(over(10) > 100 && over(10) < Infinity, `${over(10)}`);
});

test('it gives the body away where it can stop, and not in a jump or at a sprint before a rim', () => {
    const memory = new WorldMemory(), cells = [];
    memory.enter('w', 'overworld');
    // ground up to z = 10, and nothing for six blocks below what is behind
    for (let x = -2; x <= 2; x++) for (let z = 0; z <= 14; z++) for (let y = 56; y <= 66; y++) cells.push(z <= 10 && y <= 63 || y === 56 ? 0 : 1, x, y, z);
    memory.learn({ world: 'w', dimension: 'overworld', types: SEEN, cells });
    const at = (z, more) => ({ x: 0.5, y: 64, z, on_ground: true, ...more }), run = 0.28;
    assert.equal(canStop(memory, at(8), at(8 - run)), true);
    assert.equal(canStop(memory, at(10.8), at(10.8 - run)), false);
    assert.equal(canStop(memory, at(10.8), at(10.8)), true); // standing there it may
    assert.equal(canStop(memory, at(8, { on_ground: false, y: 65 }), at(8)), false);
});
