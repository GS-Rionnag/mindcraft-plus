// Whether it is worth thinking about digging at all. On most walks the way is open, or there is one close by, and then
// nothing more is worked out.

import { AROUND, Heap } from '../calm/ground_way.js';
import { isFirm } from './may_dig.js';

const AHEAD = 24; // blocks of the straight line to the goal
const EXTRA = 13; // blocks more than the straight way that nobody would dig to save
const DEEPEST = 3.05; // blocks down. From more than that the calm walk hands over, so it is no way
const UP = 1.05;

/** What is in the way on the straight line: null if it is open as far as it is known, else the known floors on the line from there on. */
function obstacle(way, from, goal) {
    const far = Math.hypot(goal.x - from.x, goal.z - from.z), begin = way.standsOn(from), to = far - (goal.radius ?? 0);
    if (!begin) return null;
    let { y } = begin, last = null, shut = false;
    const behind = [];
    for (let s = 0.4; s <= Math.min(to, AHEAD); s += 0.4) {
        const x = Math.floor(from.x + (goal.x - from.x) * s / far), z = Math.floor(from.z + (goal.z - from.z) * s / far), column = way._at(x, z);
        if (!column) break;
        if (column === last) continue;
        last = column;
        const floor = way._step(x, z, y, DEEPEST);
        if (!shut) {
            if (floor) ({ y } = floor);
            else if (column.unknown && !solidAt(way, x, y, z)) return null;
            else shut = true;
        }
        if (shut) behind.push(...column.floors);
    }
    return shut ? behind : null;
}

/** Whether a block that was seen is there at the height of the body. */
const solidAt = (way, x, y, z) => [0, 1].some(up => isFirm(way.blocks.stuffAt(x, Math.floor(y + 0.01) + up, z)));

/** Whether a known way leads past the obstacle, to any of the floors behind it, that is hardly longer than the straight one. */
function wayPast(way, from, behind) {
    const begin = way.standsOn(from), heap = new Heap(), known = new Map([[begin, 0]]), straight = (floor) => Math.hypot(floor.x - from.x, floor.z - from.z);
    const targets = new Set(behind), farthest = behind.reduce((a, b) => straight(b) > straight(a) ? b : a), most = straight(farthest) + EXTRA;
    heap.push(0, begin);
    while (heap.items.length) {
        const [gone, here] = heap.pop(), x = Math.floor(here.x), z = Math.floor(here.z);
        if (gone > known.get(here)) continue;
        if (targets.has(here) && gone <= straight(here) + EXTRA) return true;
        for (const [dx, dz, far] of AROUND) for (const floor of way._at(x + dx, z + dz)?.floors ?? []) {
            const up = floor.y - here.y, left = gone + far;
            if (up > UP || up < -DEEPEST || up > 0.6 && !here.room || left >= (known.get(floor) ?? Infinity) || left + Math.hypot(farthest.x - floor.x, farthest.z - floor.z) > most) continue;
            if (dx && dz && !(way._passes(x + dx, z, floor.y, here.y) && way._passes(x, z + dz, floor.y, here.y))) continue;
            known.set(floor, left);
            heap.push(left, floor);
        }
    }
    return false;
}

/** @param {WorksWay} way - with its columns up to date (plan or freshen)  @returns {boolean} whether to look for something to dig */
export function gateOpen(way, from, goal) {
    const behind = obstacle(way, from, goal);
    return behind !== null && !(behind.length && wayPast(way, from, behind));
}
