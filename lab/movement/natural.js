// Over natural ground with only what it has seen: the bot's walker (src/body/skills/travel.js) and the calm planner
// (src/body/calm) go the same walks. Both have the same body, which moves by the lab's simulator and sees as the mod lets
// the bot see.
//
// node lab/movement/natural.js                 practice: needs results/movement-lab/ground/11-*.json.gz (client/survey.js)
// node lab/movement/natural.js --held-out      the ground kept apart, of another world, and other tunnels
// node lab/movement/natural.js --second        ground of a third world, copied after the calm planner was done
//     --styles walker,easy   only these of STYLES     --runs 10   of each walk     --only '11-1|tunnel'   walks whose name fits this
//     --cliffs 5             others: so many new walks at cliffs on each piece of ground of all three worlds, --luck 1 for others again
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
import { CalmPlanner, EASY } from '../../src/body/calm/calm_planner.js';
import { Doubts } from '../../src/body/calm/calm_walk.js';
import { LETS_GO, canStop, HALTED, Halt, Halts, SETS_OFF, UNDER_WAY, forTheWalker, quietFor } from '../../src/body/calm/leave.js';
import { Scout } from '../../src/body/calm/scout.js';
import { GroundWay } from './ground_way.js';
import { CALM, GENTLE, LIMITS } from './limits.js';
import { HEAD, added, look, rates, row, sway } from './look.js';
import { HOP, hopping } from './hop.js';
import { KEYS, Player, touched } from './physics.js';
import { handsOf, spread } from './person.js';
import { HELD_OUT, PRACTICE, RIDGES, SECOND, SLANTS, niches, slanted, surface, surveyed, tunnel, walksOver } from './terrain.js';
import { RESULTS } from './train.js';

