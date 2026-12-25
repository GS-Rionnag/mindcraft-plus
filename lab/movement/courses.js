// The practice courses. Each is made from a few numbers, so that there are variants the learner never sees.
//
// A course is flat ground at height FLOOR with things on it. South (z going up) is yaw 0, and a positive turn is to the
// right, which is west (x going down), as in the game.

import { Blocks, FULL } from './physics.js';

export const FLOOR = 4; // where the feet are
const HIGH = 14;
const SKY = 6; // walls of a course without a ceiling

function ground(width, length) {
    const blocks = new Blocks(width, HIGH, length);
    blocks.fill(0, FLOOR - 1, 0, width - 1, FLOOR - 1, length - 1, FULL);
    return blocks;
}

/** A straight corridor. `ceiling` is how many blocks high it is inside. */
function corridor({ length = 40, width = 3, ceiling = 2, start_x = 0.5, yaw = 0 }) {
    const blocks = ground(width + 2, length + 14);
    for (const x of [0, width + 1]) blocks.fill(x, FLOOR, 0, x, FLOOR + ceiling, length + 13, FULL);
    blocks.fill(0, FLOOR + ceiling, 0, width + 1, FLOOR + ceiling, length + 13, FULL);
    blocks.fill(0, FLOOR, 0, width + 1, FLOOR + ceiling, 0, FULL);
    return { blocks, start: { x: 1 + Math.max(0.4, start_x * width), z: 2.5, yaw }, goal: { x1: 1, x2: width + 1, z1: 2.5 + length, z2: 4.5 + length } };
}

/** Nothing but ground, and a goal of one block that is not straight ahead. The angle is to the right of where it looks. */
function open({ distance = 32, angle = 27, yaw = 0 }) {
    const reach = Math.ceil(distance) + 6, middle = reach + 0.5;
    const blocks = ground(2 * reach + 1, 2 * reach + 1);
    const way = (yaw + angle) * Math.PI / 180;
    const x = middle - Math.sin(way) * distance, z = middle + Math.cos(way) * distance;
    return { blocks, start: { x: middle, z: middle, yaw }, goal: { x1: x - 0.5, x2: x + 0.5, z1: z - 0.5, z2: z + 0.5 } };
}

/** A path between walls that turns left and right by turns, under the open sky. */
function zigzag({ legs = 5, leg = 6, width = 2, yaw = 0 }) {
    const cells = new Set();
    let x = 0, z = 0;
    const pave = () => { for (let i = 0; i < width; i++) for (let j = 0; j < width; j++) cells.add(`${x + i},${z + j}`); };
    pave();
    for (let i = 0; i < legs; i++) for (let step = 0; step < leg; step++) {
        if (i % 2 === 0) z++;
        else x++;
        pave();
    }
    const all = [...cells].map(cell => cell.split(',').map(Number));
    const blocks = ground(Math.max(...all.map(at => at[0])) + 3, Math.max(...all.map(at => at[1])) + 3);
    blocks.fill(0, FLOOR, 0, blocks.width - 1, FLOOR + SKY - 1, blocks.length - 1, FULL);
    for (const [cx, cz] of all) blocks.fill(cx + 1, FLOOR, cz + 1, cx + 1, FLOOR + SKY - 1, cz + 1, 0);
    return { blocks, start: { x: 1 + width / 2, z: 1.5, yaw }, goal: { x1: x + 1, x2: x + 1 + width, z1: z + 1, z2: z + 1 + width } };
}

/** Platforms with nothing between them. */
function gaps({ sizes = [2, 3, 2], run = 7, width = 3, yaw = 0 }) {
    const length = run + sizes.reduce((sum, size) => sum + size + run, 0) + 6;
    const blocks = ground(width + 2, length);
    for (const x of [0, width + 1]) blocks.fill(x, FLOOR - 1, 0, x, FLOOR - 1, length - 1, 0);
    let z = run;
    for (const size of sizes) {
        blocks.fill(0, FLOOR - 1, z, width + 1, FLOOR - 1, z + size - 1, 0);
        z += size + run;
    }
    return { blocks, start: { x: 1 + width / 2, z: 1.5, yaw }, goal: { x1: 1, x2: width + 1, z1: z - 1, z2: z + 1 } };
}

const KINDS = { corridor, open, zigzag, gaps };

export const COURSES = {
    // the five the learner practises on
    low: { kind: 'corridor', length: 40 },
    high: { kind: 'corridor', length: 40, ceiling: 3 },
    open: { kind: 'open', distance: 32, angle: 27 },
    zigzag: { kind: 'zigzag', legs: 5, leg: 6 },
    gaps: { kind: 'gaps', sizes: [2, 3, 2] },
    // more to practise on, for the rule only
    low_b: { kind: 'corridor', length: 25, width: 1 },
    high_b: { kind: 'corridor', length: 28, ceiling: 3, width: 2 },
    open_b: { kind: 'open', distance: 22, angle: -40 },
    zigzag_b: { kind: 'zigzag', legs: 4, leg: 8, width: 3 },
    gaps_b: { kind: 'gaps', sizes: [3, 2], run: 9, width: 2 },
};

/** Kept out of everything that learns or is tuned. Looked at once, at the end. */
export const HELD_OUT = {
    low_long: { kind: 'corridor', length: 70 },
    low_short: { kind: 'corridor', length: 15, width: 2 },
    low_narrow: { kind: 'corridor', length: 33, width: 1 },
    low_wide_askew: { kind: 'corridor', length: 48, width: 5, start_x: 0.1, yaw: 35 },
    high_long: { kind: 'corridor', length: 60, ceiling: 3 },
    high_askew: { kind: 'corridor', length: 35, ceiling: 3, width: 5, start_x: 0.9, yaw: -30 },
    open_wide: { kind: 'open', distance: 41, angle: 63 },
    open_left: { kind: 'open', distance: 27, angle: -17 },
    open_behind: { kind: 'open', distance: 30, angle: 128, yaw: 15 },
    zigzag_tight: { kind: 'zigzag', legs: 7, leg: 4 },
    zigzag_long: { kind: 'zigzag', legs: 4, leg: 11 },
    zigzag_wide: { kind: 'zigzag', legs: 6, leg: 7, width: 3 },
    gaps_far: { kind: 'gaps', sizes: [3, 3, 3], run: 8 },
    gaps_many: { kind: 'gaps', sizes: [1, 2, 3, 1, 2], run: 6 },
    gaps_narrow: { kind: 'gaps', sizes: [2, 2, 3], run: 10, width: 1 },
};

export function build(name) {
    const settings = COURSES[name] ?? HELD_OUT[name];
    return { name, kind: settings.kind, settings, ...KINDS[settings.kind](settings) };
}
