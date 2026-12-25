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
import { AIR, KEYS, NOT_FOR_FEET, UNKNOWN } from './physics.js';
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
    slips: 6, // times it tries a plan before it keeps it with hands that slip, if it has such hands
    slips_near_holes: 24, // and one that comes near a hole. With 6 a plan that falls once in ten times looked safe in half of the checks
    tries_near_holes: 120, // plans it tries then, since each takes longer
    work: 900, // times at most that it plays a plan through in a tick, slips and all, so that no tick takes much longer than others
    pace: 0.3, // blocks a tick it reckons with for the way that is left after the plan
};
const HURT = 40, FALL = 200;
const NO_JUMP = 127 & ~KEYS.jump;
const ALL = Object.values(KEYS);

const STEP = LIMITS.degrees_per_step;
const REACH = 9, WIDE = 2 * REACH + 1; // blocks around the body in which it looks for holes
const DEEP = 3; // blocks down with nothing to stand on make a hole

export class Planner {
    constructor(course, way, { seed = 1, allowed = 127, settings = PLAN, delay = LIMITS.reaction_ticks, limits = LIMITS, view = LIMITS, later = 0, unsteady = null, mouse = null } = {}) {
        Object.assign(this, { course, way, settings, delay, later, unsteady, mouse });
        this.chance = random(seed);
        this.table = settings.table ?? (settings.judge ? readJudge() : null);
        this.bits = ALL.filter(bit => bit & allowed);
        this.fingers = new Fingers(limits);
        this.wrist = new Wrist(course.start.yaw, view);
        this.known = newPlayer(course); // as it was when it was last seen, which is `delay` ticks ago
        this.now = newPlayer(course); // as it must be by now
        this.trial = newPlayer(course);
        this.seen = [];
        this.did = []; // what the hands were told in each tick, keys and mouse steps, and what the fingers did
        this.holes = new Uint8Array(WIDE * WIDE); // the columns around that are holes, or next to one
        const blank = () => ({ keys: new Uint8Array(settings.ahead), yaw: new Float32Array(settings.ahead).fill(course.start.yaw) });
        this.group = Array.from({ length: settings.keeps }, () => { let plan = blank(); for (let i = 0; i < 6; i++) plan = this._change(plan); return plan; });
        this.out = { keys: 0, mouse: 0 };
        this.last = null; // the plan it goes by
    }

    /** @param {{x: number, y: number, z: number, yaw: number}} state - as it is after tick t - 1. Used only after the delay */
    act(t, state) {
        this._sense(t, state);
        this.begun = t;
        const best = this.next = this.waits ? { keys: [0], yaw: [this.wrist.yaw] } : this._choose();
        return this._do(best);
    }

    /** For a tick that is over already: it did what the plan from before says. */
    skip(t, state) {
        this._sense(t, state);
        return this._do(this.next);
    }

    /** What the hands will do in the next ticks if it does not think again. Nothing changes by asking. */
    ahead(count) {
        const { next, later } = this, fingers = this.fingers.copy(), wrist = Object.assign(Object.create(Wrist.prototype), this.wrist);
        const unsteady = this.unsteady?.twin(), mouse = this.mouse?.twin();
        return Array.from({ length: count }, (_, i) => {
            const steps = wrist.tick(next.yaw[Math.min(i, next.yaw.length - 1)]), keys = fingers.tick(next.keys[Math.min(i, next.keys.length - 1)]);
            return { keys: unsteady ? unsteady.tick(keys) : keys, mouse: mouse ? mouse.tick(steps) : steps };
        });
    }

    /** Works out where it must be by now, from what it saw some ticks ago and what it told its hands since. */
    _sense(t, { x, y, z, yaw }) {
        const { known, now, seen, did, group, wrist, mouse } = this;
        seen.push({ x, y, z, yaw });
        const last = t - this.delay; // the newest it can know about
        if (last > 0) {
            const at = seen[last];
            known.tick(did[last - 1].really, at.yaw - known.yaw);
            // it went otherwise than reckoned
            if (Math.abs(at.x - known.x) + Math.abs(at.y - known.y) + Math.abs(at.z - known.z) > 0.01) this._correct(at, seen[last - 1]);
        }
        Object.assign(now, known);
        for (let i = Math.max(0, last); i < t; i++) now.tick(did[i - this.later]?.keys ?? 0, (did[mouse ? i - 1 : i]?.mouse ?? 0) * STEP);
        if (!mouse) return;
        // the view is not quite where the hand was told to bring it. The plans go on from where it is: whether that is
        // worth another movement is for the score to say
        const off = now.yaw + (did[t - 1]?.mouse ?? 0) * STEP - wrist.yaw;
        if (Math.abs(off) < 0.001) return;
        wrist.yaw += off;
        for (const plan of group) for (let i = 0; i < plan.yaw.length; i++) plan.yaw[i] += off;
        if (this.next && !group.includes(this.next)) this.next.yaw = this.next.yaw.map(way => way + off);
    }

