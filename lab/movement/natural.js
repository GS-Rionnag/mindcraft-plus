// Over natural ground with only what it has seen. Three go the same walks: the walker of the movement branch, the planner
// with the bot's memory (blocks seen are known, the rest is unknown), and the planner that is told every block.
// All three have the same body, which moves by the lab's simulator and sees as the mod lets the bot see.
//
// node lab/movement/natural.js                 practice: needs results/movement-lab/ground/11-*.json.gz (client/survey.js)
// node lab/movement/natural.js --held-out      the ground kept apart, of another world, and other tunnels
// node lab/movement/natural.js --second        ground of a third world, copied after the calm planner was done
//     --styles walker,easy   only these of STYLES     --runs 10   of each walk     --only '11-1|tunnel'   walks whose name fits this
//     --out name             keeps the rows           --exact     with fingers that are never late
//     --variants '{"new": {"of": "easy", "settings": {"keep": 1}}}'   others to compare, made from these.
//                            "src" of a walker is the src folder of another commit

import { readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { travel } from '../../src/body/skills/travel.js';
import { SimBody } from '../../tests/unit/helpers/sim_body.js';
import { PLAN, Planner } from './corners.js';
import { GROUND, GroundWay, downCost } from './ground_way.js';
import { judged } from './judge.js';
import { CALM, LIMITS, PERSON } from './limits.js';
import { HEAD, added, look, row } from './look.js';
import { HOP, hopping } from './hop.js';
import { AIR, FULL, KEYS, Player, UNKNOWN, touched } from './physics.js';
import { handsOf, spread } from './person.js';
import { arrival } from './play.js';
import { UnsteadyMouse, Wrist } from './tape.js';
import { random } from './learn.js';
import { HELD_OUT, PRACTICE, RIDGES, SECOND, kindOf, surveyed, tunnel, walksOver } from './terrain.js';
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

/**
 * The same with hands and a view that do nothing for nothing. In ticks, what a movement has to save to be worth it.
 * Tuned on the practice ground against what people do (research/human-likeness.md), and not against the time alone.
 */
export const EASY = {
    ...SIGHT,
    effort: {
        turn: 0.03, // for a degree
        start: 0.1, // for setting the view in motion
        back: 1.5, // for turning it the other way right after
        rest: 10, // ticks after which a turn the other way is a new turn and no shaking
        press: 0.3, // for a key that goes down
        jump: 1, // for a jump. It hopped on the spot, since in the air it needs no ground it has not seen
        side: 0.1, // for a tick with a key to the side
        backwards: 0.3, // and for one with the key back
    },
    keep: 0.5, // ticks by which another plan has to be better than the one it is at
    quiet: 0.15, // part of the changes to a plan which make it calmer
    along: 0.05, // part of the plans tried that look along the way and walk
    nearest: true, // of the unknown blocks beside a place it asks about the one nearest to the goal
    first: 8, // ticks it looks before it goes, from the first thing it sees
    eyes: 0.05, // ticks for a degree by which the view, at the end of a plan, misses something near that it has to see
};
const LOOKS = 40, NEAR = 5; // degrees to the side that are surely in view, and blocks
const IN_VIEW = 24; // degrees up or down from the middle of the view that it surely sees
const WALKING = [5, 35]; // degrees down that show the ground ahead. Any of them will do, so the one it has is kept
const DEEP = 3; // blocks one may drop
const noise = (chance) => Math.sqrt(-2 * Math.log(1 - chance())) * Math.cos(2 * Math.PI * chance()) * PERSON.mouse_noise;
const HURT = 40, BAD = 200, LONGEST = 1200;
const ASIDE = KEYS.left | KEYS.right;
const FEET = 60; // degrees down that show what one stands on
const NO_SNEAK = 127 & ~KEYS.sneak; // ducked, it got into gaps too low to stand in, where the way knows no floor, and stayed there

/** A body for all of them. The walker moves it as it moves any body; the planner sets its keys and view each tick. */
export class LabBody extends SimBody {
    /** @param {{unsteady?: Unsteady, mouse?: UnsteadyMouse}} [hands] - between what it means to do and the keys and the mouse */
    constructor(terrain, start, { unsteady = null, mouse = null } = {}) {
        super(terrain, { ...start });
        Object.assign(this, { unsteady, mouse });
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
            const { yaw } = this;
            this._turn();
            // the walker looks where its view is in every tick, so its hand mends by itself what went wrong. No tick of lead: it does not reckon with one
            if (this.mouse) this.yaw = yaw + this.mouse.now((this.yaw - yaw) / LIMITS.degrees_per_step) * LIMITS.degrees_per_step;
            if (this.has_control) for (const key of this.keys) bits |= KEYS[key] ?? 0;
            if (this.unsteady) bits = this.unsteady.tick(bits);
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
    constructor(blocks, { start, goal }, { settings = SIGHT, allowed = settings.effort ? NO_SNEAK : 127, ...options } = {}) {
        const box = { x1: goal.x - 0.5, x2: goal.x + 0.5, z1: goal.z - 0.5, z2: goal.z + 0.5 };
        super({ blocks, start, goal: box }, new GroundWay(blocks, goal, settings), { settings, allowed, ...options });
        this.blocks = blocks;
        this.up = goal.y;
        this.before = {};
        this.easy = !!settings.effort;
        this.waits = this.easy && blocks.cells.includes(UNKNOWN); // it looks before it goes. Once in the air over ground it had not seen, every plan looks deadly
        this.pitch = this.easy ? 0 : settings.pitch;
        this.nod = new Wrist(0, options.view);
        this.heights = []; // degrees down that it saw itself looking
        this.nods = []; // and the steps it told the mouse to go up or down
        this.nodding = options.mouse ? random((options.seed ?? 1) + 31000) : null;
        this.turned = { way: 0, at: -100 }; // the last movement of the view, and when
    }

    /** Blocks that were seen, as the bot's memory gets them. `low` is where the grid begins in the world. */
    learn(types, cells, low = { x: 0, y: 0, z: 0 }) {
        const { blocks, way } = this;
        this.first ??= this.did.length;
        const kinds = types.map(kindOf);
        for (let i = 0; i < cells.length; i += 4) {
            const [x, y, z] = [cells[i + 1] - low.x, cells[i + 2] - low.y, cells[i + 3] - low.z];
            if (x < 0 || y < 0 || z < 0 || x >= blocks.width || y >= blocks.height || z >= blocks.length || blocks.get(x, y, z) === kinds[cells[i]]) continue;
            blocks.set(x, y, z, kinds[cells[i]]);
            way.changed(x, z);
        }
    }

    act(t, state) {
        const felt = this.seen[t - this.delay] ?? this.course.start;
        this._feel(felt);
        if (this.easy) this._guess(felt);
        this.heights.push(state.pitch ?? 0);
        this._mendNod(t);
        if (this.way.job || t % this.settings.again === 0) this.way.plan(state, this.settings.most);
        if (t % 40 === 0 && !this.way.floorUnder(state)) this.way.askAgain();
        if (this.first !== undefined && t > this.first + this.settings.first) this.waits = false;
        if (this.easy) {
            const to = this.way.next(this.now), way_on = Math.atan2(this.now.x - to.x, to.z - this.now.z) * 180 / Math.PI;
            this.along = Math.hypot(to.x - this.now.x, to.z - this.now.z) < 0.5 ? undefined : this.wrist.yaw + ((way_on - this.wrist.yaw + 180) % 360 + 360) % 360 - 180;
        }
        const asked = this.easy && this.way.question(state, NEAR);
        this.to_see = asked && Math.hypot(asked.x - state.x, asked.z - state.z) > 0.4 ? asked : null;
        const out = super.act(t, state);
        if (out.mouse) this.turned = { way: Math.sign(out.mouse), at: t };
        // the eyes go to what it wants to know next, and rest on the ground ahead when there is no such thing near
        const eye = state.y + 1.62, question = this.way.question(state), here = this.nod.yaw;
        let pitch = this.easy ? Math.max(WALKING[0], Math.min(WALKING[1], this.down ?? this.settings.pitch)) : this.settings.pitch;
        if (question) {
            const far = Math.hypot(question.x - state.x, question.z - state.z);
            const at = Math.max(-45, Math.min(55, Math.atan2(eye - question.y, far) * 180 / Math.PI));
            // no further than brings it into view
            pitch = this.easy ? Math.max(at - IN_VIEW, Math.min(at + IN_VIEW, this.down ?? here)) : at;
            const key = `${question.x} ${question.y} ${question.z}`;
            this.asked = this.asked?.key === key ? this.asked : { key, near: 0 };
            if (far < 3 && ++this.asked.near > this.settings.stare) this.way.ignore(question);
        }
        const { unsure } = this;
        if (unsure && Math.hypot(unsure.x + 0.5 - state.x, unsure.z + 0.5 - state.z) < 1.5 && unsure.others.some(([ax, az]) => this.blocks.get(ax, unsure.y, az) === UNKNOWN)) pitch = FEET;
        else this.unsure = null;
        if (this.easy) {
            // a little further than it must, so that the next question need not move it again
            if (this.down === undefined || Math.abs(pitch - this.down) > 3) this.down = pitch + Math.sign(pitch - here) * (question ? 6 : 0);
            this.nod.tick(this.down);
            this.pitch = this.nod.yaw;
        } else this.pitch += Math.max(-8, Math.min(8, pitch - this.pitch));
        const down = Math.round((this.pitch - (this.held ?? 0)) / LIMITS.degrees_per_step);
        this.held = (this.held ?? 0) + down * LIMITS.degrees_per_step;
        this._nod(down);
        return out;
    }

    skip(t, state) {
        this._feel(this.seen[t - this.delay] ?? this.course.start);
        this.heights.push(state.pitch ?? 0);
        this._mendNod(t);
        super.skip(t, state);
        this._nod(0);
        return this.out;
    }

    ahead(count) {
        return super.ahead(count).map(one => ({ ...one, down: 0 }));
    }

    /** The mouse up and down: as uneven as to the sides, and it begins at once. */
    _nod(down) {
        this.nods.push(down);
        this.out.down = down && this.nodding ? Math.round(down * (1 + noise(this.nodding))) : down;
    }

    /** Where the head must be by now, from where it was seen some ticks ago. */
    _mendNod(t) {
        if (!this.nodding || t < this.delay) return;
        let at = this.heights[t - this.delay];
        for (let i = t - this.delay; i < t; i++) at += this.nods[i] * LIMITS.degrees_per_step;
        this.nod.yaw = this.held = at;
        if (!this.easy) this.pitch = at;
    }

    /** One does not see one's own feet, but there is room where the body is, and ground under it. */
    _feel({ x, y, z }) {
        const { blocks, way } = this, feet = Math.floor(y + 0.01);
        for (const dx of [-0.29, 0.29]) for (const dz of [-0.29, 0.29]) {
            const [cx, cz] = [Math.floor(x + dx), Math.floor(z + dz)];
            const put = (at, kind) => { if (blocks.get(cx, at, cz) === UNKNOWN) { blocks.set(cx, at, cz, kind); way.changed(cx, cz); } };
            put(feet, AIR);
            put(feet + 1, AIR);
            if (!this.easy && this.known.on_ground && Math.abs(y - feet) < 0.01) put(feet - 1, FULL);
        }
    }

    /** Ground under the middle, if none that it knows can hold it. Guessed at the corners too, it jumped off edges from there */
    _guess({ x, y, z }) {
        const { blocks, way } = this, feet = Math.floor(y + 0.01), cx = Math.floor(x), cz = Math.floor(z);
        if (!this.known.on_ground || Math.abs(y - feet) > 0.01 || blocks.get(cx, feet - 1, cz) !== UNKNOWN || this._held({ x, y: feet, z })) return;
        // the middle can be past the side of the block that holds it, so it has to look down
        this.unsure = { x: cx, y: feet - 1, z: cz };
        this.unsure.others = [-0.3, 0.3].flatMap(dx => [-0.3, 0.3].map(dz => [Math.floor(x + dx), Math.floor(z + dz)])).filter(([ax, az]) => (ax !== cx || az !== cz) && blocks.get(ax, feet - 1, az) === UNKNOWN);
        blocks.set(cx, feet - 1, cz, FULL);
        way.changed(cx, cz);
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
        this.landing = null;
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
            if (floor) {
                this.landing = { x, y: floor, z };
                return Math.max(0, top - floor - 3.2);
            }
            y = lowest;
            vy = (vy - 0.08) * 0.98;
            vx *= 0.91;
            vz *= 0.91;
        }
        return top;
    }

    /** Ticks that it costs to end up looking past what it has to see. */
    _blind({ x, z, yaw }) {
        const { to_see: to } = this;
        if (!to) return 0;
        const off = Math.abs(((Math.atan2(x - to.x, to.z - z) * 180 / Math.PI - yaw + 180) % 360 + 360) % 360 - 180);
        return Math.max(0, off - LOOKS) * this.settings.eyes;
    }

    /** Ticks for a drop that ends on this floor: the same as the way reckons for it, so that neither talks the other into it. */
    _down(from, fallen, at) {
        const { way, settings } = this, down = Math.max(from - at.y, fallen > DEEP ? fallen : 0);
        if (down <= 1.05) return 0;
        const floor = way.floorUnder(at);
        return downCost({ ...settings, hurt: 0 }, down, floor?.ahead ?? 0) / settings.pace;
    }

    _try(plan, luck = -1) {
        const unsteady = luck < 0 ? null : this.unsteady.copy(random(this.luck + luck)), mouse = luck < 0 || !this.mouse ? null : this.mouse.copy(random(this.luck + luck + 5000));
        const { trial, way, course: { goal }, settings, did, later, before } = this, n = did.length;
        Object.assign(trial, this.now);
        const fingers = (this.other_fingers ??= this.fingers.copy()).become(this.fingers), wrist = Object.assign(this.other_wrist ??= new Wrist(0), this.wrist), hurt = trial.damage, told = this.told_keys ??= [], { effort } = settings;
        let steps_before = did[n - 1]?.mouse ?? 0, stood = this.level ?? trial.y, toil = 0, pressed = this.told ?? 0, { way: turned, at: turned_at } = this.turned;
        for (let t = 0; t < settings.ahead; t++) {
            before.x = trial.x;
            before.y = trial.y;
            before.z = trial.z;
            before.fallen = trial.fallen;
            before.vx = trial.vx;
            before.vz = trial.vz;
            before.vy = trial.vy;
            before.yaw = trial.yaw;
            const steps = wrist.tick(plan.yaw[t]), turn = steps * LIMITS.degrees_per_step, keys = fingers.tick(plan.keys[t]);
            const turns = (mouse ? mouse.tick(steps) : this.mouse ? steps_before : steps) * LIMITS.degrees_per_step;
            steps_before = steps;
            told[t] = keys;
            if (effort) {
                if (turn) {
                    const way_now = Math.sign(turn), rested = n + t - turned_at;
                    toil += Math.abs(turn) * effort.turn;
                    if (rested > 1) toil += effort.start;
                    if (turned && way_now !== turned && rested <= effort.rest) toil += effort.back;
                    [turned, turned_at] = [way_now, n + t];
                }
                for (let down = keys & ~pressed; down; down &= down - 1) toil += effort.press;
                if (keys & ASIDE) toil += effort.side;
                if (keys & KEYS.back) toil += effort.backwards;
                pressed = keys;
            }
            touched.unknown = touched.bad = false;
            trial.tick(unsteady ? unsteady.tick(keys) : t < later ? did[n + t - later]?.keys ?? 0 : told[t - later], turns);
            if (!this.close && this.any_hole) this.close = this._nearHole(trial.x, trial.z);
            if (effort && trial.jumped) toil += effort.jump;
            if (touched.bad) return toil + BAD + settings.ahead - t + way.left(trial) / settings.pace;
            // beside it, what was not seen is a wall. But nobody knows whether it holds a foot, or stops a head: a plan that
            // needs that ends before it
            if (touched.unknown && (trial.hit_ceiling || trial.on_ground && !this._held(trial))) {
                return toil + this._blind(before) + t + settings.unseen + judged(this.table, way, before, settings.pace) + HURT * (trial.damage - hurt + this._fall(before));
            }
            if (trial.on_ground) {
                if (stood - trial.y > 1.05) toil += this._down(stood, before.fallen + before.y - trial.y, trial);
                stood = trial.y;
            }
            const part = Math.abs(trial.x - goal.x1) < 3 && Math.abs(trial.z - goal.z1) < 3 ? arrival(goal, before.x, before.z, trial) : -1;
            if (part >= 0 && Math.abs(trial.y - this.up) < 1.3) return toil + t + part + HURT * (trial.damage - hurt);
        }
        const fall = trial.on_ground ? 0 : this._fall(trial);
        if (!trial.on_ground && this.landing) toil += this._down(stood, trial.fallen + trial.y - this.landing.y, this.landing);
        return toil + this._blind(trial) + settings.ahead + judged(this.table, way, trial, settings.pace) + HURT * (trial.damage - hurt + fall);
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
        look: look(run),
        path: run.map(one => [one.x, one.y, one.z, one.yaw, one.keys].map(v => Math.round(v * 100) / 100)),
    };
}

/** @param {{unsteady?: Unsteady, hop?: Object}} [how] - hop: with a sprint-jump by these settings on clear ground, which it does not do itself (hop.js) */
export async function walkIt(terrain, one, { unsteady = null, mouse = null, hop = null, go = travel } = {}) {
    const lab_body = new LabBody(terrain, one.start, { unsteady, mouse }), body = hop ? hopping(lab_body, hop) : lab_body;
    await body.takeControl();
    let left = LONGEST;
    const { goal } = one;
    const ctx = { body, check() {}, nextState: () => left-- < 0 ? Promise.reject(new Error('too long')) : body.nextState() };
    let reason;
    try {
        reason = await go(ctx, () => ({ x: goal.x, y: goal.y, z: goal.z, radius: 0.6 }));
    } catch (error) {
        reason = error.message;
    }
    lab_body.stop();
    return { ...result(lab_body, one), reason: reason && typeof reason === 'object' ? reason.reason : reason };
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
        const { keys, mouse, down } = planner.act(t, state);
        slow.push(performance.now() - began);
        body.planned = { keys, yaw: body.yaw + mouse * LIMITS.degrees_per_step, pitch: body.pitch + down * LIMITS.degrees_per_step };
        body.tick();
        state = { x: body.me.x, y: body.me.y, z: body.me.z, yaw: body.me.yaw, pitch: body.pitch };
        if (body.wet || Math.hypot(state.x - goal.x, state.z - goal.z) < 1 && Math.abs(state.y - goal.y) < 1.3) break;
    }
    slow.sort((a, b) => a - b);
    const tape = { keys: body.trace.map(tick => tick.keys), mouse: body.trace.map((tick, t) => Math.round((tick.yaw - (body.trace[t - 1]?.yaw ?? one.start.yaw)) / LIMITS.degrees_per_step)) };
    return { ...result(body, one), tape, known: planner.blocks, ms: slow[slow.length >> 1], worst_ms: slow.at(-1) };
}

