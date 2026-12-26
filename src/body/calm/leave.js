// Where the calm planner leaves the way to the walker of travel.js, which knows how to do it: it stood at edges for seconds,
// takes a door for a wall and stairs for full blocks, each of which needs a jump.

import { kindOf } from './kinds.js';
import { AIR } from './physics.js';

const AHEAD = 3.6; // blocks ahead in which it looks for them
const DEEP = 4; // blocks of nothing under the feet from which on a fall hurts
const DOOR = 2.6;
const HIGH = 5, STEEP = 0.4; // blocks that the goal is above it, and for each block to the side
const QUIET = 12, QUIET_EDGE = 30; // states without any, after which the calm planner goes on. From an edge later, or it is back at the next one
const AT_REST = 0.02; // blocks a state

/**
 * States without a reason to leave it to the walker after which the calm planner goes on. Among cliffs twice as many each time: the two
 * handed the body to and fro until the time was up.
 * @param {number} edges - how often it was left at an edge on this walk, this time too
 */
export const quietFor = (why, edges) => why === 'at an edge' ? QUIET_EDGE * 2 ** (edges - 1) : QUIET;

/**
 * @param {Object} memory - the body's memory of the world
 * @param {Object} state - the player's
 * @param {{x: number, z: number}} [before] - where it was a state ago. Standing, it counts what it looks at as ahead
 * @param {{x: number, y: number, z: number}} [goal]
 * @param {boolean} [edges] - whether an edge is a reason
 * @returns {string | null} what is ahead
 */
export function forTheWalker(memory, { x, y, z, yaw, on_ground }, before = { x, z }, goal = null, edges = true) {
    // up a tower or a stair there is a way to find, and the calm planner went at it and round it
    if (goal && goal.y - y > HIGH && goal.y - y > STEEP * Math.hypot(goal.x - x, goal.z - z)) return 'far below the goal';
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
        if (edges && down > DEEP) return 'at an edge';
    }
    return null;
}

/** Lets go of the keys and waits until the body stands. Given the body at a run beside an edge, the walker went over it. */
export async function comeToRest(ctx) {
    await ctx.body.hold([]);
    let before = await ctx.nextState();
    for (let i = 0; i < 12; i++) {
        const state = await ctx.nextState();
        if (state.on_ground && Math.hypot(state.x - before.x, state.z - before.z) < AT_REST) return;
        before = state;
    }
}