    _do(best) {
        const { out, group } = this, steps = this.wrist.tick(best.yaw[0]);
        this.told = this.fingers.tick(best.keys[0]);
        out.mouse = this.mouse ? this.mouse.tick(steps) : steps;
        out.keys = this.unsteady ? this.unsteady.tick(this.told) : this.told;
        // it feels what its fingers really did, but as late as everything else
        this.did.push({ keys: this.told, really: out.keys, mouse: steps });
        for (const plan of group) {
            // the end of a plan stays as it was for one more tick
            plan.keys.copyWithin(0, 1);
            plan.yaw.copyWithin(0, 1);
        }
        return out;
    }

    /** Marks the columns around the body where one falls, and those next to them. */
    _findHoles() {
        const { holes, now, course: { blocks } } = this;
        if (now.on_ground || this.level === undefined) this.level = now.y;
        const feet = Math.floor(this.level + 0.5), low_x = Math.floor(now.x) - REACH, low_z = Math.floor(now.z) - REACH;
        this.corner = [low_x, low_z];
        this.any_hole = false;
        holes.fill(0);
        for (let i = 0; i < WIDE; i++) for (let j = 0; j < WIDE; j++) {
            let y = feet, kind;
            while ((kind = blocks.get(low_x + i, y, low_z + j)) === AIR && y > feet - DEEP - 1) y--;
            // nothing is known of it, or there is ground
            if (kind !== AIR && kind !== NOT_FOR_FEET && !(kind === UNKNOWN && y < feet - 1)) continue;
            this.any_hole = true;
            for (let a = Math.max(0, i - 1); a <= Math.min(WIDE - 1, i + 1); a++) for (let b = Math.max(0, j - 1); b <= Math.min(WIDE - 1, j + 1); b++) holes[a * WIDE + b] = 1;
        }
    }

    _nearHole(x, z) {
        const i = Math.floor(x) - this.corner[0], j = Math.floor(z) - this.corner[1];
        return i >= 0 && j >= 0 && i < WIDE && j < WIDE && this.holes[i * WIDE + j] === 1;
    }

    /** Tries changes to its plans. @returns the plan to go by */
    _choose() {
        const { settings, group, chance } = this;
        this.luck = Math.floor(chance() * 1e9);
        this.least = Infinity;
        this.work = 0;
        this.risky = false;
        this.order = Array.from({ length: Math.max(settings.slips, settings.slips_near_holes) }, (_, i) => i);
        this._findHoles();
        for (const plan of group) plan.score = this._rate(plan, Infinity);
        for (let i = group.length; i < (this.risky ? settings.tries_near_holes : settings.tries) && this.work < settings.work && !(this.until && performance.now() > this.until); i++) {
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

    /** Ticks to the goal if it did this. With hands that slip, a plan that needs every key on time is no good plan. */
    _rate(plan, limit) {
        const { settings, order } = this;
        this.close = false;
        this.work++;
        const steady = this._try(plan);
        this.least = Math.min(this.least, steady);
        if (!this.unsteady || !settings.slips || steady > limit) return steady;
        const slips = this.close ? settings.slips_near_holes : settings.slips;
        if (limit === Infinity && plan === (this.next ?? plan)) this.risky = this.close;
        let sum = 0;
        for (let i = 0; i < slips; i++) {
            const luck = order[i], one = this._try(plan, luck); // the same luck for all plans, or the luckiest wins
            sum += one;
            this.work++;
            // the luck that made this one fall is likely to do so to the next, so that comes first from now on
            if (one > steady + 40 && i) order.splice(0, 0, order.splice(i, 1)[0]);
            // even if all the others go as well as anything did in this tick, it will not be kept
            const at_best = sum + (slips - 1 - i) * Math.max(0, this.least - 3);
            if (at_best > limit * slips) return at_best / slips;
        }
        return sum / slips;
    }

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
