import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CalmPlanner } from '../../src/body/calm/calm_planner.js';
import { forTheWalker } from '../../src/body/calm/leave.js';
import { kindOf } from '../../src/body/calm/kinds.js';
import { GENTLE, LIMITS } from '../../src/body/calm/limits.js';
import { AIR, Blocks, FULL, Player } from '../../src/body/calm/physics.js';
import { Style, readStyle, styleNames } from '../../src/body/calm/style.js';

const weaver = readStyle('weaver');

/** A walk of 60 blocks over a field, with a roof over it or a gorge beside it. */
function walk({ seed = 1, style = { name: 'weaver', seed }, roof = false, gorge = false, wary = false } = {}) {
    const blocks = new Blocks(40, 14, 80), start = { x: 20.5, y: 6, z: 5.5, yaw: 0 };
    blocks.fill(0, 0, 0, 39, 5, 79, FULL);
    if (roof) blocks.fill(0, 8, 0, 39, 8, 79, FULL);
    if (gorge) blocks.fill(22, 0, 0, 39, 5, 79, 0);
    const goal = { x: 20.5, y: 6, z: 65.5 }, planner = new CalmPlanner(blocks, { start, goal }, { seed, view: GENTLE, style }), me = new Player(blocks, start), yaws = [];
    planner.wary = wary;
    let t = 0;
    for (; t < 400 && Math.abs(me.z - goal.z) > 1; t++) {
        const { keys, mouse } = planner.act(t, { x: me.x, y: me.y, z: me.z, yaw: me.yaw, pitch: 0 });
        me.tick(keys, mouse * LIMITS.degrees_per_step);
        yaws.push(me.yaw);
    }
    return { ticks: t, yaws, damage: me.damage, habits: planner.style?.log ?? [], there: Math.abs(me.x - goal.x) < 2 };
}

test('over open ground the weaver goes left and right, softly and at no loss of time', () => {
    const straight = walk({ style: null }), seeds = [1, 2, 3].map(seed => walk({ seed }));
    for (const { ticks, there, damage } of seeds) {
        assert.ok(there);
        assert.equal(damage, 0);
        assert.ok(ticks < straight.ticks * 1.06, `${ticks} ticks, and ${straight.ticks} straight on`);
    }
    assert.ok(seeds.some(({ yaws }) => Math.max(...yaws) > 8 && Math.min(...yaws) < -8));
    // soft: while a habit is on, the view never changes its speed by much from one tick to the next
    for (const { yaws, habits } of seeds) for (const [from, , , , ticks] of habits) {
        for (let i = from + 3; i < from + (ticks ?? 0); i++) assert.ok(Math.abs(yaws[i] - 2 * yaws[i - 1] + yaws[i - 2]) < 3, `a jerk at tick ${i}`);
    }
});

test('no two walks are alike, and the same seed gives the same one', () => {
    const [one, again, other] = [walk({ seed: 4 }), walk({ seed: 4 }), walk({ seed: 5 })];
    assert.deepEqual(one.habits, again.habits);
    assert.notDeepEqual(one.habits, other.habits);
});

test('it has no habits under a low roof, beside a drop or when something is on', () => {
    for (const where of [{ roof: true }, { gorge: true }, { wary: true }]) {
        const { habits, there, damage } = walk(where);
        assert.deepEqual(habits, [], JSON.stringify(where));
        assert.ok(there);
        assert.equal(damage, 0);
    }
});

test('a habit that was used comes less often for a while', () => {
    const style = new Style(weaver, 1);
    style.used.set('weave', 100);
    assert.ok(style._weight('weave', 100) < weaver.habits.weave.weight / 2);
    assert.equal(style._weight('weave', 100 + weaver.habits.weave.fresh), weaver.habits.weave.weight);
});

test('every style file has all that a style needs, and an unknown one is refused', () => {
    for (const name of styleNames()) {
        const style = readStyle(name);
        for (const mood of ['hurry', 'normal', 'playful', 'careful']) assert.ok(style.moods[mood], `${name} has no ${mood}`);
        for (const habit of Object.values(style.habits)) for (const what of ['sides', 'degrees', 'hold', 'turn']) assert.ok(habit[what][0] <= habit[what][1]);
    }
    assert.throws(() => readStyle('../weaver'), /no style/);
});

test('an edge, stairs and a door ahead are for the walker, unseen ground and a step are not', () => {
    const at = { x: 0.5, y: 64, z: 0.5, yaw: 0, on_ground: true };
    const memory = (of) => ({ get: (x, y, z) => of(x, y, z) }), air = { name: 'air' }, stone = { name: 'stone', top: 1 };
    assert.equal(forTheWalker(memory((x, y, z) => y < (z > 2 ? 50 : 64) ? stone : air), at), 'at an edge');
    assert.equal(forTheWalker(memory((x, y, z) => y < (z > 2 ? 62 : 64) ? stone : air), at), null);
    assert.equal(forTheWalker(memory((x, y, z) => z > 2 && y < 62 ? undefined : y < 64 ? stone : air), at), null);
    assert.equal(forTheWalker(memory((x, y, z) => y < 64 ? stone : x === 0 && z === 2 && y < 66 ? { name: 'oak_door', top: 1 } : air), at), 'at a door');
    assert.equal(forTheWalker(memory((x, y, z) => y < 64 ? stone : z === 2 && y === 64 ? { name: 'stone_stairs', top: 1 } : air), at), 'at stairs');
    // it goes along the edge and not over it
    assert.equal(forTheWalker(memory((x, y, z) => y < (z > 2 ? 50 : 64) ? stone : air), { ...at, x: 1.5 }, { x: 1.2, z: 0.5 }), null);
});

test('far below the goal the walker finds the way, and a wooden door is no wall for the planner', () => {
    const flat = { get: (x, y) => y < 64 ? { name: 'stone', top: 1 } : { name: 'air' } }, at = { x: 0.5, y: 64, z: 0.5, yaw: 0, on_ground: true };
    assert.equal(forTheWalker(flat, at, at, { x: 10, y: 74, z: 0 }), 'far below the goal');
    assert.equal(forTheWalker(flat, at, at, { x: 60, y: 74, z: 0 }), null);
    assert.equal(kindOf({ name: 'oak_door', top: 1 }), AIR);
    assert.equal(kindOf({ name: 'iron_door', top: 1 }), FULL);
});
