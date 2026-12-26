import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// What the hands and eyes can do is said in human_limits.json and nowhere else. The owner tunes it while the bot runs.

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../human_limits.json');

// the least and the most each can be
const LIMITS = {
    run_view_up: [-10, 10],
    run_view_down: [5, 35],
    run_view_slope: [5, 35],
    run_view_slope_blocks: [0, 100],
    run_view_glimpse_ms: [0, 10000],
};

/** @returns {{person: Object}} Throws with what is wrong with the file. */
export function readLimits(file = process.env.MINDCRAFT_LIMITS || FILE) {
    const sets = JSON.parse(readFileSync(file, 'utf8'));
    for (const name of ['person']) {
        const set = sets[name];
        if (!set) throw new Error(`there is no "${name}" in it`);
        for (const key of Object.keys(set)) if (!Object.hasOwn(LIMITS, key)) throw new Error(`"${name}" has "${key}", which means nothing`);
        for (const [key, [least, most]] of Object.entries(LIMITS)) {
            if (typeof set[key] !== 'number' || !(set[key] >= least && set[key] <= most)) throw new Error(`"${key}" of "${name}" has to be a number from ${least} to ${most}`);
        }
    }
    return { person: sets.person };
}

let good = null;

/** The numbers of the person as they are now. The owner changes them while the bot plays, and a slip in the file must not stop it. */
export function person() {
    try {
        good = readLimits().person;
    } catch (error) {
        if (!good) throw new Error(`human_limits.json cannot be used: ${error.message}`, { cause: error });
        console.error(`human_limits.json cannot be used, so the numbers before still hold: ${error.message}`);
    }
    return good;
}
