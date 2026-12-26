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

/**
 * A path between walls with corners at uneven distances, some of them twice the same way.
 * @param {Array<[string, number]>} legs - where each goes, as seen from above (S, E or W), and how many blocks
 */
function bends({ legs = [['S', 6], ['E', 5]], width = 2, yaw = 0 }) {
    const cells = [];
    let x = 0, z = 0;
    const pave = () => { for (let i = 0; i < width; i++) for (let j = 0; j < width; j++) cells.push([x + i, z + j]); };
    pave();
    for (const [way, length] of legs) for (let step = 0; step < length; step++) {
        if (way === 'S') z++;
        else x += way === 'E' ? 1 : -1;
        pave();
    }
    const left = 1 - Math.min(...cells.map(at => at[0]));
    const blocks = ground(Math.max(...cells.map(at => at[0])) + left + 2, Math.max(...cells.map(at => at[1])) + 3);
    blocks.fill(0, FLOOR, 0, blocks.width - 1, FLOOR + SKY - 1, blocks.length - 1, FULL);
    for (const [cx, cz] of cells) blocks.fill(cx + left, FLOOR, cz + 1, cx + left, FLOOR + SKY - 1, cz + 1, 0);
    return { blocks, start: { x: left + width / 2, z: 1.5, yaw }, goal: { x1: x + left, x2: x + left + width, z1: z + 1, z2: z + 1 + width } };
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

const KINDS = { corridor, open, zigzag, bends, gaps };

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

const path = (text) => text.split(' ').map(leg => [leg[0], Number(leg.slice(1))]);

/** For the rule for corners (corners.js), which has more of them to practise on. */
export const CORNERS = {
    zigzag: COURSES.zigzag,
    zigzag_b: COURSES.zigzag_b,
    bends_a: { kind: 'bends', legs: path('S7 E4 S9 W6 S5') },
    bends_b: { kind: 'bends', legs: path('S5 W9 S4 W5 S8'), width: 3 },
    bends_c: { kind: 'bends', legs: path('S10 E12 S7') },
    bends_d: { kind: 'bends', legs: path('S4 E5 S6 E10 S5 W7'), width: 2 },
    bends_e: { kind: 'bends', legs: path('S12 W5 S5 E8 S6'), width: 3 },
    bends_f: { kind: 'bends', legs: path('S6 E7 S4 W10 S9'), width: 2 },
};

/** Kept out of learning too. The three zigzags were looked at once before, for the first rule; the bends never. */
export const CORNERS_HELD_OUT = {
    zigzag_tight: HELD_OUT.zigzag_tight,
    zigzag_long: HELD_OUT.zigzag_long,
    zigzag_wide: HELD_OUT.zigzag_wide,
    bends_1: { kind: 'bends', legs: path('S8 W5 S6 E9 S4') },
    bends_2: { kind: 'bends', legs: path('S5 E6 S11 E4 S5 W8'), width: 3 },
    bends_3: { kind: 'bends', legs: path('S14 E9 S5 E6 S10') },
    bends_4: { kind: 'bends', legs: path('S4 W4 S5 W12 S4 E5'), width: 2 },
    bends_5: { kind: 'bends', legs: path('S9 E15 S8 W4 S7'), width: 3 },
};

/** For what came after the corners: goals that are not in front, and gaps with fingers that slip. To practise on. */
export const TURNED = {
    behind_a: { kind: 'open', distance: 24, angle: 150 },
    behind_b: { kind: 'open', distance: 18, angle: -105 },
    behind_c: { kind: 'bends', legs: path('S8 E6 S7'), width: 3, yaw: 165 },
    gaps: COURSES.gaps,
    gaps_b: COURSES.gaps_b,
};

/** Kept out of learning. */
export const TURNED_HELD_OUT = {
    open_behind: HELD_OUT.open_behind, // was looked at before: this is where it walked backwards
    behind_1: { kind: 'open', distance: 26, angle: -170 },
    behind_2: { kind: 'open', distance: 14, angle: 115 },
    behind_3: { kind: 'bends', legs: path('S6 W7 S9'), width: 3, yaw: -150 },
    behind_4: { kind: 'corridor', length: 22, ceiling: 3, width: 3, yaw: 180 },
    gaps_1: { kind: 'gaps', sizes: [2, 3, 3], run: 6, width: 2 },
    gaps_2: { kind: 'gaps', sizes: [3, 2, 2, 3], run: 8, width: 3 },
};
/** Corridors to learn the rhythm in for ceilings the first rule had never met, and to try it: 4 and 5 high, and one between. */
export const CEILINGS = { high_4: { kind: 'corridor', ceiling: 4 }, high_5: { kind: 'corridor', ceiling: 5 } };
export const CEILINGS_HELD_OUT = { high_4_long: { kind: 'corridor', ceiling: 4, length: 60, width: 2 }, high_5_askew: { kind: 'corridor', ceiling: 5, length: 35, width: 5, start_x: 0.8, yaw: -25 }, high_6: { kind: 'corridor', ceiling: 6, length: 45 } };
/** Gaps only, for how often a plan is tried with slips near a hole (gaps.js). To practise on, and kept apart. */
export const GAPS = { gaps: COURSES.gaps, gaps_b: COURSES.gaps_b, gaps_c: { kind: 'gaps', sizes: [3, 1, 3], run: 5, width: 2 }, gaps_d: { kind: 'gaps', sizes: [2, 2, 2, 2], run: 4, width: 3 } };
export const GAPS_HELD_OUT = {
    gaps_3: { kind: 'gaps', sizes: [3, 3, 2], run: 7, width: 2 },
    gaps_4: { kind: 'gaps', sizes: [1, 3, 2, 3], run: 5, width: 3 },
    gaps_5: { kind: 'gaps', sizes: [2, 3, 3, 2], run: 9, width: 1 },
    gaps_6: { kind: 'gaps', sizes: [3, 2, 3], run: 6, width: 3, yaw: 25 },
    gaps_7: { kind: 'gaps', sizes: [2, 1, 2, 1, 3], run: 4, width: 2 },
    gaps_8: { kind: 'gaps', sizes: [3, 3, 3, 3], run: 11, width: 3 },
};
const JUDGE = { judge: { kind: 'open', distance: 14, angle: 0 } };

export function build(name) {
    const settings = { ...JUDGE, ...GAPS, ...GAPS_HELD_OUT, ...CEILINGS, ...CEILINGS_HELD_OUT, ...TURNED, ...TURNED_HELD_OUT, ...CORNERS, ...CORNERS_HELD_OUT, ...COURSES, ...HELD_OUT }[name];
    const { start, ...course } = KINDS[settings.kind](settings);
    return { name, kind: settings.kind, settings, ...course, start: { y: FLOOR, ...start } };
}