const LONGEST = 1200; // ticks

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

    /** Only stairs go by it, and looking for torches costs more than all else here. */
    _light() {
        return { sky: 15, light: 15 };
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
        const { damage } = me;
        me.tick(bits, this.yaw - me.yaw);
        if (touched.bad && !this.wet) [this.wet, this.dry_damage] = [true, damage]; // the simulator knows no water, and took a dive for a fall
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

/** What the trace of a run says about it, the same for all. `inside`: the part of the way in a tunnel, whose look the sum over a walk would hide. */
function result(body, { goal, start, inside }) {
    const { trace } = body;
    const at = trace.findIndex(({ x, y, z }) => Math.hypot(x - goal.x, z - goal.z) < 1 && Math.abs(y - goal.y) < 1.3);
    const run = trace.slice(0, at < 0 ? trace.length : at + 1);
    return {
        arrived: at >= 0 && !body.wet, wet: !!body.wet, ticks: run.length, damage: body.dry_damage ?? run.at(-1).damage, hits: run.filter(one => one.hit).length,
        straight: Math.hypot(goal.x - start.x, goal.z - start.z), halted: run.filter(one => one.moved < 0.03).length,
        look: look(run), sway: sway(run), look_inside: inside ? look(run.filter(one => one.z > inside[0] && one.z < inside[1])) : null,
        path: run.map(one => [one.x, one.y, one.z, one.yaw, one.keys].map(v => Math.round(v * 100) / 100)),
    };
}

/** @param {{unsteady?: Unsteady, hop?: Object}} [how] - hop: with a sprint-jump by these settings on clear ground, which it does not do itself (hop.js) */
export function walkIt(terrain, one, { unsteady = null, mouse = null, hop = null, go = travel } = {}) {
    const lab_body = new LabBody(terrain, one.start, { unsteady, mouse }), body = hop ? hopping(lab_body, hop) : lab_body;
    return finish(lab_body, body, one, go, LONGEST);
}

async function finish(lab_body, body, one, go, left, past = null) {
    await body.takeControl();
    const { goal } = one;
    const ctx = { body, check() {}, nextState: async () => {
        if (left-- < 0) throw new Error('too long');
        const state = await body.nextState();
        past?.(state);
        return state;
    } };
    let reason;
    try {
        reason = await go(ctx, () => ({ x: goal.x, y: goal.y, z: goal.z, radius: 0.6 }));
    } catch (error) {
        reason = error instanceof Past ? 'past' : error.message;
    }
    lab_body.stop();
    return { ...result(lab_body, one), reason: reason && typeof reason === 'object' ? reason.reason : reason };
}

const HEALTH = 20;

class Past extends Error {}

/** As the bot goes with the calm walk chosen: by the planner, by the walker past edges, and by the walker from where the planner gives up. `hands` for the walker. */
export async function goIt(terrain, one, { rules = {}, ...options }, hands) {
    const { by_edges = true, by_halts = true, quiet_edge, steady = true, by_scout = true, can_stop = true } = rules;
    let body = new LabBody(terrain, one.start, hands), ms, worst_ms, gave_up = SETS_OFF, habits = [], left_at = 0, stuck = 0, edges = 0, alone = false;
    const halts = new Halts();
    const turns = []; // when it went over to the walker and why, and back
    for (let begun = false; ; begun = true) {
        const planned = begun && planIt(terrain, one, { ...options, gives_up: true, body, edges: by_edges, halts: by_halts && !alone, can_stop, seed: options.seed + left_at * 1000 });
        if (planned) {
            ({ ms, worst_ms, gave_up } = planned);
            habits = habits.concat(planned.habits ?? []);
        }
        if (!gave_up || left_at === 40 || gave_up === true && ++stuck === 3) break;
        left_at++;
        if (gave_up === 'at an edge') edges++;
        const far = gave_up === true ? 8 * stuck : gave_up === HALTED ? halts.after(body.trace.length - turns.at(-1)[0]) : begun ? 0 : UNDER_WAY;
        turns.push([body.trace.length, gave_up === true ? 'it gets no nearer' : gave_up]);
        body.planned = null;
        body.keys = [];
        // the fingers are where the planner left them, and not where the walker's last turn ended: that was a jump once
        if (hands.unsteady) Object.assign(hands.unsteady, { down: body.trace.at(-1)?.keys ?? 0, meant: body.trace.at(-1)?.keys ?? 0, coming: [] });
        if (begun) {
            Object.assign(body, hands, { running: true });
            body._run().catch(error => { body.failed = error; });
        }
        const { x, z } = body.me, enough = quietFor(gave_up, edges, quiet_edge), go = (ctx, goal) => travel(ctx, goal, { going: begun, steady });
        const scout = by_scout && new Scout(terrain.unknown(), one.goal);
        let quiet = 0, before, heard = 0;
        const past = (state) => {
            for (; scout && heard < body.news.length; heard++) scout.learn(...body.news[heard].slice(1));
            const ready = !scout || scout.after(state);
            quiet = forTheWalker(body.memory, state, before, one.goal, by_edges) ? 0 : quiet + 1;
            before = state;
            if (ready && quiet > enough && state.on_ground && Math.hypot(state.x - x, state.z - z) >= far) throw new Past();
        };
        const { reason } = await finish(body, body, one, go, LONGEST - body.trace.length, past);
        turns.push([body.trace.length, reason]);
        if (reason !== 'past') {
            if (!reason || alone || !/no way/.test(reason)) break;
            alone = true;
        }
    }
    if (stuck === 3) {
        body.planned = null;
        Object.assign(body, hands, { running: true });
        body._run().catch(error => { body.failed = error; });
        await finish(body, body, one, travel, LONGEST - body.trace.length);
    }
    return { ...result(body, one), ms, worst_ms, gave_up: stuck > 0, left_at, habits, turns };
}

/** @returns also the tape, the keys and mouse steps it chose, to play in the game, and all it knew at the end */
export function planIt(terrain, one, { told = false, view = GENTLE, gives_up = false, edges = true, halts = true, can_stop = true, body: used = null, ...options } = {}) {
    const body = used ?? new LabBody(terrain, one.start), { me } = body;
    body.stop();
    const start = used ? { x: me.x, y: me.y, z: me.z, yaw: me.yaw, pitch: body.pitch, vx: me.vx, vz: me.vz, sprinting: me.sprinting } : one.start;
    const planner = new CalmPlanner(told ? terrain.blocks : terrain.unknown(), { ...one, start }, { view, ...options });
    const { goal } = one, slow = [], doubts = gives_up && new Doubts(HEALTH), halt = new Halt(!!used);
    let gave_up = false, before, wants = false, late = 0;
    let state = { ...start };
    if (used) {
        for (const [, ...news] of body.news) planner.learn(...news);
        planner.waits = false;
    }
    const first = body.trace.length;
    let heard = used ? body.news.length : 0;
    for (let t = 0; first + t < LONGEST; t++) {
        // it learns what it sees no sooner than it feels where it is
        while (!told && heard < body.news.length && body.news[heard][0] - first <= t - planner.delay) planner.learn(...body.news[heard++].slice(1));
        const began = performance.now();
        const { keys, mouse, down } = planner.act(t, state);
        slow.push(performance.now() - began);
        body.planned = { keys, yaw: body.yaw + mouse * LIMITS.degrees_per_step, pitch: body.pitch + down * LIMITS.degrees_per_step };
        body.tick();
        state = { x: body.me.x, y: body.me.y, z: body.me.z, yaw: body.me.yaw, pitch: body.pitch };
        if (body.wet || Math.hypot(state.x - goal.x, state.z - goal.z) < 1 && Math.abs(state.y - goal.y) < 1.3) break;
        gave_up = !!doubts && doubts.after(planner.way.floorUnder(planner.now) ? planner.way.left(planner.now) : null, HEALTH - body.me.damage);
        const lets_go = !can_stop || canStop(body.memory, body.state, before) || late > LETS_GO;
        if (gives_up && !gave_up) gave_up = wants = forTheWalker(body.memory, body.state, before, goal, edges) ?? (lets_go ? false : wants);
        late = gave_up && !lets_go ? late + 1 : 0;
        if (!lets_go) gave_up = false;
        if (gives_up && halts && !gave_up && halt.after(body.state, before, planner.walks())) gave_up = HALTED;
        before = body.state;
        if (gave_up) break;
    }
    slow.sort((a, b) => a - b);
    const tape = { keys: body.trace.map(tick => tick.keys), mouse: body.trace.map((tick, t) => Math.round((tick.yaw - (body.trace[t - 1]?.yaw ?? one.start.yaw)) / LIMITS.degrees_per_step)) };
    return { ...result(body, one), tape, body, gave_up, habits: planner.style?.log, known: planner.blocks, ms: slow[slow.length >> 1], worst_ms: slow.at(-1) };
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
        for (const [name, bend] of [['tunnel', 5], ['tunnel straight', 0]]) for (const one of tunnel({ seed: at, bend }).walks) list.push({ name: `${name} ${at}`, tunnel: at, bend, one });
    }
    for (const slant of SLANTS) list.push({ name: `slanted ${slant}`, slant, one: slanted(slant).walks[0] });
    for (const ridge of [1, 2, 3, 4]) list.push({ name: `niches ${ridge}`, ridge, one: niches(ridge).walks[0] });
    return list;
}

