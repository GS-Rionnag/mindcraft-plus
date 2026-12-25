// Makes the rule from the learner's tapes, tunes it on the practice courses, and then tries it on the ones kept apart.
//
// node lab/movement/distil.js               reads results/movement-lab/free.json, writes learned_rule.json here
// node lab/movement/distil.js --as-it-is    plays the practice courses with the rule there is
// node lab/movement/distil.js --held-out    plays the ones kept apart with it. Not to be looked at while tuning

import { readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { COURSES, FLOOR, HELD_OUT, build } from './courses.js';
import { random } from './learn.js';
import { LIMITS } from './limits.js';
import { play, playTape } from './play.js';
import { Rule, SETTINGS, headroom, readBeats } from './rule.js';
import { RESULTS } from './train.js';
import { Way } from './way.js';

const RULE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'learned_rule.json');
const NAMES = Object.keys(SETTINGS);
// starts to try on each practice course. Whether a jump over a hole works hangs on a few hundredths of a block
const STARTS = { gaps: 24, zigzag: 8, corridor: 3, open: 3 };
const ROUNDS = 25, GROUP = 30;
const TUNERS = { plain: [1], held: [1, 2], learned: [1, 2, 3] }; // seeds, a thread each

/** The same course with the player a little elsewhere, so that a rule cannot count on one lucky start. */
export function shifted(course, chance) {
    const { start } = course;
    const at = { ...start, x: start.x + (chance() - 0.5) * 0.2, z: start.z + (chance() - 0.5) * 0.8 };
    // not into the wall behind: the game would push the player out of it, and the simulator would not
    const free = ({ x, z }) => course.blocks.free(x - 0.3, FLOOR + 0.01, z - 0.3, x + 0.3, FLOOR + 1.8, z + 0.3);
    if (!free(at)) at.z = 2 * start.z - at.z;
    if (!free(at)) throw new Error('The player would start in a wall.');
    return { ...course, start: at };
}

/** Puts a person's unsteady hands between a rule and the game, if there are any in `hands`. */
export function handed(act, { unsteady, mouse }, wrist = null) {
    if (!unsteady) return act;
    const off = [];
    let sum = 0, mended = 0;
    return (t, player) => {
        // it sees where its view really went, as late as everything else
        const seen = off[t - LIMITS.reaction_ticks] ?? 0;
        if (wrist) wrist.yaw += (seen - mended) * LIMITS.degrees_per_step;
        mended = seen;
        const now = act(t, player), steps = mouse ? mouse.tick(now.mouse) : now.mouse;
        sum += steps;
        off[t] = mouse ? sum - mouse.one : 0;
        return { keys: unsteady.tick(now.keys), mouse: steps };
    };
}

/** The three ways to play that are compared. Each gets settings of its own, tuned alike. */
export const STYLES = {
    plain: { hop: false }, // sprints, and jumps only over holes
    held: { hop: true, held: true }, // sprints with the jump key down, as anyone would
    learned: { hop: true }, // sprints and taps jump to the beat from the tapes
};

export function tryRule(course, way, settings, beats, style, each, hands = {}) {
    const { hop, held } = STYLES[style];
    const rule = new Rule(course, settings, hop ? beats : {}, { held, ...hands });
    return play(course, way, Math.ceil(way.left(course.start) / 0.14) + 40, handed((t, player) => rule.act(t, player), hands, rule.wrist), each);
}

function tune({ beats, style, seed }) {
    const chance = random(seed);
    const courses = Object.keys(COURSES).flatMap(name => {
        const course = build(name), way = new Way(course), fair = way.left(course.start) / 0.28;
        return Array.from({ length: STARTS[course.kind] }, () => ({ course: shifted(course, chance), way, fair, share: 1 / STARTS[course.kind] / Object.keys(COURSES).length }));
    });
    const rate = (settings) => courses.reduce((sum, { course, way, fair, share }) => {
        const { arrived, score } = tryRule(course, way, settings, beats, style);
        return sum + share * (score / fair + (arrived ? 0 : 12));
    }, 0);
    // cross-entropy: draw settings, keep the best quarter, draw closer to those
    let middle = NAMES.map(name => (SETTINGS[name][0] + SETTINGS[name][1]) / 2);
    let width = NAMES.map(name => (SETTINGS[name][1] - SETTINGS[name][0]) / 2);
    let best = null;
    const normal = () => Math.sqrt(-2 * Math.log(1 - chance())) * Math.cos(2 * Math.PI * chance());
    for (let round = 0; round < ROUNDS; round++) {
        const tried = Array.from({ length: GROUP }, () => {
            const values = NAMES.map((name, i) => Math.min(SETTINGS[name][1], Math.max(SETTINGS[name][0], middle[i] + width[i] * normal())));
            const settings = Object.fromEntries(NAMES.map((name, i) => [name, values[i]]));
            return { settings, values, rating: rate(settings) };
        }).sort((a, b) => a.rating - b.rating);
        if (!best || tried[0].rating < best.rating) best = tried[0];
        const good = tried.slice(0, GROUP / 4);
        const mean = NAMES.map((_, i) => good.reduce((sum, { values }) => sum + values[i], 0) / good.length);
        const spread = NAMES.map((_, i) => Math.sqrt(good.reduce((sum, { values }) => sum + (values[i] - mean[i]) ** 2, 0) / good.length));
        middle = middle.map((value, i) => 0.3 * value + 0.7 * mean[i]);
        width = width.map((value, i) => 0.3 * value + 0.7 * spread[i]);
    }
    return { style, seed, rating: best.rating, settings: best.settings };
}

