// Where the calm planner leaves the way to the walker of travel.js, which knows how to do it: it stood at edges for seconds,
// takes a door for a wall and stairs for full blocks, each of which needs a jump.

import { kindOf } from './kinds.js';
import { AIR } from './physics.js';

const AHEAD = 3.6; // blocks ahead in which it looks for them
const DEEP = 4; // blocks of nothing under the feet from which on a fall hurts
const DOOR = 2.6;
const HIGH = 5, STEEP = 0.4; // blocks that the goal is above it, and for each block to the side
const QUIET = 12, QUIET_EDGE = 30; // states without any, after which the calm planner goes on. From an edge later, or it is back at the next one
const BEGUN = 0.08, SLOW = 0.05, HALTS = 2, ABOUT_TO = 5; // blocks a state from which on it has set off, and below which it hardly moves, and for how many states
const SETTLES = 5; // states in which what it does is not yet from what it sees
export const HALTED = 'it came to a halt', SETS_OFF = 'it sets off'; // two more reasons to leave it to the walker
const SLIDES = 2.5, HURTS = 3; // states of its speed that it goes on when it lets go of the keys, and blocks that it may fall
export const LETS_GO = 100; // states that it has to get to where it can stop. After 20 it let go in the state in which it slid over a rim, and fell 21 blocks
const PAST_HALT = 2.5, BRIEF = 40; // blocks from where it came to a halt to where it may go on. Twice as many each time it had gone on for no more states than these
export const UNDER_WAY = 0.6; // and from where it set off

/**
 * States without a reason to leave it to the walker after which the calm planner goes on. Among cliffs twice as many each time: the two
 * handed the body to and fro until the time was up.
 * @param {number} edges - how often it was left at an edge on this walk, this time too
 */
export const quietFor = (why, edges, quiet_edge = QUIET_EDGE) => why === SETS_OFF ? 2 : why === 'at an edge' ? quiet_edge * 2 ** (edges - 1) : QUIET;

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

/**
 * Whether it can let go of the keys here without a fall that hurts. The walker begins by letting go: given the body in the middle of a
 * jump, or at a sprint a step before a rim, it went over.
 */
export function canStop(memory, { x, y, z, on_ground }, before = { x, z }) {
    if (!on_ground) return false;
    const [sx, sz] = [x + (x - before.x) * SLIDES, z + (z - before.z) * SLIDES], feet = Math.floor(y + 0.01);
    return [-0.2, 0.2].some(dx => [-0.2, 0.2].some(dz => {
        for (let down = 0; down <= HURTS; down++) {
            const block = memory.get(Math.floor(sx + dx), feet - down, Math.floor(sz + dz));
            if (!block) return false;
            if (kindOf(block) !== AIR) return true;
        }
        return false;
    }));
}

/** How far the walker brings it after one halt and the next. In a cave they came every few steps, and the body went from one to the other. */
export class Halts {
    constructor() {
        this.far = PAST_HALT;
    }

    /** @param {number} states - for which the calm planner had it. @returns {number} blocks */
    after(states) {
        return this.far = states > BRIEF ? PAST_HALT : Math.min(this.far * 2, PAST_HALT * 4);
    }
}

/** Whether the calm planner came to a halt on the way. People do not stop, and from there the walker nearly always knows how to go on. */
export class Halt {
    /** @param {boolean} going - whether it was on its way already */
    constructor(going) {
        this.begun = going;
        this.states = this.still = 0;
    }

    /**
     * @param {boolean} walks - whether it is about to go on, as when it turned back at a wall. Then it gets a little longer
     * @returns {boolean} whether it stands now, a state after the other from the first step on
     */
    after(state, before, walks = false) {
        const moved = before ? Math.hypot(state.x - before.x, state.z - before.z) : 0;
        this.begun ||= moved > BEGUN;
        this.still = this.begun && ++this.states > SETTLES && moved < SLOW ? this.still + 1 : 0; // also in the air: it hopped on the spot at a rim
        return this.still >= (walks ? ABOUT_TO : HALTS) && state.on_ground;
    }
}