/** Whether the line from start to goal goes over an edge from which a fall hurts, or up against one. */
function atCliffs(terrain, { start, goal }) {
    const far = Math.hypot(goal.x - start.x, goal.z - start.z);
    let edges = 0;
    for (let s = 1, before = surface(terrain, Math.floor(start.x), Math.floor(start.z)); s <= far; s++) {
        const here = surface(terrain, Math.floor(start.x + (goal.x - start.x) * s / far), Math.floor(start.z + (goal.z - start.z) * s / far));
        if (here === null) continue;
        if (before !== null && Math.abs(here - before) > 3) edges++;
        before = here;
    }
    return edges > 1;
}

/** New walks at cliffs. Each has a way that somebody who knew all of the ground would find. */
export function cliffCourses(many, luck = 1) {
    return [PRACTICE, HELD_OUT, SECOND].flatMap(seed => readdirSync(path.join(RESULTS, 'ground')).filter(file => file.startsWith(`${seed}-`) && file.endsWith('.json.gz')).flatMap(file => {
        const name = file.replace('.json.gz', ''), terrain = surveyed(name);
        return walksOver(terrain, 7000 + luck * 100 + Number(name.replace('-', '')), many, one => atCliffs(terrain, one) && new GroundWay(terrain.blocks, one.goal).left(one.start) < 200)
            .map((one, i) => ({ name: `${name}/c${luck}.${i + 1}`, ground: name, one }));
    }));
}

