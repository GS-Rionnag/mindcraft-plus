// What a person's hands can do. A candidate that wins by doing more has not won.
//
// The numbers are the owner's, in human_limits.json, where the version of the code that is played has them. All candidates
// play with the file of the first, or one could win by changing it.

import { existsSync, readFileSync } from 'node:fs';
import { BREAK } from './motion.js';
import { KEY, TICK_S } from './ticks.js';

// for what the file does not say. The first is the lab's, a guess. The second is the most that the mod's own aiming does
const USUAL = { presses_per_second: 7, turn_speed: 400 };
const SLACK = { presses: 1, turning: 1.15 }; // a tick of the client is not always 50 ms long
const TURN_TICKS = 4; // the speed is that over so many
const SECOND = 20;

/** @param {string} [file] - a human_limits.json, which may be missing or say only some of it. */
export function readLimits(file) {
    const person = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).person ?? {} : {};
    return Object.fromEntries(Object.entries(USUAL).map(([key, usual]) => [key, typeof person[key] === 'number' ? person[key] : usual]));
}

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

/** How far the view turned from one tick to the next, in degrees on the screen. */
export const turnBetween = (a, b) => [wrap(b.yaw - a.yaw) * Math.cos((a.pitch + b.pitch) / 2 * Math.PI / 180), b.pitch - a.pitch];

/** @returns {{turn_speed, presses}} the most of each in the run: degrees a second, and presses of one key in a second. */
export function mostDone(ticks) {
    let turn_speed = 0;
    const turns = ticks.slice(1).map((tick, i) => tick.flags & BREAK ? 0 : Math.hypot(...turnBetween(ticks[i], tick)));
    for (let i = TURN_TICKS; i <= turns.length; i++) turn_speed = Math.max(turn_speed, turns.slice(i - TURN_TICKS, i).reduce((a, b) => a + b, 0) / (TURN_TICKS * TICK_S));
    let presses = 0;
    for (const bit of Object.values(KEY)) {
        const downs = ticks.flatMap(({ keys }, i) => i && keys & bit && !(ticks[i - 1].keys & bit) ? [i] : []);
        downs.forEach((at, i) => { presses = Math.max(presses, downs.slice(0, i + 1).filter(other => at - other < SECOND).length); });
    }
    return { turn_speed: Math.round(turn_speed), presses };
}

/** What in a run no person could have done, in words, or null. */
export function beyondHuman(row, limits) {
    if (row.turn_speed > limits.turn_speed * SLACK.turning) return `turned at ${row.turn_speed}° a second, where a person does ${limits.turn_speed}`;
    if (row.presses > limits.presses_per_second + SLACK.presses) return `pressed one key ${row.presses} times in a second, where a person does ${limits.presses_per_second}`;
    return null;
}
