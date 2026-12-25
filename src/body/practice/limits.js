import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// What the hands can do is said in human_limits.json and nowhere else. The owner tunes it while the bot runs.

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../human_limits.json');

// the least and the most each can be
const LIMITS = {
    presses_per_second: [0.1, 20], // the game sees no more than one press in two ticks anyway
    shortest_press_ms: [0, 2000],
    shortest_pause_ms: [0, 2000],
    unevenness_ms: [0, 500], // standard deviation around the moment meant
    late_keys_percent: [0, 100], // how many presses and releases come a whole tick later still
};

/** @returns {{person: Object, race: Object}} Throws with what is wrong with the file. */
export function readLimits(file = process.env.MINDCRAFT_LIMITS || FILE) {
    const sets = JSON.parse(readFileSync(file, 'utf8'));
    for (const name of ['person', 'race']) {
        const set = sets[name];
        if (!set) throw new Error(`there is no "${name}" in it`);
        for (const key of Object.keys(set)) if (!Object.hasOwn(LIMITS, key)) throw new Error(`"${name}" has "${key}", which means nothing`);
        for (const [key, [least, most]] of Object.entries(LIMITS)) {
            if (typeof set[key] !== 'number' || !(set[key] >= least && set[key] <= most)) throw new Error(`"${key}" of "${name}" has to be a number from ${least} to ${most}`);
        }
    }
    return { person: sets.person, race: sets.race };
}

/** The limits in words. Times are compared only when these are the same. */
export function describe(limits) {
    return `${limits.presses_per_second} presses a second, press ${limits.shortest_press_ms} ms, pause ${limits.shortest_pause_ms} ms, ${limits.unevenness_ms} ms uneven, ${limits.late_keys_percent}% late`;
}
