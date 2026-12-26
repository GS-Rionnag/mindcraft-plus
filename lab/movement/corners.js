// The learner at work while it runs. For ways with many corners a rule made from tapes won nothing, so here the player
// keeps learning on the way: in every tick it changes its plan for the next second at random some hundreds of times,
// tries each change in the simulator, and keeps what brings it nearer to the goal. It does not know the course, only what is
// in front of it, and it is told no more than the learner in learn.js.
//
// node lab/movement/corners.js                 the practice courses
// node lab/movement/corners.js --held-out      the courses kept apart. Not to be looked at while anything is still changed
// node lab/movement/corners.js --others        the held-out courses of the first rule

import { writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { CORNERS, CORNERS_HELD_OUT, HELD_OUT, build } from './courses.js';
import { readRule, shifted, tryRule } from './distil.js';
import { random } from './learn.js';
import { LIMITS } from './limits.js';
import { judged } from '../../src/body/calm/judge.js';
import { PLAN, Planner as OnTheWay } from '../../src/body/calm/planner.js';
import { KEYS } from './physics.js';
import { arrival, play } from './play.js';
import { Wrist } from './tape.js';
import { RESULTS } from './train.js';
import { Way } from './way.js';

export { PLAN };

const HURT = 40, FALL = 200;
const NO_JUMP = 127 & ~KEYS.jump;
const STEP = LIMITS.degrees_per_step;

/** The planner on the flat courses, which it is told. */
export class Planner extends OnTheWay {
    /** The same for one try, with steady hands, or with the slips that this luck brings. */
    _try(plan, luck = -1) {
        const { trial, way, course: { goal }, settings } = this;
        Object.assign(trial, this.now);
        const { did, later } = this, n = did.length, unsteady = luck < 0 ? null : this.unsteady.copy(random(this.luck + luck)), mouse = luck < 0 || !this.mouse ? null : this.mouse.copy(random(this.luck + luck + 5000));
        const fingers = (this.other_fingers ??= this.fingers.copy()).become(this.fingers), wrist = Object.assign(this.other_wrist ??= new Wrist(0), this.wrist), hurt = trial.damage, told = this.told_keys ??= [];
        let before = did[n - 1]?.mouse ?? 0;
        for (let t = 0; t < settings.ahead; t++) {
            const { x, z } = trial;
            const steps = wrist.tick(plan.yaw[t]), keys = told[t] = fingers.tick(plan.keys[t]);
            const turn = (mouse ? mouse.tick(steps) : this.mouse ? before : steps) * STEP;
            before = steps;
            trial.tick(unsteady ? unsteady.tick(keys) : t < later ? did[n + t - later]?.keys ?? 0 : told[t - later], turn);
            if (!this.close && this.any_hole) this.close = this._nearHole(trial.x, trial.z);
            const part = arrival(goal, x, z, trial);
            if (part >= 0 && trial.y > 3.99) return t + part + HURT * (trial.damage - hurt);
            if (trial.y < 3) return FALL + settings.ahead - t + way.left(trial) / settings.pace;
        }
        return settings.ahead + (this.table ? judged(this.table, way, trial, settings.pace) : way.left(trial) / settings.pace) + HURT * (trial.damage - hurt);
    }
}

export function tryPlanner(course, way, options, each) {
    const planner = new Planner(course, way, options);
    return play(course, way, Math.ceil(way.left(course.start) / 0.14) + 40, (t, player) => planner.act(t, player), each);
}

const SEEDS = 5, STARTS = 4;
const STYLES = ['plain sprint', 'first rule', 'plans, no jumps', 'plans'];

function runs({ name, style }) {
    const course = build(name), way = new Way(course), chance = random(4242), { beats, settings } = readRule(), list = [];
    for (let i = 0; i < SEEDS * STARTS; i++) {
        const at = shifted(course, chance);
        let jumps = 0;
        const each = (player) => { jumps += player.jumped; };
        const rule = style === 'plain sprint' ? 'plain' : 'learned';
        const result = style.startsWith('plans') ? tryPlanner(at, way, { seed: 1 + i % SEEDS, allowed: style === 'plans' ? 127 : NO_JUMP }, each) : tryRule(at, way, settings[rule], beats, rule, each);
        list.push({ ...result, jumps, seed: 1 + i % SEEDS });
    }
    return { course: name, style, runs: list };
}

async function main() {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
    const [set, courses] = process.argv.includes('--held-out') ? ['held_out', CORNERS_HELD_OUT] : process.argv.includes('--others') ? ['others', HELD_OUT] : ['practice', CORNERS];
    const jobs = Object.keys(courses).flatMap(name => STYLES.map(style => ({ name, style }))), rows = [];
    const todo = jobs.map((job, i) => i).sort((a, b) => jobs[b].style.startsWith('plans') - jobs[a].style.startsWith('plans'));
    await Promise.all(Array.from({ length: 6 }, () => new Promise((resolve, reject) => {
        const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { corners: true } });
        const more = () => todo.length ? worker.postMessage([todo[0], jobs[todo.shift()]]) : resolve(worker.terminate());
        worker.on('message', ([i, row]) => {
            rows[i] = row;
            more();
        });
        worker.on('error', reject);
        more();
    })));
    console.log(`${set}: seconds to the goal, middle of ${SEEDS * STARTS} runs (slowest), and how many arrived\n${' '.repeat(14)}${STYLES.map(name => name.padStart(22)).join('')}`);
    const sums = {};
    for (const name of Object.keys(courses)) console.log(name.padEnd(14) + rows.filter(row => row.course === name).map(({ style, runs: list }) => {
        const times = list.filter(run => run.arrived).map(run => run.ticks / 20).sort((a, b) => a - b), middle = times[Math.floor(times.length / 2)];
        sums[style] = (sums[style] ?? 0) + middle;
        return `${times.length ? `${middle.toFixed(2)} (${times.at(-1).toFixed(2)})` : '-'} ${times.length}/${list.length}`.padStart(22);
    }).join(''));
    console.log('together'.padEnd(14) + STYLES.map(style => sums[style].toFixed(2).padStart(22)).join(''));
    writeFileSync(path.join(RESULTS, `corners_${set}.json`), JSON.stringify(rows));
}

if (!isMainThread && workerData?.corners) parentPort.on('message', ([i, job]) => parentPort.postMessage([i, runs(job)]));
else if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exitCode = 1; });
