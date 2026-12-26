// Runs the learner many times over and keeps what it found.
//
// node lab/movement/train.js [set ...]     sets: free plain advice slow_fingers ceilings corners. All of them if none is named
//
// Uses 6 threads at most, at low priority. Results: results/movement-lab/<set>.json

import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { build } from './courses.js';
import { learn, tapeLength } from './learn.js';
import { LIMITS } from './limits.js';
import { KEYS } from './physics.js';
import { Way } from './way.js';

const THREADS = 6;
const PRACTICE = ['low', 'high', 'open', 'zigzag', 'gaps'];
const NO_JUMP = 127 & ~KEYS.jump;
export const RESULTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../results/movement-lab');

const seeds = (count) => Array.from({ length: count }, (_, i) => i + 1);

const SETS = {
    // no help: every course, nothing known
    free: PRACTICE.flatMap(course => seeds(6).map(seed => ({ course, seed, tries: 200000 }))),
    // the fair thing to compare with: the same learner and as many tries, but it may not jump
    plain: ['low', 'high', 'open', 'zigzag'].flatMap(course => seeds(3).map(seed => ({ course, seed, tries: 200000, allowed: NO_JUMP }))),
    // told in one line: "In a low tunnel, sprint and tap jump again and again." How fast to tap is not in it, so it begins
    // with an easy three taps a second
    advice: seeds(20).flatMap(seed => [false, true].map(told => ({ course: 'low', seed: 100 + seed, tries: 40000, told }))),
    // fingers that manage 5 presses a second and not 7
    slow_fingers: seeds(6).map(seed => ({ course: 'low', seed, tries: 200000, limits: { ...LIMITS, max_presses_per_second: 5 } })),
    // ceilings the first rule had never met, to read the rhythm from
    ceilings: ['high_4', 'high_5'].flatMap(course => seeds(6).map(seed => ({ course, seed, tries: 100000 }))),
    // how much there is to win at corners: the same learner with four times as many tries, with and without jumping
    corners: ['zigzag', 'zigzag_b'].flatMap(course => [127, NO_JUMP].flatMap(allowed => seeds(3).map(seed => ({ course, seed: 200 + seed, tries: 800000, allowed })))),
};

function hint(course) {
    const length = tapeLength(new Way(course), course);
    const keys = new Uint8Array(length).fill(KEYS.forward | KEYS.sprint);
    for (let t = 0; t < length; t++) if (t % 7 < 3) keys[t] |= KEYS.jump;
    return { keys, yaw: new Float32Array(length).fill(course.start.yaw) };
}

function run(job) {
    const course = build(job.course);
    const { best, first, curve } = learn(course, { ...job, advice: job.told ? hint(course) : null });
    const show = ({ tape, result }) => {
        const length = Math.min(tape.keys.length, Math.ceil(result.ticks) + 1);
        return { ...result, keys: [...tape.keys.subarray(0, length)], mouse: [...tape.mouse.subarray(0, length)] };
    };
    return { ...job, best: show(best), first: show(first), curve };
}

/** Does jobs on several threads, in order of the list. */
function spread(jobs) {
    const results = [];
    let next = 0;
    return Promise.all(Array.from({ length: Math.min(THREADS, jobs.length) }, () => new Promise((resolve, reject) => {
        const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { train: true } });
        let mine;
        const more = () => {
            if (next >= jobs.length) {
                resolve(worker.terminate());
                return;
            }
            mine = next++;
            worker.postMessage(jobs[mine]);
        };
        worker.on('message', result => {
            results[mine] = result;
            more();
        });
        worker.on('error', reject);
        more();
    }))).then(() => results);
}

async function main() {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
    mkdirSync(RESULTS, { recursive: true });
    const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SETS);
    for (const name of names) {
        const began = Date.now();
        const results = await spread(SETS[name]);
        writeFileSync(path.join(RESULTS, `${name}.json`), JSON.stringify(results));
        console.log(`\n${name}, ${Math.round((Date.now() - began) / 1000)} s. Seconds to the goal in the simulator, one number a seed:`);
        for (const key of new Set(results.map(r => r.course + (r.told ? ' told' : r.allowed === NO_JUMP ? ' plain' : '')))) {
            const list = results.filter(r => r.course + (r.told ? ' told' : r.allowed === NO_JUMP ? ' plain' : '') === key).map(r => r.best);
            console.log(`  ${key.padEnd(12)} ${list.map(b => b.arrived ? (b.ticks / 20).toFixed(2) : 'FAILED').join(' ')}`);
        }
    }
}

if (isMainThread) {
    if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exitCode = 1; });
} else if (workerData?.train) {
    parentPort.on('message', job => parentPort.postMessage(run(job)));
}
