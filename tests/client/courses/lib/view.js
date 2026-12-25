// How steadily the view is held on the way. The owner (2026-12-25): people pick a direction, hold W and leave the mouse alone until that
// way no longer works. A view that goes ten degrees to the left and ten to the right again looks like a bot, and so does one that rests
// on the ground: people look at where they are going, a few degrees below the horizon.

import { ACTING, BREAK } from './motion.js';
import { TICK_S } from './ticks.js';

const STANDING = 0.02; // blocks in a tick
const MOVES = 0.5; // degrees in a tick, 10 a second: what was used to find that people's view turns in 47% of their walking time (37 to 55)
const STILL = 0.1; // degrees in a tick, up to which the view is held
const PAUSE = 2; // still ticks that do not end a turn
const LEAST = 1; // degrees of a turn. Less is a hand that shakes: see jitter in motion.js
const SECOND = 20; // ticks
const SMALL = 15; // degrees
const LOW = 20; // degrees below the horizon
const SHORT = 5; // blocks, below which nothing can be said for 100 of them

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const tenth = (value) => Math.round(value * 10) / 10;

/** Every turn to the left or the right: {from, to, by}, by in degrees with its sign. */
export function turnsOf(ticks) {
    const found = [];
    let turn = null;
    for (let i = 1; i < ticks.length; i++) {
        const by = ticks[i].flags & BREAK ? 0 : wrap(ticks[i].yaw - ticks[i - 1].yaw);
        if (ticks[i].flags & BREAK || turn && i - turn.to > PAUSE + 1) turn = null;
        if (Math.abs(by) <= STILL) continue;
        if (turn && by * turn.by > 0) {
            turn.by += by;
            turn.to = i;
        } else found.push(turn = { from: i, to: i, by });
    }
    return found.filter(({ by }) => Math.abs(by) >= LEAST);
}

/**
 * @returns {{turns, taken_back, taken_back_small, view_moves, view_still, still_share, looks_down, looks_low} | null} the first three for 100 blocks: turns, those that were at
 *   least half taken back within a second with nothing done there, and those of them under 15 degrees. view_moves is the part
 *   of the walking time in which the view turns, view_still the longest time in seconds that it was held while walking, and still_share
 *   that as a part of the walking time. looks_down is the middle value of the degrees below the horizon while walking with nothing done, less than 0
 *   for above it, and looks_low the part of that time in which it is more than 20. Null for a run with hardly any way.
 */
export function steadiness(ticks) {
    const walks = ticks.map((tick, i) => i > 0 && !(tick.flags & BREAK) && Math.hypot(tick.at[0] - ticks[i - 1].at[0], tick.at[2] - ticks[i - 1].at[2]) > STANDING);
    const pitches = [];
    let [blocks, walking, moving, still, longest] = [0, 0, 0, 0, 0];
    for (let i = 1; i < ticks.length; i++) {
        if (!walks[i]) {
            still = 0;
            continue;
        }
        const by = Math.abs(wrap(ticks[i].yaw - ticks[i - 1].yaw));
        const both = Math.hypot(by, ticks[i].pitch - ticks[i - 1].pitch);
        blocks += Math.hypot(ticks[i].at[0] - ticks[i - 1].at[0], ticks[i].at[2] - ticks[i - 1].at[2]);
        walking++;
        if (!(ticks[i].flags & ACTING)) pitches.push(ticks[i].pitch);
        if (both > MOVES) moving++;
        still = both <= STILL ? still + 1 : 0;
        longest = Math.max(longest, still);
    }
    if (blocks < SHORT) return null;
    pitches.sort((a, b) => a - b);
    const turns = turnsOf(ticks);
    const back = [];
    for (let k = 1; k < turns.length; k++) {
        const [a, b] = [turns[k - 1], turns[k]];
        if (a.by * b.by > 0 || b.from - a.to > SECOND || Math.abs(b.by) < Math.abs(a.by) / 2) continue;
        if (ticks.slice(a.from, b.to + 1).some(({ flags }) => flags & (ACTING | BREAK))) continue;
        back.push(Math.min(Math.abs(a.by), Math.abs(b.by)));
    }
    const for100 = (count) => tenth(100 * count / blocks);
    return { turns: for100(turns.length), taken_back: for100(back.length), taken_back_small: for100(back.filter(size => size < SMALL).length),
        view_moves: Math.round(100 * moving / walking) / 100, view_still: Math.round(longest * TICK_S * 100) / 100, still_share: Math.round(100 * longest / walking) / 100,
        // it may have dug or fought all the way
        ...pitches.length ? { looks_down: tenth(pitches[Math.floor(pitches.length / 2)]), looks_low: Math.round(100 * pitches.filter(pitch => pitch > LOW).length / pitches.length) / 100 } : {} };
}
