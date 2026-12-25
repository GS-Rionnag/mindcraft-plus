// Over natural ground with only what it has seen. Three go the same walks: the walker of the movement branch, the planner
// with the bot's memory (blocks seen are known, the rest is unknown), and the planner that is told every block.
// All three have the same body, which moves by the lab's simulator and sees as the mod lets the bot see.
//
// node lab/movement/natural.js                 practice: needs results/movement-lab/ground/11-*.json.gz (client/survey.js)
// node lab/movement/natural.js --held-out      the ground kept apart, of another world, and other tunnels

import { readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { travel } from '../../src/body/skills/travel.js';
import { SimBody } from '../../tests/unit/helpers/sim_body.js';
import { PLAN, Planner } from './corners.js';
import { GROUND, GroundWay } from './ground_way.js';
import { judged } from './judge.js';
import { LIMITS } from './limits.js';
import { AIR, FULL, KEYS, Player, UNKNOWN, touched } from './physics.js';
import { arrival } from './play.js';
import { Wrist } from './tape.js';
import { HELD_OUT, PRACTICE, kindOf, surveyed, tunnel, walksOver } from './terrain.js';
import { RESULTS } from './train.js';

export const SIGHT = {
    ...PLAN,
    ...GROUND,
    pitch: 12, // degrees it looks down
    again: 5, // ticks after which it works out the way again, if it saw something new
    most: 500, // places that it goes over in one tick to work out the way
    stare: 20, // ticks near something it wants to see, after which it gives that up
    unseen: 12, // ticks that a plan costs which ends at something it has not seen
};
const HURT = 40, BAD = 200, LONGEST = 1200;

/** A body for all of them. The walker moves it as it moves any body; the planner sets its keys and view each tick. */
export class LabBody extends SimBody {
    constructor(terrain, start) {
        super(terrain, { ...start });
        this.me = Object.assign(new Player(terrain.blocks, start), {});
        this.news = []; // what came into view: [tick, types, cells]
        this.now = 0;
        const learn = this.memory.learn.bind(this.memory);
        this.memory.learn = (seen) => {
            this.news.push([this.now, seen.types, seen.cells]);
            learn(seen);
        };
    }

    tick() {
        if (!this.me) return; // still being made
        const { me, player } = this;
        let bits = 0;
        if (this.planned) {
            bits = this.planned.keys;
            this.yaw = this.planned.yaw;
            this.pitch = this.planned.pitch;
        } else {
            this._turn();
            if (this.has_control) for (const key of this.keys) bits |= KEYS[key] ?? 0;
        }
        touched.bad = false;
        me.tick(bits, this.yaw - me.yaw);
        if (touched.bad) this.wet = true;
        const before = player.pos.clone();
        [player.pos.x, player.pos.y, player.pos.z] = [me.x, me.y, me.z];
        player.onGround = me.on_ground;
        this.now++;
        this._look();
        this.state = this._state();
        this.trace.push({ x: me.x, y: me.y, z: me.z, yaw: this.yaw, pitch: this.pitch, keys: bits, on_ground: me.on_ground, hit: me.hit_ceiling, damage: me.damage, moved: player.pos.distanceTo(before) });
        this.on_tick?.(this);
        this.emit('state', this.state);
    }
}

/** The planner over natural ground. It knows what is in `blocks`, and that is filled from what it saw. */
export class GroundPlanner extends Planner {
    /** @param {Blocks} blocks - what is known, which is kept up to date with learn() */
    constructor(blocks, { start, goal }, { settings = SIGHT, ...options } = {}) {
        const box = { x1: goal.x - 0.5, x2: goal.x + 0.5, z1: goal.z - 0.5, z2: goal.z + 0.5 };
        super({ blocks, start, goal: box }, new GroundWay(blocks, goal, settings), { settings, ...options });
        this.blocks = blocks;
        this.up = goal.y;
        this.before = {};
        this.pitch = settings.pitch;
    }

    /** Blocks that were seen, as the bot's memory gets them. `low` is where the grid begins in the world. */
    learn(types, cells, low = { x: 0, y: 0, z: 0 }) {
        const { blocks, way } = this;
        const kinds = types.map(kindOf);
        for (let i = 0; i < cells.length; i += 4) {
            const [x, y, z] = [cells[i + 1] - low.x, cells[i + 2] - low.y, cells[i + 3] - low.z];
            if (x < 0 || y < 0 || z < 0 || x >= blocks.width || y >= blocks.height || z >= blocks.length || blocks.get(x, y, z) === kinds[cells[i]]) continue;
            blocks.set(x, y, z, kinds[cells[i]]);
            way.changed(x, z);
        }
    }

    act(t, state) {
        this._feel(this.seen[t - this.delay] ?? this.course.start);
        if (this.way.job || t % this.settings.again === 0) this.way.plan(state, this.settings.most);
        if (t % 40 === 0 && !this.way.floorUnder(state)) this.way.askAgain();
        const out = super.act(t, state);
        // the eyes go to what it wants to know next, and rest on the ground ahead when there is no such thing near
        const eye = state.y + 1.62, question = this.way.question(state);
        let pitch = this.settings.pitch;
        if (question) {
            const far = Math.hypot(question.x - state.x, question.z - state.z);
            pitch = Math.max(-45, Math.min(55, Math.atan2(eye - question.y, far) * 180 / Math.PI));
            const key = `${question.x} ${question.y} ${question.z}`;
            this.asked = this.asked?.key === key ? this.asked : { key, near: 0 };
            if (far < 3 && ++this.asked.near > this.settings.stare) this.way.ignore(question);
        }
        this.pitch += Math.max(-8, Math.min(8, pitch - this.pitch));
        return out;
    }

    /** One does not see one's own feet, but there is room where the body is, and ground under it. */
    _feel({ x, y, z }) {
        const { blocks, way } = this, feet = Math.floor(y + 0.01);
        for (const dx of [-0.29, 0.29]) for (const dz of [-0.29, 0.29]) {
            const [cx, cz] = [Math.floor(x + dx), Math.floor(z + dz)];
            const put = (at, kind) => { if (blocks.get(cx, at, cz) === UNKNOWN) { blocks.set(cx, at, cz, kind); way.changed(cx, cz); } };
            put(feet, AIR);
            put(feet + 1, AIR);
            if (this.known.on_ground && Math.abs(y - feet) < 0.01) put(feet - 1, FULL);
        }
    }

    /** It is not where it reckoned: something was in the way, or was not. Then its speed is what it was seen to do. */
    _correct(at, before) {
        const { known } = this;
        const drag = known.on_ground ? 0.546 : 0.91;
        known.vx = (at.x - before.x) * drag;
        known.vz = (at.z - before.z) * drag;
        known.vy = known.on_ground ? -0.0784 : (at.y - before.y - 0.08) * 0.98;
        super._correct(at);
    }

    /** Whether a block that is known is under the feet. */
    _held({ x, y, z }) {
        for (const dx of [-0.3, 0.3]) for (const dz of [-0.3, 0.3]) {
            const kind = this.blocks.get(Math.floor(x + dx), Math.ceil(y) - 1, Math.floor(z + dz));
            if (kind !== AIR && kind !== UNKNOWN) return true;
        }
        return false;
    }

    /** Half hearts that it may cost to come down from here with no key pressed, if what nobody saw is empty. */
    _fall({ x, y, z, vx, vy, vz, fallen }) {
        const { blocks } = this, top = y + fallen;
        for (let t = 0; t < 60 && y > 0; t++) {
            const lowest = y + vy;
            x += vx;
            z += vz;
            let floor = 0;
            for (const dx of [-0.3, 0.3]) for (const dz of [-0.3, 0.3]) {
                const cx = Math.floor(x + dx), cz = Math.floor(z + dz);
                for (let at = Math.ceil(y - 0.01) - 1; vy < 0 && at >= Math.floor(lowest); at--) {
                    const kind = blocks.get(cx, at, cz);
                    if (kind !== AIR && kind !== UNKNOWN) floor = Math.max(floor, at + 1);
                }
            }
            if (floor) return Math.max(0, top - floor - 3.2);
            y = lowest;
            vy = (vy - 0.08) * 0.98;
            vx *= 0.91;
            vz *= 0.91;
        }
        return top;
    }

    _try(plan, unsteady = null) {
        const { trial, way, course: { goal }, settings, did, later, before } = this, n = did.length;
        Object.assign(trial, this.now);
        const fingers = this.fingers.copy(), wrist = Object.assign(Object.create(Wrist.prototype), this.wrist), hurt = trial.damage, told = [];
        for (let t = 0; t < settings.ahead; t++) {
            before.x = trial.x;
            before.y = trial.y;
            before.z = trial.z;
            before.fallen = trial.fallen;
            before.vx = trial.vx;
            before.vz = trial.vz;
            before.vy = trial.vy;
            before.yaw = trial.yaw;
            const turn = wrist.tick(plan.yaw[t]) * LIMITS.degrees_per_step, keys = fingers.tick(plan.keys[t]);
            told[t] = keys;
            touched.unknown = touched.bad = false;
            trial.tick(unsteady ? unsteady.tick(keys) : t < later ? did[n + t - later]?.keys ?? 0 : told[t - later], turn);
            if (touched.bad) return BAD + settings.ahead - t + way.left(trial) / settings.pace;
            // beside it, what was not seen is a wall. But nobody knows whether it holds a foot, or stops a head: a plan that
            // needs that ends before it
            if (touched.unknown && (trial.hit_ceiling || trial.on_ground && !this._held(trial))) {
                return t + settings.unseen + judged(this.table, way, before, settings.pace) + HURT * (trial.damage - hurt + this._fall(before));
            }
            const part = arrival(goal, before.x, before.z, trial);
            if (part >= 0 && Math.abs(trial.y - this.up) < 1.3) return t + part + HURT * (trial.damage - hurt);
        }
        const fall = trial.on_ground ? 0 : this._fall(trial);
        return settings.ahead + judged(this.table, way, trial, settings.pace) + HURT * (trial.damage - hurt + fall);
    }
}

/** What the trace of a run says about it, the same for all. */
function result(body, { goal, start }) {
    const { trace } = body;
    const at = trace.findIndex(({ x, y, z }) => Math.hypot(x - goal.x, z - goal.z) < 1 && Math.abs(y - goal.y) < 1.3);
    const run = trace.slice(0, at < 0 ? trace.length : at + 1);
    return {
        arrived: at >= 0 && !body.wet, wet: !!body.wet, ticks: run.length, damage: run.at(-1).damage, hits: run.filter(one => one.hit).length,
        straight: Math.hypot(goal.x - start.x, goal.z - start.z), halted: run.filter(one => one.moved < 0.03).length,
        path: run.map(one => [one.x, one.y, one.z, one.yaw, one.keys].map(v => Math.round(v * 100) / 100)),
    };
}

export async function walkIt(terrain, one) {
    const body = new LabBody(terrain, one.start);
    await body.takeControl();
    let left = LONGEST;
    const { goal } = one;
    const ctx = { body, check() {}, nextState: () => left-- < 0 ? Promise.reject(new Error('too long')) : body.nextState() };
    let reason;
    try {
        reason = await travel(ctx, () => ({ x: goal.x, y: goal.y, z: goal.z, radius: 0.6 }));
    } catch (error) {
        reason = error.message;
    }
    body.stop();
    return { ...result(body, one), reason };
}

/** @returns also the tape, the keys and mouse steps it chose, to play in the game, and all it knew at the end */
export function planIt(terrain, one, { told = false, ...options } = {}) {
    const body = new LabBody(terrain, one.start);
    body.stop();
    const planner = new GroundPlanner(told ? terrain.blocks : terrain.unknown(), one, options);
    const { goal } = one, slow = [];
    let state = { ...one.start };
    for (let t = 0; t < LONGEST; t++) {
        // it learns what it sees no sooner than it feels where it is
        while (!told && body.news.length && body.news[0][0] <= t - planner.delay) planner.learn(...body.news.shift().slice(1));
        const began = performance.now();
        const { keys } = planner.act(t, state);
        slow.push(performance.now() - began);
        body.planned = { keys, yaw: planner.wrist.yaw, pitch: planner.pitch };
        body.tick();
        state = { x: body.me.x, y: body.me.y, z: body.me.z, yaw: body.me.yaw };
        if (body.wet || Math.hypot(state.x - goal.x, state.z - goal.z) < 1 && Math.abs(state.y - goal.y) < 1.3) break;
    }
    slow.sort((a, b) => a - b);
    const tape = { keys: body.trace.map(tick => tick.keys), mouse: body.trace.map((tick, t) => Math.round((tick.yaw - (body.trace[t - 1]?.yaw ?? one.start.yaw)) / LIMITS.degrees_per_step)) };
    return { ...result(body, one), tape, known: planner.blocks, ms: slow[slow.length >> 1], worst_ms: slow.at(-1) };
}

export function groundCourses(held_out) {
    const list = [], seed = held_out ? HELD_OUT : PRACTICE;
    const files = readdirSync(path.join(RESULTS, 'ground')).filter(file => file.startsWith(`${seed}-`)).map(file => file.replace('.json.gz', ''));
    for (const name of files) {
        const terrain = surveyed(name);
        walksOver(terrain, 100 + Number(name.split('-')[1]), 3, one => new GroundWay(terrain.blocks, one.goal).left(one.start) < 200).forEach((one, i) => list.push({ name: `${name}/${i + 1}`, ground: name, one }));
    }
    for (const at of held_out ? [21, 22, 23, 24, 25, 26, 27, 28] : [1, 2, 3, 4, 5, 6, 7, 8]) {
        const { walks } = tunnel({ seed: at });
        for (const one of walks) list.push({ name: `tunnel ${at}`, tunnel: at, one });
    }
    return list;
}

const SEEDS = 3;

async function runs({ course: { ground, tunnel: at, one, name }, style, settings }) {
    const terrain = ground ? surveyed(ground) : tunnel({ seed: at }).terrain;
    const list = [];
    // the walker looks for its way for a time and not for a number of steps, so it goes otherwise each time
    if (style === 'walker') for (let i = 0; i < SEEDS; i++) list.push(await walkIt(terrain, one));
    else for (let seed = 1; seed <= SEEDS; seed++) {
        const run = planIt(terrain, one, { seed, told: style === 'told', settings: { ...SIGHT, ...settings } });
        delete run.tape;
        delete run.known;
        list.push(run);
    }
    return { course: name, style, runs: list };
}

async function main() {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
    const held_out = process.argv.includes('--held-out'), only = process.argv.indexOf('--settings');
    const settings = only < 0 ? {} : JSON.parse(process.argv[only + 1]);
    const { spread } = await import('./person.js');
    const styles = only < 0 ? ['walker', 'sight', 'told'] : ['sight'];
    const jobs = groundCourses(held_out).flatMap(course => styles.map(style => ({ course, style, settings })));
    const rows = await spread(jobs, fileURLToPath(import.meta.url), 'natural');
    if (only < 0) writeFileSync(path.join(RESULTS, `natural_${held_out ? 'held_out' : 'practice'}.json`), JSON.stringify(rows));
    const sums = {};
    console.log(`${'blocks'.padStart(20)}${styles.map(style => style.padStart(26)).join('')}   seconds, runs that arrived, half hearts lost, bumps against a ceiling`);
    for (const name of new Set(rows.map(row => row.course))) {
        const mine = rows.filter(row => row.course === name);
        console.log(name.padEnd(12) + mine[0].runs[0].straight.toFixed(0).padStart(8) + mine.map(({ style, runs: list }) => {
            const good = list.filter(run => run.arrived).map(run => run.ticks / 20).sort((a, b) => a - b), middle = good[good.length >> 1];
            (sums[style] ??= []).push(good.length ? middle : null);
            return `${middle?.toFixed(2) ?? list[0].reason?.slice(0, 9) ?? '-'} ${good.length}/${list.length} ${Math.max(...list.map(run => run.damage))} ${list[0].hits}`.padStart(26);
        }).join(''));
    }
    const all = Object.values(sums)[0].map((_, i) => i).filter(i => styles.every(style => sums[style][i] !== null));
    console.log(`together, the ${all.length} that all of them did`, styles.map(style => `${style} ${all.reduce((sum, i) => sum + sums[style][i], 0).toFixed(1)}`).join('   '));
    const times = rows.filter(row => row.style === 'sight').flatMap(row => row.runs);
    console.log('sight: ms a tick', (times.reduce((sum, run) => sum + run.ms, 0) / times.length).toFixed(1), 'worst', Math.max(...times.map(run => run.worst_ms)).toFixed(0), JSON.stringify(settings));
}

if (!isMainThread && workerData?.natural) parentPort.on('message', ([i, job]) => { runs(job).then(row => parentPort.postMessage([i, row]), error => { throw error; }); });
else if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exitCode = 1; });
