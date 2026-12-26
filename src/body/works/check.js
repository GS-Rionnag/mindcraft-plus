// Plays a plan through on a copy of the world, block by block, before a hand is moved. It shares nothing with the search but
// the vetoes, so that a mistake there does not pass here.

import { STUFF, falls, isFirm, isFree, mayBreak, objection } from './may_dig.js';

const REACH = 4.2, EYE = 1.62;
const MOST = { open: 6, cut: 4 }; // blocks on the list
const text = ([x, y, z]) => `(${x}, ${y}, ${z})`;

/** What is wrong with one job, in words, or null. @param {Function} at - the world, changed by the jobs before */
function wrongWith(at, set, planned, { kind, stand, exit, cells }) {
    const way = [Math.sign(exit[0] - stand[0]), Math.sign(exit[2] - stand[2])], far = Math.abs(exit[0] - stand[0]) + Math.abs(exit[2] - stand[2]), up = exit[1] - stand[1];
    if (Math.abs(way[0]) + Math.abs(way[1]) !== 1 || !(kind === 'open' ? up === 0 && far <= 4 : kind === 'cut' && up >= 2 && up <= 4 && far === up)) return 'it is no job';
    if (!cells.length || cells.length > MOST[kind]) return 'too many blocks';
    const [sx, sy, sz] = stand, holds = (x, y, z) => isFirm(at(x, y, z)) && at(x, y, z) !== STUFF.WILD;
    if (!holds(sx, sy - 1, sz) && !(planned && at(sx, sy - 1, sz) === STUFF.UNSEEN)) return `nothing to stand on at ${text(stand)}`;
    for (let y = 0; y < (up ? 3 : 2); y++) if (!isFree(at(sx, sy + y, sz))) return `no room at ${text(stand)}`;
    const no = objection(at, { cells, stand, exit });
    if (no) return no;
    for (const [x, y, z] of cells) {
        const far_off = Math.hypot(...[sx + 0.5, sy + EYE, sz + 0.5].map((v, i) => v - Math.max([x, y, z][i], Math.min([x, y, z][i] + 1, v))));
        if (far_off > REACH) return `${text([x, y, z])} is out of reach`;
        if (at(x, y, z) === STUFF.UNSEEN ? kind !== 'open' : !mayBreak(at(x, y, z))) return `${text([x, y, z])} cannot be dug`;
    }
    // the upper ones first, so that nothing falls into what is open
    for (const [x, y, z] of cells.toSorted((a, b) => b[1] - a[1])) {
        set(x, y, z, STUFF.AIR);
        let over = y + 1;
        while (at(x, over, z) === STUFF.PLANT || falls(at(x, over, z))) set(x, over++, z, STUFF.AIR); // what fell is dug as well
    }
    for (let i = 1, feet = sy; i <= far; i++) {
        const [x, z] = [sx + way[0] * i, sz + way[1] * i], before = feet;
        feet = sy + (up ? i : 0);
        const unseen_top = i === far && up && at(x, feet - 1, z) === STUFF.UNSEEN;
        if (!unseen_top && at(x, feet - 1, z) !== STUFF.UNSEEN && !holds(x, feet - 1, z)) return `nothing to stand on at ${text([x, feet, z])}`;
        if (falls(at(x, feet - 1, z)) && [STUFF.AIR, STUFF.PLANT, STUFF.WATER, STUFF.LAVA].includes(at(x, feet - 2, z))) return `sand over a hole at ${text([x, feet, z])}`;
        for (const y of [feet, feet + 1]) if (!isFree(at(x, y, z))) return `${text([x, y, z])} is in the way`;
        // the head goes up over the place it jumps from
        if (feet > before) for (const y of [before + 1, before + 2]) if (!isFree(at(x - way[0], y, z - way[1]))) return `no room to jump at ${text([x - way[0], y, z - way[1]])}`;
    }
    return null;
}

/**
 * @param {function(number, number, number): number} world - what is at a place, as stuffOf says it
 * @param {Array<{kind, stand, exit, cells}>} jobs - in the order they are done
 * @param {boolean} [options.planned] - it is not there yet, so the ground it is to stand on may still be unseen
 * @returns {{job: number, why: string} | null} what is wrong with the first that cannot be done, or null
 */
export function check(world, jobs, { planned = false } = {}) {
    const changed = new Map(), at = (x, y, z) => changed.get(`${x},${y},${z}`) ?? world(x, y, z), set = (x, y, z, stuff) => changed.set(`${x},${y},${z}`, stuff);
    for (const [i, job] of jobs.entries()) {
        const why = wrongWith(at, set, planned, job);
        if (why) return { job: i, why };
    }
    return null;
}