const RUNS = 3;
/** Who goes the walks. They know only what they saw. The planner has a person's uneven hands, as in the game. */
export const STYLES = {
    walker: { walker: true },
    hop: { walker: true, hop: true }, // the walker that jumps as it sprints
    easy: { settings: EASY, view: GENTLE },
    weaver: { settings: EASY, view: GENTLE, style: 'weaver' },
    before: { settings: { ...EASY, gaze: null, eyes_from: 5, eyes_to: 35, pitch: 12, blind: 0, deep: 0, deepest: 12, sure: 0, stops: false, astray: false, slips_near_holes: 6, tries_near_holes: 300, work: 1e9 }, view: CALM }, // as the owner saw it in calm.mp4
};

/** The walker's keys go to the mod as it says. With a person's hands a jump came a tick late once in a while, and it fell where in the game it does not. */
const STEADY = { unsteady: null, mouse: null };

async function run({ course: { ground, tunnel: at, bend, slant, ridge, one, name }, style, variant = {}, exact, shaky, seed }) {
    const terrain = ground ? surveyed(ground) : slant !== undefined ? slanted(slant).terrain : ridge ? niches(ridge).terrain : tunnel({ seed: at, bend }).terrain, how = STYLES[variant.of ?? style], { settings, view } = variant;
    const { later, unsteady, mouse } = exact ? {} : handsOf('person', 'fast', seed);
    // the walker looks for its way for a time and not for a number of steps, so it goes otherwise each time
    const go = variant.src && (await import(pathToFileURL(path.resolve(variant.src, 'body/skills/travel.js')))).travel;
    if (how.walker) return { course: name, style, seed, ...await walkIt(terrain, one, { ...shaky ? { unsteady, mouse } : STEADY, go, hop: how.hop && { ...HOP, ...settings } }) };
    const effort = { ...how.settings.effort, ...settings?.effort };
    const done = await goIt(terrain, one, { rules: variant.rules, seed, later, style: how.style && { name: how.style, seed }, unsteady, mouse, view: { ...LIMITS, ...how.view, ...view }, settings: { ...how.settings, ...settings, effort } }, shaky ? handsOf('person', 'fast', seed + 500) : STEADY);
    return { course: name, style, seed, ...done };
}

export const middle = (list) => { const sorted = [...list].sort((a, b) => a - b), n = sorted.length; return n % 2 ? sorted[n >> 1] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2; };
export const secondsOf = (list) => list.some(one => one.arrived) ? middle(list.filter(one => one.arrived).map(one => one.ticks / 20)) : null;

/** How often and how long it stood on the way, and how far it walked, after the look around at the start. */
function stops(way) {
    let halts = 0, stood = 0, blocks = 0, still = 0;
    for (let t = 1; t < way.length; t++) {
        const moved = Math.hypot(way[t][0] - way[t - 1][0], way[t][2] - way[t - 1][2]);
        blocks += moved;
        still = moved < 0.03 ? still + 1 : 0;
        if (blocks < 1 || !still) continue;
        stood += 0.05;
        if (still === 10) halts++;
    }
    return { halts, stood, blocks };
}

/** What came out, for natural ground and for the made ridges: the time of each walk, the gain, and how it looked. */
export function report(rows, styles, say = console.log) {
    for (const [title, of] of [['natural ground', row => /^\d/.test(row.course)], ['ridges', row => /^tunnel \d/.test(row.course)], ['straight', row => row.course.startsWith('tunnel straight')], ['slanted lines', row => row.course.startsWith('slanted')], ['niches', row => row.course.startsWith('niches')]]) {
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
        if (title === 'niches') for (const style of styles) {
            const list = mine.filter(one => one.style === style).map(({ path: way }) => stops(way));
            say(`${style.padEnd(8)}halts of half a second or more in a run ${middle(list.map(one => one.halts)).toFixed(1)}, seconds stood ${middle(list.map(one => one.stood)).toFixed(1)}, blocks walked ${middle(list.map(one => one.blocks)).toFixed(0)} (the middle)`);
        }
        if (title === 'slanted lines') for (const style of styles) say(`${style.padEnd(8)}turns back by more than 4 degrees in a run, and degrees between left and right, the middle and the most: ${names.map(name => {
            const list = mine.filter(one => one.course === name && one.style === style).map(one => one.sway), of = (what) => `${middle(list.map(one => one[what])).toFixed(0)}/${Math.max(...list.map(one => one[what])).toFixed(0)}`;
            return `${name.split(' ')[1]}: ${of('back')}, ${of('wide')}`;
        }).join('; ')}`);
        for (const style of styles) if (mine[0].look_inside) {
            const inside = added(mine.filter(one => one.style === style && one.look_inside.blocks > 5).map(one => one.look_inside)), hits = mine.filter(one => one.style === style).reduce((sum, one) => sum + one.hits, 0);
            say(`${style.padEnd(8)}in the tunnel: ${rates(inside).taken_back.toFixed(1)} turns taken back in 100 blocks, the view moves ${(inside.degrees / inside.blocks).toFixed(1)} degrees a block, ${(inside.blocks / inside.ticks * 20).toFixed(1)} blocks a second, the head hits the roof ${(hits / inside.blocks * 100).toFixed(0)} times in 100 blocks`);
        }
    }
}