function inThread(job) {
    return new Promise((resolve, reject) => {
        const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { distil: job } });
        worker.once('message', resolve);
        worker.once('error', reject);
    });
}

export function jumpsOf(runs) {
    const jumps = [];
    for (const run of runs) {
        const course = build(run.course);
        let last = null, grounded = 0;
        playTape(course, new Way(course), { keys: run.best.keys, mouse: run.best.mouse }, (player, t) => {
            if (player.jumped) {
                if (last !== null) jumps.push({ headroom: headroom(course.blocks, player.x, player.z), wait: t - last, grounded });
                last = t;
                grounded = 0;
            }
            if (player.on_ground) grounded++;
        });
    }
    return jumps;
}

async function makeRule() {
    const { beats, shown } = readBeats(jumpsOf(JSON.parse(readFileSync(path.join(RESULTS, 'free.json'), 'utf8'))));
    console.log('Ticks from jump to jump, by blocks between floor and ceiling (9: none):', beats, 'seen this often:', Object.fromEntries(Object.entries(shown).map(([k, v]) => [k, v.length])));
    const tuned = await Promise.all(Object.keys(STYLES).flatMap(style => TUNERS[style].map(seed => inThread({ beats, style, seed }))));
    const settings = {};
    for (const style of Object.keys(STYLES)) {
        const list = tuned.filter(result => result.style === style).sort((a, b) => a.rating - b.rating);
        settings[style] = Object.fromEntries(Object.entries(list[0].settings).map(([name, value]) => [name, Math.round(value * 1000) / 1000]));
        console.log(style.padEnd(8), 'rating on practice', list.map(result => result.rating.toFixed(3)).join(' '), JSON.stringify(settings[style]));
    }
    writeFileSync(RULE, JSON.stringify({ beats, settings }, null, 4) + '\n');
}

export const readRule = () => JSON.parse(readFileSync(RULE, 'utf8'));

function tryAll(set, courses) {
    const { beats, settings } = readRule(), rows = [];
    console.log(`\n${set}: seconds to the goal, middle of 20 starts (slowest), and how many arrived`);
    for (const name of Object.keys(courses)) {
        const course = build(name), way = new Way(course);
        const line = Object.keys(STYLES).map(style => {
            const chance = random(4242), runs = [];
            for (let i = 0; i < 20; i++) {
                let hits = 0, jumps = 0;
                const result = tryRule(shifted(course, chance), way, settings[style], beats, style, player => { hits += player.hit_ceiling; jumps += player.jumped; });
                runs.push({ ...result, hits, jumps });
            }
            const times = runs.filter(run => run.arrived).map(run => run.ticks / 20).sort((a, b) => a - b);
            rows.push({ set, course: name, style, runs });
            return `${style} ${times.length ? `${times[Math.floor(times.length / 2)].toFixed(2)} (${times.at(-1).toFixed(2)})` : '  -  '} ${times.length}/20`;
        });
        console.log(`  ${name.padEnd(15)} ${line.join('   ')}`);
    }
    return rows;
}

async function main() {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
    if (process.argv.includes('--held-out')) {
        writeFileSync(path.join(RESULTS, 'held_out.json'), JSON.stringify(tryAll('held out', HELD_OUT)));
        return;
    }
    if (!process.argv.includes('--as-it-is')) await makeRule();
    writeFileSync(path.join(RESULTS, 'practice.json'), JSON.stringify(tryAll('practice', COURSES)));
}

if (!isMainThread && workerData?.distil) parentPort.postMessage(tune(workerData.distil));
else if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exitCode = 1; });
