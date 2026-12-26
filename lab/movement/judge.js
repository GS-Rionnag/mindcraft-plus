// How good is it to be here, moving like this and looking there? The learner finds that out for itself: it is put on open
// ground with the view turned away from the goal by so much, and already moving so fast, and learns how soon it can arrive.
// The planner (corners.js) looks only a second ahead, and judges the end of a plan by this table.
//
// node lab/movement/judge.js       writes learned_judge.json

import { readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { build } from './courses.js';
import { PLAN, tryPlanner } from './corners.js';
import { learn } from './learn.js';
import { ANGLES, SPEEDS } from '../../src/body/calm/judge.js';
import { Way } from './way.js';

const FILE = fileURLToPath(new URL('../../src/body/calm/learned_judge.json', import.meta.url));
const FAR = 14, SEEDS = 8, TRIES = 20000, ROUNDS = 3;

function job({ state: [a, s, seed], table: so_far }) {
    const course = build('judge'), { start } = course;
    // the player keeps a speed without the drag of the tick it was made in
    course.start = { ...start, yaw: ANGLES[a], vz: SPEEDS[s] * 0.546, sprinting: ANGLES[a] === 0 && SPEEDS[s] > 0.25 };
    if (!so_far) return learn(course, { seed, tries: TRIES, widest: 180 }).best.result;
    return tryPlanner(course, new Way(course), { seed, settings: { ...PLAN, judge: false, table: so_far } });
}

/** Learns from every state on six threads, each with its seeds. @returns the ticks to the goal: [angle][speed][seed] */
async function round(table) {
    const found = ANGLES.map(() => SPEEDS.map(() => []));
    const todo = ANGLES.flatMap((_, a) => SPEEDS.flatMap((__, s) => Array.from({ length: SEEDS }, (___, i) => [a, s, i + 1])));
    await Promise.all(Array.from({ length: 6 }, () => new Promise((resolve, reject) => {
        const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { judge: true } });
        let now;
        const more = () => { now = todo.shift(); return now ? worker.postMessage({ state: now, table }) : resolve(worker.terminate()); };
        worker.on('message', result => {
            found[now[0]][now[1]].push(result.arrived ? result.ticks : 200);
            more();
        });
        worker.on('error', reject);
        more();
    })));
    ANGLES.forEach((angle, a) => console.log(String(angle).padStart(4), found[a].map(list => `${Math.min(...list).toFixed(1)} to ${Math.max(...list).toFixed(1)}`.padStart(18)).join('')));
    return found;
}

async function main() {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
    console.log(`ticks for ${FAR} blocks, by the angle of the view (down) and the speed along the way (across: ${SPEEDS.join(', ')})\nwhole tapes:`);
    let best = (await round(null)).map(row => row.map(list => Math.min(...list)));
    const least = () => Math.min(...best.flat());
    // turning right round takes several changes that are of no use alone. So it goes on from what it has: plans a second
    // ahead, judges their ends by the table so far, and what really came out faster goes into the table
    for (let i = 0; i < ROUNDS; i++) {
        console.log(`plans judged by the table, round ${i + 1}:`);
        const low = least(), found = await round(best.map(row => row.map(t => t - low)));
        best = best.map((row, a) => row.map((t, s) => Math.min(t, ...found[a][s])));
    }
    const low = least();
    writeFileSync(FILE, JSON.stringify({ angles: ANGLES, speeds: SPEEDS, ticks: best.map(row => row.map(t => Math.round((t - low) * 100) / 100)) }) + '\n');
    console.log(readFileSync(FILE, 'utf8'));
}

if (!isMainThread && workerData?.judge) parentPort.on('message', message => parentPort.postMessage(job(message)));
else if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exitCode = 1; });