/** @param {number} seed - PRACTICE, HELD_OUT or SECOND */
export function groundCourses(seed) {
    const list = [];
    const files = readdirSync(path.join(RESULTS, 'ground')).filter(file => file.startsWith(`${seed}-`)).map(file => file.replace('.json.gz', ''));
    for (const name of files) {
        const terrain = surveyed(name);
        walksOver(terrain, 100 + Number(name.split('-')[1]), 3, one => new GroundWay(terrain.blocks, one.goal).left(one.start) < 200).forEach((one, i) => list.push({ name: `${name}/${i + 1}`, ground: name, one }));
    }
    for (const at of RIDGES[seed]) {
        const { walks } = tunnel({ seed: at });
        for (const one of walks) list.push({ name: `tunnel ${at}`, tunnel: at, one });
    }
    return list;
}

const RUNS = 3;
/** Who goes the walks. All of them but `told` know only what they saw, and all have a person's uneven fingers. */
export const STYLES = {
    walker: { walker: true },
    hop: { walker: true, hop: true }, // the walker that jumps as it sprints
    sight: { settings: SIGHT }, // the planner as it was
    easy: { settings: EASY, view: CALM },
    told: { settings: SIGHT, told: true },
};

async function run({ course: { ground, tunnel: at, one, name }, style, variant = {}, exact, seed }) {
    const terrain = ground ? surveyed(ground) : tunnel({ seed: at }).terrain, how = STYLES[variant.of ?? style], { settings, view } = variant;
    const { later, unsteady, mouse } = exact ? {} : handsOf('person', 'fast', seed);
    // the walker looks for its way for a time and not for a number of steps, so it goes otherwise each time
    const go = variant.src && (await import(pathToFileURL(path.resolve(variant.src, 'body/skills/travel.js')))).travel;
    if (how.walker) return { course: name, style, seed, ...await walkIt(terrain, one, { unsteady, mouse, go, hop: how.hop && { ...HOP, ...settings } }) };
    const effort = how.settings.effort && { ...how.settings.effort, ...settings?.effort };
    const done = planIt(terrain, one, { seed, told: how.told, later, unsteady, mouse, view: { ...LIMITS, ...how.view, ...view }, settings: { ...how.settings, ...settings, effort } });
    delete done.tape;
    delete done.known;
    return { course: name, style, seed, ...done };
}

