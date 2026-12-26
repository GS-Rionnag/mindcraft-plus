// Whether it is worth thinking about digging at all. No digging can be quicker than running straight to the goal, so where the
// way on foot takes hardly longer than that, there is nothing to win. Nothing that pays is lost by this.

import { PRICES } from './prices.js';

const LITTLE = 20; // ticks over the straight line. Less than PRICES.habit, which a job has to win anyway

/** Ticks for running straight to the goal, with the steps up to its height. */
export const straightTicks = (from, goal) => Math.hypot(goal.x - from.x, goal.z - from.z) / PRICES.pace + PRICES.climb * Math.max(0, goal.y - from.y);

/**
 * @param {WorksWay} way
 * @param {number} [most] - floors to go over
 * @returns {{foot: ?{ticks, jobs, look}, open: boolean}} foot: the way without digging, or null if none is known or it goes straight there, open: whether to look for something to dig
 */
export function footFirst(way, from, goal, most) {
    way.freshen();
    const floor = way.standsOn(from);
    if (!floor || way.straight(from, floor) >= 0) return { foot: null, open: false };
    const foot = way.again(from, false, most) ? way.best(from) : null;
    return { foot, open: !foot || foot.ticks - straightTicks(from, goal) >= LITTLE };
}
