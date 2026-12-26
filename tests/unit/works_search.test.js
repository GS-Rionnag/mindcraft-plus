import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../../src/body/works/check.js';
import { STUFF } from '../../src/body/works/may_dig.js';
import { priceTable } from '../../src/body/works/prices.js';
import { HAND, IRON, bestOf, made, plan } from './helpers/works_world.js';

/** A bank across the way, so high, in the middle of a wide field. */
const bank = (half, high = 2) => (x, y, z) => {
    const top = Math.abs(x - 40) <= half && z >= 20 ? 8 + high : 8;
    return y < top - 1 ? 'dirt' : y < top ? 'grass_block' : 'air';
};
const BANK = [[81, 20, 40], { x: 40.5, y: 8, z: 14.5 }];

test('it cuts a step into a wide bank, and walks round a narrow one', () => {
    const goal = { x: 40.5, y: 10, z: 28.5 }, [size, start] = BANK;
    // the field behind is as high as the bank, and one gets up at the sides by a slope
    const field = (half) => made(size, (x, y, z) => {
        const side = Math.abs(x - 40) - half, top = z < 20 ? 8 : side <= 0 ? 10 : z === 20 ? 9 : 10;
        return y < top - 1 ? 'dirt' : y < top ? 'grass_block' : 'air';
    });
    const wide = bestOf(field(30), start, goal, HAND);
    assert.deepEqual(wide.jobs, [{ kind: 'cut', stand: [40, 8, 19], exit: [40, 10, 21], cells: [[40, 9, 20]], ticks: 45 }]);
    assert.equal(check(field(30).stuffAt, wide.jobs), null);
    assert.deepEqual(bestOf(field(6), start, goal, HAND).jobs, []);
    assert.equal(plan(field(30), start, goal, HAND, { jobs: false }).best(start).jobs.length, 0);
});

test('a bank whose top nobody has seen is cut too, if the air over it was seen', () => {
    const real = bank(40), [size, start] = BANK, seen = made(size, (x, y, z) => z > 20 && y < 10 || z === 20 && y < 8 || y < 7 ? null : real(x, y, z));
    const { jobs, look } = bestOf(seen, start, { x: 40.5, y: 10, z: 34.5 }, HAND);
    assert.equal(jobs[0]?.kind, 'cut');
    assert.ok(look);
});

test('a ridge known from both sides is opened where that is quickest for the tools', () => {
    const name = (x, y, z) => {
        const soft = x >= 48 && x <= 50, high = 3 + Math.abs(x * 5 % 2), thick = soft ? 2 : 3;
        return y < 8 ? 'grass_block' : z >= 18 && z < 18 + thick && y < 8 + high ? soft ? y === 7 + high ? 'grass_block' : 'dirt' : 'stone' : 'air';
    };
    const blocks = made([81, 20, 40], name), start = { x: 40.5, y: 8, z: 10.5 }, goal = { x: 40.5, y: 8, z: 30.5 };
    const iron = bestOf(blocks, start, goal, priceTable(['iron_pickaxe'])), hand = bestOf(blocks, start, goal, HAND);
    assert.ok(iron.jobs.length === 1 && Math.abs(iron.jobs[0].stand[0] - 40) < 2, JSON.stringify(iron));
    assert.ok(hand.jobs.length === 1 && hand.jobs[0].stand[0] >= 48 && hand.jobs[0].stand[0] <= 50, JSON.stringify(hand));
});

test('looking in vain for the end of a cliff makes looking further on dearer', () => {
    const [size, start] = BANK, blocks = made(size, bank(40)), goal = { x: 40.5, y: 10, z: 34.5 };
    const at = { x: 2, y: 8, z: 14 };
    // without what a wall that was seen adds, which is as much in both
    assert.ok(plan(blocks, start, goal, HAND, { looked: [{ x: 2, z: 16, times: 1 }], shut: 0 })._unseen(at) > 1.4 * plan(blocks, start, goal, HAND, { shut: 0 })._unseen(at));
});

test('the check finds what the search must never send', () => {
    const blocks = made([20, 16, 20], (x, y, z) => y < 6 ? 'grass_block' : z >= 9 && z <= 10 && y < 8 + x % 3 ? 'stone' : 'air'), { stuffAt } = blocks;
    const good = { kind: 'open', stand: [7, 6, 8], exit: [7, 6, 11], cells: [[7, 7, 9], [7, 6, 9], [7, 7, 10], [7, 6, 10]] };
    assert.equal(check(stuffAt, [good]), null);
    assert.match(check(stuffAt, [{ ...good, cells: good.cells.slice(1) }]).why, /in the way/);
    assert.match(check(stuffAt, [{ ...good, stand: [7, 6, 6] }]).why, /no job/);
    assert.match(check(stuffAt, [{ ...good, stand: [7, 7, 8] }]).why, /no job|stand/);
    const later = (x, y, z) => x === 7 && y === 5 && z === 10 ? STUFF.AIR : stuffAt(x, y, z);
    assert.match(check(later, [good]).why, /nothing to stand on/);
    const guarded = (x, y, z) => x === 9 && y === 9 && z === 9 ? STUFF.BUILT : stuffAt(x, y, z);
    assert.match(check(guarded, [good]).why, /built/);
});

test('what is unseen at the back of a ridge is no way through when its front was seen, and its foot can be stood on', () => {
    // it came by behind: of the ridge it saw the bumps and not the niches between them, and not the ground at its foot
    const start = { x: 40.5, y: 8, z: 32.5 }, goal = { x: 40.5, y: 8, z: 6.5 }, thick = (x) => 2 + x % 2;
    const real = (x, y, z) => y < 8 ? 'grass_block' : z >= 18 && z < 18 + thick(x) && y < 12 + x % 3 ? 'stone' : 'air';
    const seen = (from_behind) => made([81, 20, 40], (x, y, z) => {
        const inside = z > 18 && z < 18 + thick(x) - 1 && y < 12, niche = x % 2 === 0 && z === 19 && y < 12, foot = z >= 19 && z <= 21 && y === 7;
        return from_behind && (inside || niche || foot) ? null : real(x, y, z);
    });
    const [known, came_by] = [false, true].map(from_behind => bestOf(seen(from_behind), start, goal, IRON));
    assert.deepEqual(known.jobs.map(({ kind }) => kind), ['open']);
    assert.deepEqual(came_by.jobs.map(({ kind }) => kind), ['open'], JSON.stringify(came_by));
    assert.equal(check(seen(true).stuffAt, came_by.jobs, { planned: true }), null);
    assert.match(check(seen(true).stuffAt, came_by.jobs).why, /nothing to stand on/); // it has to see that ground before it digs
});
