// What the test client writes down of a run, a tick after the other: see DevDriver.java, op motion.

export const KEYS = ['W', 'S', 'A', 'D', 'jump', 'sneak', 'sprint', 'attack', 'use'];
export const KEY = Object.fromEntries(KEYS.map((name, i) => [name, 1 << i]));
export const TICK_S = 0.05;
const BODY = 10; // numbers for a tick

/**
 * @param {{samples: number[], body: number[]}} recorded - what the op gave.
 * @param {number[]} origin - of the course in the world. The ticks are in the course's coordinates. tick is the world's, the one clock
 *   for all that is written down of a run.
 */
export function readTicks({ samples, body }, origin = [0, 0, 0]) {
    return Array.from({ length: Math.min(Math.floor(samples.length / 3), Math.floor((body?.length ?? 0) / BODY)) }, (_, i) => {
        const [yaw, pitch, flags] = samples.slice(3 * i, 3 * i + 3);
        const [ms, x, y, z, keys, health, drop, ground, items, tick] = body.slice(BODY * i, BODY * (i + 1));
        const at = [x, y, z].map((value, axis) => Math.round((value - origin[axis]) * 1000) / 1000);
        return { tick, ms: ms - body[0], at, yaw, pitch, flags, keys, health, drop, ground: !!ground, items };
    });
}

/** The tick in which the goal of a course was reached, or -1. Null for a goal the ticks say nothing of. */
export function arrivedAt(ticks, { goal, kit = [] }) {
    if (goal.reach) {
        const [x, y, z] = goal.reach;
        return ticks.findIndex(({ at }) => Math.hypot(at[0] - x - 0.5, at[1] - y, at[2] - z - 0.5) <= (goal.radius ?? 2));
    }
    if (goal.item && !kit.some(([item]) => item === goal.item)) return ticks.findIndex(({ items }) => items >= goal.count);
    return null;
}

/** How many ticks a second the client did. Below 20 the run had less of the game in it than the clock says. */
export function tickRate(ticks) {
    const seconds = ticks.length > 1 ? (ticks.at(-1).ms - ticks[0].ms) / 1000 : 0;
    return seconds > 1 ? (ticks.length - 1) / seconds : null;
}

export const keysText = (keys) => KEYS.filter((_, i) => keys & 1 << i).join('+') || 'no key';
