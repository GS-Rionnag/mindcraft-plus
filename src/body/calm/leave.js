// Where the calm planner leaves the way to the walker of travel.js, which knows how to do it: it stood at edges for seconds,
// takes a door for a wall and stairs for full blocks, each of which needs a jump.

import { kindOf } from './kinds.js';
import { AIR } from './physics.js';

const AHEAD = 3.6; // blocks ahead in which it looks for them
const DEEP = 4; // blocks of nothing under the feet from which on a fall hurts
const DOOR = 2.6;
export const QUIET = 12; // states without either, after which the calm planner goes on

/**
 * @param {Object} memory - the body's memory of the world
 * @param {Object} state - the player's
 * @param {{x: number, z: number}} [before] - where it was a state ago. Standing, it counts what it looks at as ahead
 * @returns {string | null} what is ahead
 */
export function forTheWalker(memory, { x, y, z, yaw, on_ground }, before = { x, z }) {
    if (!on_ground) return null; // what is under a jump says nothing about the ground it comes from
    const moved = Math.hypot(x - before.x, z - before.z), turn = yaw * Math.PI / 180;
    const [dx, dz] = moved > 0.05 ? [(x - before.x) / moved, (z - before.z) / moved] : [-Math.sin(turn), Math.cos(turn)], feet = Math.floor(y + 0.01), looked = new Set();
    for (let far = 0.4; far <= AHEAD; far += 0.4) for (const side of [-0.5, 0, 0.5]) {
        const cx = Math.floor(x + dx * far - dz * side), cz = Math.floor(z + dz * far + dx * side), key = `${cx} ${cz}`;
        if (looked.has(key)) continue;
        looked.add(key);
        if (far <= DOOR && [feet, feet + 1].some(at => /_(door|gate)$/.test(memory.get(cx, at, cz)?.name))) return 'at a door';
        if (far <= DOOR && [feet - 1, feet].some(at => /_stairs$/.test(memory.get(cx, at, cz)?.name))) return 'at stairs';
        let down = 0;
        // what nobody saw is no edge yet: the planner looks before it goes there
        for (let block; down < DEEP + 1 && (block = memory.get(cx, feet - down, cz)) && kindOf(block) === AIR;) down++;
        if (down > DEEP) return 'at an edge';
    }
    return null;
}
