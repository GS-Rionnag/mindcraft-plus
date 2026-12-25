// How long planPath takes on a large known world: node tests/unit/path_timing.js

import process from 'node:process';
import { Planning, planPath } from '../../src/body/path/plan.js';
import { SeenBlocks } from '../../src/body/skills/ground.js';
import { largeWorld, wallAcross, wideWall } from './helpers/path_large.js';

const { world, ground, known } = largeWorld(1);
// looked up by text, the slowest kind of memory there is likely to be
const memory = new SeenBlocks();
for (let x = 0; x < 100; x++) for (let y = 0; y < 40; y++) for (let z = 0; z < 100; z++) {
    const block = world.get(x, y, z);
    if (block) memory.add([block]);
}
const spot = (x, z) => ({ x: x + 0.5, y: ground(x, z) + 1, z: z + 0.5 });
const maze = wallAcross();
const wide = wideWall(90, 5);
const CASES = [
    ['10 blocks', memory, spot(50, 50), { ...spot(58, 56), radius: 1 }],
    ['corner to corner', memory, spot(2, 2), { ...spot(97, 97), radius: 1 }],
    ['to unseen ground outside', memory, spot(50, 50), { x: 300, y: 20, z: 50, radius: 2 }],
    ['no way: 10 up in the air', memory, spot(2, 2), { x: 60.5, y: ground(60, 60) + 10, z: 60.5, radius: 1 }],
    ['walls with gaps at alternate ends', maze.world, maze.from, maze.goal],
    ['round a wall 90 wide', wide.world, wide.from, wide.goal],
];
console.log(`${known} known blocks, Node ${process.version}`);
const RUNS = 40;
/** @param {Function} plan - gives [result, times of the calls it took]. */
function measure(name, plan) {
    const all = [];
    let result, calls;
    for (let i = 0; i < RUNS; i++) {
        [result, calls] = plan();
        all.push(calls);
    }
    const longest = all.map(times => Math.max(...times)).sort((a, b) => a - b);
    const total = all.map(times => times.reduce((a, b) => a + b)).sort((a, b) => a - b);
    console.log(`  ${name}: ${result.status}, ${result.moves.length} moves, ${calls.length} calls, ` +
        `total ${total[RUNS / 2].toFixed(1)} ms (median), longest call ${longest[RUNS / 2].toFixed(1)} ms (median) ${longest.at(-1).toFixed(1)} ms (worst)`);
}
function timed(calls, fn) {
    const start = performance.now();
    const result = fn();
    calls.push(performance.now() - start);
    return result;
}
for (const [name, where, from, goal] of CASES) {
    console.log(name);
    measure('planPath', () => {
        const calls = [];
        let result;
        do result = timed(calls, () => planPath(where, from, goal, { previous: result?.look }));
        while (result.unfinished);
        return [result, calls];
    });
    measure('Planning, 15 ms a call', () => {
        const calls = [];
        const planning = timed(calls, () => new Planning(where, from, goal));
        let result;
        while (!result) result = timed(calls, () => planning.advance({ ms: 15 }));
        return [result, calls];
    });
}
