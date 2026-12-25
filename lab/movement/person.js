// What is left of the gain when the keys are pressed as a person presses them: a little early or late each time, and with
// a slower limit for tapping. Nothing is tuned here.
//
// node lab/movement/person.js      writes results/movement-lab/person.json

import { writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { CEILINGS_HELD_OUT, CORNERS_HELD_OUT, HELD_OUT, TURNED_HELD_OUT, build } from './courses.js';
import { tryPlanner } from './corners.js';
import { readRule, shifted, tryRule } from './distil.js';
import { random } from './learn.js';
import { PERSON, TAPPING } from './limits.js';
import { readSprinter, trySprinter } from './sprinter.js';
import { Unsteady, UnsteadyMouse } from './tape.js';
import { RESULTS } from './train.js';
import { Way } from './way.js';

const COURSES = ['low', ...Object.keys(HELD_OUT), ...Object.keys(CORNERS_HELD_OUT).filter(name => !HELD_OUT[name]), ...Object.keys(TURNED_HELD_OUT).filter(name => !HELD_OUT[name]), ...Object.keys(CEILINGS_HELD_OUT)];
const STYLES = ['plain', 'held', 'sprinter', 'learned', 'plans'], RUNS = 20;

/** The rhythm for these hands, and how long it holds the key: what mend.js found, or for exact hands what the tapes showed. */
export function rhythmFor(hands, tapping) {
    const { beats, person } = readRule();
    return hands === 'exact' ? { beats } : person[tapping];
}

/** What a rule or the plans need to know of the hands. */
export function handsOf(hands, tapping, seed, person = PERSON) {
    const limits = TAPPING[tapping];
    return hands === 'exact' ? { limits } : { limits, later: person.later, unsteady: new Unsteady(random(9000 + seed), person), mouse: person.mouse_noise ? new UnsteadyMouse(random(19000 + seed), person) : null };
}

function runs({ name, style, hands, tapping }) {
    const { beats, press } = rhythmFor(hands, tapping);
    const course = build(name), way = new Way(course), chance = random(4242), { settings } = readRule(), list = [];
    for (let i = 0; i < RUNS; i++) {
        const at = shifted(course, chance), how = handsOf(hands, tapping, i);
        if (style === 'sprinter') {
            list.push(trySprinter(at, way, readSprinter(), null, how));
            continue;
        }
        list.push(style === 'plans' ? tryPlanner(at, way, { seed: 1 + i % 5, ...how }) : tryRule(at, way, settings[style], beats, style, null, { ...how, press }));
    }
    return { course: name, style, hands, tapping, runs: list };
}

/** Does jobs on six threads, or as many as LAB_THREADS says (tests/remote), in the order of the list. `file` answers each message [i, job] with [i, result]. */
export function spread(jobs, file, name) {
    const results = [], todo = jobs.map((_, i) => i);
    return Promise.all(Array.from({ length: Math.min(Number(process.env.LAB_THREADS ?? 6), jobs.length) }, () => new Promise((resolve, reject) => {
        const worker = new Worker(file, { workerData: { [name]: true } });
        const more = () => { const i = todo.shift(); return i === undefined ? resolve(worker.terminate()) : worker.postMessage([i, jobs[i]]); };
        worker.on('message', ([i, result]) => {
            results[i] = result;
            more();
        });
        worker.on('error', reject);
        more();
    }))).then(() => results);
}

async function main() {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
    const ways = ['exact', 'person'].flatMap(hands => ['fast', 'slow'].map(tapping => ({ hands, tapping })));
    const jobs = COURSES.flatMap(name => STYLES.flatMap(style => ways.map(way => ({ name, style, ...way }))));
    const rows = await spread(jobs, fileURLToPath(import.meta.url), 'person');
    writeFileSync(path.join(RESULTS, 'person.json'), JSON.stringify(rows));
    console.log(' '.repeat(16) + STYLES.flatMap(style => ways.map(({ hands, tapping }) => `${style} ${hands} ${tapping === 'fast' ? 7 : 5}`.padStart(18))).join(''));
    for (const name of COURSES) console.log(name.padEnd(16) + rows.filter(row => row.course === name).map(({ runs: list }) => {
        const times = list.filter(run => run.arrived).map(run => run.ticks / 20).sort((a, b) => a - b);
        return `${times[times.length >> 1]?.toFixed(2)}${times.length < RUNS ? ` (${times.length})` : ''}`.padStart(18);
    }).join(''));
}

if (!isMainThread && workerData?.person) parentPort.on('message', ([i, job]) => parentPort.postMessage([i, runs(job)]));
else if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exitCode = 1; });
