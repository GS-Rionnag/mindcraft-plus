import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// What the hands and eyes can do is said in human_limits.json and nowhere else. The owner tunes it while the bot runs.

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../human_limits.json');

// the least and the most each can be
const LIMITS = {
    look_reaction_ms: [0, 2000],
    look_reaction_varies_ms: [0, 1000],
    look_speed: [30, 1000],
    look_again_speed: [30, 1000],
    look_speed_varies_percent: [0, 50],
    look_speed_up_ms: [50, 2000],
    look_slow_down_ms: [100, 2000],
    look_height_drift: [0, 20],
    look_off_middle_percent: [0, 80],
    look_off_middle_varies_percent: [0, 20],
    eyes_ahead_percent: [0, 80],
    eyes_start_ms: [0, 1000],
    eyes_know_ms: [0, 1000],
    eyes_know_varies_ms: [0, 500],
    eyes_screen_degrees: [20, 90],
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