export const middle = (list) => { const sorted = [...list].sort((a, b) => a - b), n = sorted.length; return n % 2 ? sorted[n >> 1] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2; };
export const secondsOf = (list) => list.some(one => one.arrived) ? middle(list.filter(one => one.arrived).map(one => one.ticks / 20)) : null;

/** What came out, for natural ground and for the made ridges: the time of each walk, the gain, and how it looked. */
export function report(rows, styles, say = console.log) {
    for (const [title, of] of [['natural ground', row => !row.course.startsWith('tunnel')], ['ridges', row => row.course.startsWith('tunnel')]]) {
        const mine = rows.filter(of), names = [...new Set(mine.map(one => one.course))];
        if (!names.length) continue;
        const times = {};
        say(`\n${title.padEnd(14)}${styles.map(style => style.padStart(18)).join('')}   seconds (middle), arrived, half hearts lost at most`);
        for (const name of names) say(name.padEnd(14) + styles.map(style => {
            const list = mine.filter(one => one.course === name && one.style === style), time = secondsOf(list);
            (times[style] ??= []).push(time);
            return `${time?.toFixed(2) ?? '-'} ${list.filter(one => one.arrived).length}/${list.length} ${Math.max(...list.map(one => one.damage))}`.padStart(18);
        }).join(''));
        const all = names.map((_, i) => i).filter(i => styles.every(style => times[style][i] !== null));
        say(`${`${all.length} together`.padEnd(14)}${styles.map(style => all.reduce((sum, i) => sum + times[style][i], 0).toFixed(1).padStart(11).padEnd(18)).join('')}`);
        const first = styles[0], gain = (style) => middle(all.map(i => (1 - times[style][i] / times[first][i]) * 100));
        if (styles.length > 1 && all.length) say(`middle gain   ${styles.map(style => `${gain(style).toFixed(1)}%`.padStart(11).padEnd(18)).join('')}`);
        say(`for 100 blocks   ${HEAD}`);
        for (const style of styles) say(style.padEnd(8) + row(added(mine.filter(one => one.style === style).map(one => one.look))));
    }
}