async function main() {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
    const option = (name, other) => { const at = process.argv.indexOf(name); return at < 0 ? other : process.argv[at + 1]; };
    const ground = process.argv.includes('--second') ? SECOND : process.argv.includes('--held-out') ? HELD_OUT : PRACTICE, variants = JSON.parse(option('--variants', '{}')), styles = [...option('--styles', Object.keys(STYLES).join()).split(',').filter(style => style), ...Object.keys(variants)], times = Number(option('--runs', RUNS));
    const where = option('--only', ''), out = option('--out', null);
    const cliffs = Number(option('--cliffs', 0)), jobs = (cliffs ? cliffCourses(cliffs, Number(option('--luck', 1))) : groundCourses(ground)).filter(({ name }) => new RegExp(where).test(name)).flatMap(course => styles.flatMap(style => Array.from({ length: times }, (_, i) => ({ course, style, variant: variants[style], exact: process.argv.includes('--exact'), shaky: process.argv.includes('--shaky'), seed: i + 1 }))));
    const rows = await spread(jobs, fileURLToPath(import.meta.url), 'natural');
    if (out) writeFileSync(path.join(RESULTS, `${out}.json`), JSON.stringify(rows));
    report(rows, styles);
    const planned = rows.filter(one => one.ms), left = (style) => rows.filter(one => one.style === style && one.gave_up).length;
    const lost = (style) => rows.filter(one => one.style === style && !one.arrived).length, hurt = (style) => rows.filter(one => one.style === style && one.damage).length;
    for (const style of styles) {
        const list = rows.filter(one => one.style === style), sum = list.map(({ path: way }) => stops(way)).reduce((a, b) => ({ halts: a.halts + b.halts, stood: a.stood + b.stood, blocks: a.blocks + b.blocks }));
        const starts = list.map(({ path: way }) => way.findIndex((one, t) => t && Math.hypot(one[0] - way[t - 1][0], one[2] - way[t - 1][2]) > 0.05) / 20);
        console.log(`${style.padEnd(8)}first step after ${(starts.reduce((a, b) => a + b, 0) / starts.length).toFixed(2)} s; stood ${(sum.halts / list.length).toFixed(2)} times a walk, ${(sum.stood / list.length).toFixed(2)} s; turned ${(list.reduce((all, { path: way }) => all + way.reduce((by, one, t) => t ? by + Math.abs(one[3] - way[t - 1][3]) : 0, 0), 0) / sum.blocks * 100).toFixed(0)} degrees in 100 blocks`);
    }
    console.log(`did not arrive / hurt: ${styles.map(style => `${style} ${lost(style)} / ${hurt(style)}`).join(', ')} of ${rows.length / styles.length}`);
    if (planned.length) console.log(`left to the walker: ${styles.map(style => `${style} ${left(style)}`).join(', ')}`);
    if (planned.length) console.log(`planning: ${middle(planned.map(one => one.ms)).toFixed(1)} ms a tick, worst ${Math.max(...planned.map(one => one.worst_ms)).toFixed(0)}`, JSON.stringify(variants));
}

if (!isMainThread && workerData?.natural) parentPort.on('message', ([i, job]) => { run(job).then(row => parentPort.postMessage([i, row]), error => { throw error; }); });
else if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exitCode = 1; });
