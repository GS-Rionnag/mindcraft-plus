import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../../src/body/works/check.js';
import { footFirst } from '../../src/body/works/gate.js';
import { PRICES, priceTable } from '../../src/body/works/prices.js';
import { made, plan } from './helpers/works_world.js';

// What it chooses on made-up ground of each kind, with each kind of tools, with and without blocks to place. In all of them the
// thing in the way is 71 blocks wide, so that walking round is long, and one gets round at both ends.

const SIZE = [81, 26, 44], G = 12, HALF = 35; // G: the height of the feet
const START = { x: 40.5, y: G, z: 10.5 };
const TOOLS = { hand: [], stone: ['stone_pickaxe', 'stone_shovel'], iron: ['iron_pickaxe', 'iron_shovel'] };
const inside = (x) => Math.abs(x - 40) <= HALF;
/** Ground by the height of its top at each place. */
const ground = (top, of) => (x, y, z) => y < top(x, z) - 1 ? of : y < top(x, z) ? of === 'dirt' ? 'grass_block' : of : 'air';
/** The ground behind z 18 is so much higher, and goes up by steps at the ends. */
const bank = (high, of) => ({ name: ground((x, z) => G + (z < 18 ? 0 : inside(x) ? high : Math.min(high, z - 17)), of), up: high });
const wall = (thick, of) => ({ name: ground((x, z) => G + (inside(x) && z >= 18 && z < 18 + thick ? 4 + x % 2 : 0), of) });
const ravine = (wide, deep) => ({ name: ground((x, z) => G - (inside(x) && z >= 18 && z < 18 + wide ? deep : 0), 'dirt') });
/** Water up to a block under the feet, and behind it a bank so high. */
const river = (wide, high) => ({
    name: (x, y, z) => inside(x) && z >= 18 && z < 18 + wide && y >= G - 4 && y < G ? 'water' : ground((_, at_z) => G + (at_z < 18 + wide ? 0 : inside(x) ? high : Math.min(high, at_z - 17 - wide)), 'dirt')(x, y, z), up: high,
});

// what it does by hand, with stone tools and with iron ones. Null: it goes round, or through the water, or jumps over it
const GROUNDS = [
    ['a bank of dirt, 2 high', bank(2, 'dirt'), 'cut', 'cut', 'cut'],
    ['a bank of dirt, 3 high', bank(3, 'dirt'), 'cut', 'cut', 'cut'],
    ['a bank of dirt, 4 high, which is too much for one cut', bank(4, 'dirt'), null, null, null],
    ['a bank of stone, 2 high', bank(2, 'stone'), null, 'cut', 'cut'],
    ['a bank of stone, 3 high', bank(3, 'stone'), null, 'cut', 'cut'],
    ['a wall of dirt, 2 thick', wall(2, 'dirt'), 'open', 'open', 'open'],
    ['a wall of stone, 2 thick', wall(2, 'stone'), null, 'open', 'open'],
    ['a wall of stone, 3 thick', wall(3, 'stone'), null, null, 'open'],
    ['a wall of stone, 5 thick', wall(5, 'stone'), null, null, null],
    ['a ravine, 2 wide', ravine(2, 9), null, null, null],
    ['a ravine, 6 wide', ravine(6, 9), null, null, null],
    ['a ditch, 5 wide and 3 deep, whose far side it cuts', ravine(5, 3), 'cut', 'cut', 'cut'],
    ['a river', river(5, 0), null, null, null],
    ['a river with a bank of 2 behind it, where digging would let the water in', river(5, 2), null, null, null],
];

for (const [what, { name, up = 0 }, ...kinds] of GROUNDS) test(what, () => {
    const goal = { x: 40.5, y: G + up, z: 34.5 }, blocks = made(SIZE, name);
    let before = Infinity;
    for (const [i, [tools, items]] of Object.entries(TOOLS).entries()) {
        const at = (hotbar) => {
            const way = plan(blocks, START, goal, priceTable(hotbar), { idle: true }), { foot, open } = footFirst(way, START, goal);
            way.again(START);
            return { best: way.best(START), foot, open };
        };
        const { best, foot, open } = at(items), { jobs, ticks } = best;
        assert.equal(jobs[0]?.kind ?? null, kinds[i], `${tools}: ${JSON.stringify(best)}, ${foot.ticks} on foot`);
        assert.ok(jobs.length <= 1);
        assert.equal(check(blocks.stuffAt, jobs), null);
        assert.ok(jobs.length ? open && ticks + PRICES.habit < foot.ticks : Math.abs(ticks - foot.ticks) < 6, `${tools}: ${ticks} ticks, ${foot.ticks} on foot`);
        assert.ok(ticks <= before + 1e-9, `better tools make it slower: ${ticks} after ${before}`);
        before = ticks;
        // it places nothing yet, and is only told the names of what is in the hotbar. How many blocks there are has to matter once it does
        assert.deepEqual(at([...items, 'dirt']).best, best, `${tools}, with blocks to place`);
    }
});
