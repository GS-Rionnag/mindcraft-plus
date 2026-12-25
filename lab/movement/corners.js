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
import { judged, readJudge } from './judge.js';
import { KEYS } from './physics.js';
import { arrival, newPlayer, play } from './play.js';
import { Fingers, Wrist } from './tape.js';
import { RESULTS } from './train.js';
import { Way } from './way.js';

export const PLAN = {
    ahead: 22, // ticks it plans
    tries: 300, // plans it tries in a tick
    keeps: 8, // plans it keeps from tick to tick
    judge: true, // ends of plans by what the learner found out (judge.js), and not by the way that is left alone
    widest: 90, // degrees it may turn the view by in one change
    slips: 6, // times it tries a plan before it keeps it with fingers that slip, if it has such fingers
    pace: 0.3, // blocks a tick it reckons with for the way that is left after the plan
};
const HURT = 40, FALL = 200;
const NO_JUMP = 127 & ~KEYS.jump;
const ALL = Object.values(KEYS);

const told = new Uint8Array(200);

export class Planner {
    constructor(course, way, { seed = 1, allowed = 127, settings = PLAN, delay = LIMITS.reaction_ticks, limits = LIMITS, view = LIMITS, later = 0, unsteady = null } = {}) {
        Object.assign(this, { course, way, settings, delay, later, unsteady });
        this.chance = random(seed);
        this.table = settings.table ?? (settings.judge ? readJudge() : null);
        this.bits = ALL.filter(bit => bit & allowed);
        this.fingers = new Fingers(limits);
        this.wrist = new Wrist(course.start.yaw, view);
        this.known = newPlayer(course); // as it was when it was last seen, which is `delay` ticks ago
        this.now = newPlayer(course); // as it must be by now
        this.trial = newPlayer(course);
        this.seen = [];
        this.did = []; // what the hands did in each tick: the keys and where the view was then
        const blank = () => ({ keys: new Uint8Array(settings.ahead), yaw: new Float32Array(settings.ahead).fill(course.start.yaw) });
        this.group = Array.from({ length: settings.keeps }, () => { let plan = blank(); for (let i = 0; i < 6; i++) plan = this._change(plan); return plan; });
        this.out = { keys: 0, mouse: 0 };
        this.last = null; // the plan it goes by
    }

    /** @param {{x: number, y: number, z: number, yaw: number}} state - as it is after tick t - 1. Used only after the delay */
    act(t, { x, y, z, yaw }) {
        const { known, now, seen, did, group } = this;
        seen.push({ x, y, z, yaw });
        const last = t - this.delay; // the newest it can know about
        if (last > 0) {
            const at = seen[last];
            known.tick(did[last - 1].really, at.yaw - known.yaw);
            // it went otherwise than reckoned
            if (Math.abs(at.x - known.x) + Math.abs(at.y - known.y) + Math.abs(at.z - known.z) > 0.01) this._correct(at, seen[last - 1]);
        }
        Object.assign(now, known);
        for (let i = Math.max(0, last); i < t; i++) now.tick(did[i - this.later]?.keys ?? 0, did[i].yaw - now.yaw);

        const best = this.waits ? { keys: [0], yaw: [this.wrist.yaw] } : this._choose();
        this.out.mouse = this.wrist.tick(best.yaw[0]);
        this.out.keys = this.fingers.tick(best.keys[0]);
        this.told = this.out.keys;
        if (this.unsteady) this.out.keys = this.unsteady.tick(this.told);
        // it feels what its fingers really did, but as late as everything else
        did.push({ keys: this.told, really: this.out.keys, yaw: this.wrist.yaw });
        for (const plan of group) {
            // the end of a plan stays as it was for one more tick
            plan.keys.copyWithin(0, 1);
            plan.yaw.copyWithin(0, 1);
        }
        return this.out;
    }

    /** Tries changes to its plans. @returns the plan to go by */
    _choose() {
        const { settings, group, chance } = this;
        if (settings.keep) this.luck = Math.floor(chance() * 1e9);
        for (const plan of group) plan.score = this._rate(plan, Infinity);
        for (let i = group.length; i < settings.tries; i++) {
            const [a, b] = [group[Math.floor(chance() * group.length)], group[Math.floor(chance() * group.length)]];
            const plan = this._change(a.score < b.score ? a : b);
            let worst = 0;
            for (let j = 1; j < group.length; j++) if (group[j].score > group[worst].score) worst = j;
            plan.score = this._rate(plan, group[worst].score);
            if (plan.score <= group[worst].score) group[worst] = plan;
        }
        let best = group.reduce((a, b) => b.score < a.score ? b : a);
        // another plan that is as good is no reason to turn round: the hands went to and fro between the two
        if (this.last && best.score > this.last.score - (settings.keep ?? 0)) best = this.last;
        this.last = settings.keep ? best : null;
        if (this.last && !group.includes(best)) group[group.reduce((worst, plan, i) => plan.score > group[worst].score ? i : worst, 0)] = best;
        return best;
    }