async function main() {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
    const option = (name, other) => { const at = process.argv.indexOf(name); return at < 0 ? other : process.argv[at + 1]; };
    const ground = process.argv.includes('--second') ? SECOND : process.argv.includes('--held-out') ? HELD_OUT : PRACTICE, variants = JSON.parse(option('--variants', '{}')), styles = [...option('--styles', Object.keys(STYLES).join()).split(',').filter(style => style), ...Object.keys(variants)], times = Number(option('--runs', RUNS));
    const where = option('--only', ''), out = option('--out', null);
    const jobs = groundCourses(ground).filter(({ name }) => new RegExp(where).test(name)).flatMap(course => styles.flatMap(style => Array.from({ length: times }, (_, i) => ({ course, style, variant: variants[style], exact: process.argv.includes('--exact'), seed: i + 1 }))));
    const rows = await spread(jobs, fileURLToPath(import.meta.url), 'natural');
    if (out) writeFileSync(path.join(RESULTS, `${out}.json`), JSON.stringify(rows));
    report(rows, styles);
    const planned = rows.filter(one => one.ms);
    const lost = (style) => rows.filter(one => one.style === style && !one.arrived).length, hurt = (style) => rows.filter(one => one.style === style && one.damage).length;
    console.log(`did not arrive / hurt: ${styles.map(style => `${style} ${lost(style)} / ${hurt(style)}`).join(', ')} of ${rows.length / styles.length}`);
    if (planned.length) console.log(`planning: ${middle(planned.map(one => one.ms)).toFixed(1)} ms a tick, worst ${Math.max(...planned.map(one => one.worst_ms)).toFixed(0)}`, JSON.stringify(variants));
}

if (!isMainThread && workerData?.natural) parentPort.on('message', ([i, job]) => { run(job).then(row => parentPort.postMessage([i, row]), error => { throw error; }); });
else if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exitCode = 1; });
