// How often a plan near a hole has to be tried with hands that slip. With 6 tries a plan that falls once in ten times looks
// safe in half of the checks. Keys and view are uneven, as a person's.
//
// node lab/movement/gaps.js                 the gaps to practise on
// node lab/movement/gaps.js --held-out      those kept apart. Not to be looked at while anything is still changed

import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { Planner } from './corners.js';
import { GAPS, GAPS_HELD_OUT, build } from './courses.js';
import { readRule, shifted, tryRule } from './distil.js';
import { random } from './learn.js';
import { PLAN } from '../../src/body/calm/planner.js';
import { handsOf, rhythmFor, spread } from './person.js';
import { play } from './play.js';
import { RESULTS } from './train.js';
import { Way } from './way.js';

const RUNS = 40;
const STYLES = {
    'plain sprint': null,
    '6 slips': { ...PLAN, slips_near_holes: 6, tries_near_holes: PLAN.tries, work: Infinity },
    '24, no cap': { ...PLAN, work: Infinity },
    '24 slips': PLAN,
};

function runs({ name, style }) {
    const course = build(name), way = new Way(course), chance = random(777), { settings } = readRule(), list = [], { beats, press } = rhythmFor('person', 'fast');
    for (let i = 0; i < RUNS; i++) {
        const at = shifted(course, chance), how = handsOf('person', 'fast', i);
        if (!STYLES[style]) {
            list.push(tryRule(at, way, settings.plain, beats, 'plain', null, { ...how, press }));
            continue;
        }
        const planner = new Planner(at, way, { seed: 1 + i, settings: STYLES[style], ...how }), ms = [];
        const result = play(at, way, Math.ceil(way.left(at.start) / 0.14) + 40, (t, player) => {
            const began = performance.now(), out = planner.act(t, player);
            ms.push(performance.now() - began);
            return out;
        });
        ms.sort((a, b) => a - b);
        list.push({ ...result, ms: ms[ms.length >> 1], worst_ms: ms.at(-1) });
    }
    return { course: name, style, runs: list };
}

async function main() {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
    const [set, courses] = process.argv.includes('--held-out') ? ['held_out', GAPS_HELD_OUT] : ['practice', GAPS], styles = Object.keys(STYLES);
    const rows = await spread(Object.keys(courses).flatMap(name => styles.map(style => ({ name, style }))), fileURLToPath(import.meta.url), 'gaps');
    console.log(`${set}: falls of ${RUNS}, others that did not arrive, and the middle time of those that did\n${' '.repeat(12)}${styles.map(style => style.padStart(18)).join('')}`);
    for (const name of Object.keys(courses)) console.log(name.padEnd(12) + rows.filter(row => row.course === name).map(({ runs: list }) => {
        const times = list.filter(run => run.arrived).map(run => run.ticks / 20).sort((a, b) => a - b), falls = list.filter(run => run.fell).length;
        return `${falls}  ${RUNS - falls - times.length}  ${times[times.length >> 1]?.toFixed(2) ?? '-'}`.padStart(18);
    }).join(''));
    const all = (style) => rows.filter(row => row.style === style).flatMap(row => row.runs);
    console.log('falls'.padEnd(12) + styles.map(style => `${all(style).filter(run => run.fell).length} of ${all(style).length}`.padStart(18)).join(''));
    console.log('worst ms'.padEnd(12) + styles.map(style => (STYLES[style] ? Math.max(...all(style).map(run => run.worst_ms)).toFixed(0) : '-').padStart(18)).join(''));
    mkdirSync(RESULTS, { recursive: true });
    writeFileSync(path.join(RESULTS, `gaps_${set}.json`), JSON.stringify(rows));
}

if (!isMainThread && workerData?.gaps) parentPort.on('message', ([i, job]) => parentPort.postMessage([i, runs(job)]));
else if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exitCode = 1; });
