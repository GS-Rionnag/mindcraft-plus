// Finds how to take the corners of a low tunnel, for CORNER in src/body/skills/tunnel.js, and says how it does in corners it
// was not trained on. A search over a few numbers: random ones, the best kept, and closer round them the next time.
//
// node tests/unit/train_corners.js [rounds] [threads]        0 rounds: only the comparison

import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { CORNER } from '../../src/body/skills/tunnel.js';
import { APART, TRAIN, corner } from './helpers/corners.js';
import { chance } from './helpers/tunnel.js';

const RANGES = { tap: [-0.3, 4], turn: [-0.4, 3], side: [-0.6, 3], side_until: [0, 100], resume: [5, 80], prepare: [0, 6], wide: [0, 1] };
const NAMES = Object.keys(RANGES);
const TRIES = 40, KEEP = 10;

const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
const mean = (list) => list.reduce((sum, n) => sum + n, 0) / list.length;

function helpers(count) {
    const idle = [], waiting = [];
    const pump = () => {
        while (idle.length && waiting.length) {
            const worker = idle.pop(), { job, resolve, reject } = waiting.shift();
            worker.once('message', result => {
                idle.push(worker);
                if (result.error) reject(new Error(result.error));
                else resolve(result);
                pump();
            });
            worker.postMessage(job);
        }
    };
    const workers = Array.from({ length: count }, () => new Worker(fileURLToPath(import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: 200 } }));
    idle.push(...workers);
    return {
        run: (job) => new Promise((resolve, reject) => {
            waiting.push({ job, resolve, reject });
            pump();
        }),
        end: () => Promise.all(workers.map(worker => worker.terminate())),
    };
}

async function main(rounds = 20, threads = 12) {
    const pool = helpers(threads);
    const play = (courses, settings, seeds, mode) => Promise.all(courses.flatMap(course => seeds.map(seed => pool.run({ course, settings, seed, mode }))));
    const random = chance(4242);
    const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
    let best = NAMES.map(name => CORNER[name]);
    let spread = NAMES.map(name => (RANGES[name][1] - RANGES[name][0]) / 3);
    const named = (list) => Object.fromEntries(NAMES.map((name, i) => [name, Math.round(list[i] * 100) / 100]));
    for (let round = 1; round <= rounds; round++) {
        // other starts and other luck each time, or it learns those by heart
        const seeds = [round * 2, round * 2 + 1];
        const tries = [best, ...Array.from({ length: TRIES - 1 }, () => best.map((value, i) => Math.min(Math.max(value + normal() * spread[i], RANGES[NAMES[i]][0]), RANGES[NAMES[i]][1])))];
        const scored = await Promise.all(tries.map(async list => ({ list, score: mean((await play(TRAIN, named(list), seeds)).map(run => run.score)) })));
        scored.sort((a, b) => a.score - b.score);
        const kept = scored.slice(0, KEEP).map(({ list }) => list);
        best = NAMES.map((_, i) => mean(kept.map(list => list[i])));
        spread = NAMES.map((name, i) => Math.max(Math.sqrt(mean(kept.map(list => (list[i] - best[i]) ** 2))), (RANGES[name][1] - RANGES[name][0]) * 0.02));
        console.log(`round ${round}: ${scored[0].score.toFixed(1)} the best, ${scored.at(-1).score.toFixed(1)} the worst. ${JSON.stringify(named(best))}`);
    }
    const seeds = Array.from({ length: 8 }, (_, i) => 1001 + i);
    const ways = { 'trick off': [null, 'off'], 'steered as without a trick': [null, 'on'], 'the numbers in tunnel.js': [CORNER, 'on'], ...rounds && { 'the numbers found now': [named(best), 'on'] } };
    for (const [where, courses] of [['trained on', TRAIN], ['kept apart', APART]]) {
        console.log(`\n${where}: ${courses.length} tunnels, ${seeds.length} runs each`);
        for (const [what, [settings, mode]] of Object.entries(ways)) {
            const runs = await play(courses, settings, seeds, mode);
            const good = runs.filter(run => run.arrived);
            console.log(`  ${what.padEnd(28)} ${(mean(good.map(run => run.ticks)) / 20).toFixed(2)} s, longest pause between taps ${middle(good.map(run => run.longest))} ticks, sprint lost ${mean(good.map(run => run.bumps)).toFixed(2)} times, ` +
                `view turned back ${mean(good.map(run => run.back)).toFixed(1)} degrees, highest ${Math.max(...good.map(run => run.high)).toFixed(2)}, arrived ${good.length}/${runs.length}`);
        }
    }
    console.log(`\n${Math.round(process.memoryUsage().rss / 1048576)} MB of memory at the end`);
    await pool.end();
}

if (isMainThread) main(...process.argv.slice(2).map(Number)).catch(error => { console.error(error); process.exitCode = 1; });
else {
    // the time a plan may take is no part of this. Not with node:test's mock: it keeps every call, 23 GB of them in a training
    performance.now = () => 0;
    parentPort.on('message', ({ course, settings, seed, mode }) => {
        corner(course, settings, seed, mode).then(result => parentPort.postMessage(result), error => parentPort.postMessage({ error: error.stack }));
    });
}