    _correct(at) {
        [this.known.x, this.known.y, this.known.z] = [at.x, at.y, at.z];
    }

    /** Ticks to the goal if it did this. With fingers that slip, a plan that needs every key on time is no good plan. */
    _rate(plan, limit) {
        const { slips } = this.settings, steady = this._try(plan);
        if (!this.unsteady || !slips || steady > limit) return steady;
        let sum = 0;
        // none of these is less than nothing, so once it is over the limit it stays over
        for (let i = 0; i < slips && sum <= limit * slips; i++) sum += this._try(plan, this.unsteady.copy(this.settings.keep ? random(this.luck + i) : this.chance)); // the same luck for all plans, or the luckiest wins
        return sum / slips;
    }

    /** The same for one try, with steady fingers or with these. */
    _try(plan, unsteady = null) {
        const { trial, way, course: { goal }, settings } = this;
        Object.assign(trial, this.now);
        const { did, later } = this, n = did.length;
        const fingers = this.fingers.copy(), wrist = Object.assign(Object.create(Wrist.prototype), this.wrist), hurt = trial.damage;
        for (let t = 0; t < settings.ahead; t++) {
            const { x, z } = trial;
            const turn = wrist.tick(plan.yaw[t]) * LIMITS.degrees_per_step;
            const keys = fingers.tick(plan.keys[t]);
            if (later) told[t] = keys;
            trial.tick(unsteady ? unsteady.tick(keys) : t < later ? did[n + t - later]?.keys ?? 0 : later ? told[t - later] : keys, turn);
            const part = arrival(goal, x, z, trial);
            if (part >= 0 && trial.y > 3.99) return t + part + HURT * (trial.damage - hurt);
            if (trial.y < 3) return FALL + settings.ahead - t + way.left(trial) / settings.pace;
        }
        return settings.ahead + (this.table ? judged(this.table, way, trial, settings.pace) : way.left(trial) / settings.pace) + HURT * (trial.damage - hurt);
    }

    /** The same changes as in learn.js. */
    _change(plan) {
        const { chance, bits } = this, { ahead } = this.settings;
        const keys = plan.keys.slice(), yaw = plan.yaw.slice();
        if (this.along !== undefined && chance() < this.settings.along) {
            // looks along the way and walks there. From the way backwards that takes three changes at once, none of use alone
            const from = Math.floor(chance() * chance() * ahead), off = (chance() - 0.5) * (chance() - 0.5) * 160;
            for (let t = from; t < ahead; t++) [keys[t], yaw[t]] = [keys[t] & ~(KEYS.back | KEYS.left | KEYS.right) | KEYS.forward, this.along + off];
            return { keys, yaw };
        }
        const piece = (longest) => Math.max(1, Math.round(Math.exp(chance() * Math.log(longest))));
        for (let i = 0, times = 1 + Math.floor(chance() * 3); i < times; i++) {
            const from = Math.floor(chance() * ahead), what = chance();
            if (this.settings.quiet && chance() < this.settings.quiet) {
                // hands that go on as they are. Changes only ever add something, and a view that rests was never tried
                const to = chance() < 0.5 ? ahead : Math.min(ahead, from + 1 + piece(ahead));
                if (what < 0.4) keys.fill(keys[from], from, to);
                else yaw.fill(what < 0.7 ? yaw[from] : yaw[to - 1], from, to);
            } else if (what < 0.55) {
                const bit = bits[Math.floor(chance() * bits.length)], down = chance() < 0.5;
                for (let t = from, to = Math.min(ahead, from + piece(ahead)); t < to; t++) keys[t] = down ? keys[t] | bit : keys[t] & ~bit;
            } else if (what < 0.8) {
                const to = chance() < 0.5 ? ahead : Math.min(ahead, from + piece(ahead));
                const by = (chance() < 0.5 ? -1 : 1) * 0.15 * Math.exp(chance() * Math.log(this.settings.widest / 0.15));
                for (let t = from; t < to; t++) yaw[t] += by;
            } else {
                const by = piece(20), [to, start] = what < 0.9 ? [from + by, from] : [from, from + by];
                keys.copyWithin(to, start);
                yaw.copyWithin(to, start);
            }
        }
        return { keys, yaw };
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
