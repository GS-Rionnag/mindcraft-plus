// A second rule, for ways with many corners. The learner fills in a table: for each situation at a corner, what the hands
// do. Every choice stands open to it alike, and it begins with a table filled at random.
//
// node lab/movement/corners.js               learns on CORNERS, writes learned_corners.json
// node lab/movement/corners.js --held-out    plays the courses kept apart. Not to be looked at while learning

import { readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { CORNERS, CORNERS_HELD_OUT, build } from './courses.js';
import { readRule, shifted, tryRule } from './distil.js';
import { random } from './learn.js';
import { LIMITS } from './limits.js';
import { KEYS } from './physics.js';
import { play } from './play.js';
import { Fingers, Wrist } from './tape.js';
import { RESULTS } from './train.js';
import { Way } from './way.js';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'learned_corners.json');
const FAR = 99, PASSED = 0.3, FLIGHT = 12;

// the situations: how many ticks away the corner is, how sharply the way bends there, and whether the feet are on the ground
const TICKS_AWAY = [3, 6, 10, 15, 22]; // and more than that
const SHARP = 50; // degrees
const SITUATIONS = (TICKS_AWAY.length + 1) * 2 * 2;

/** What there is to choose in each situation: from 0 to 1, or one of so many. */
const CHOICES = {
    jump: 2, // no, yes
    legs: 3, // forward, neither, back
    side: 3, // no key, the one towards the bend, the one away from it
    sprint: 2,
    look: null, // where to look: 0 is the corner, 1 the way after it and 1.5 past that
    room: null, // up to half a block between the body and the corner
};
const GENES = Object.keys(CHOICES);

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const towards = (from, to) => Math.atan2(-(to.x - from.x), to.z - from.z) * 180 / Math.PI;

export class CornerRule {
    constructor(course, table, way, { jumps = true, delay = LIMITS.reaction_ticks } = {}) {
        Object.assign(this, { table, way, jumps, delay });
        this.fingers = new Fingers();
        this.wrist = new Wrist(course.start.yaw);
        this.seen = [];
        this.looked = [];
        this.due = 0;
        this.press = -FAR;
        this.now = { keys: 0, mouse: 0 };
    }

    /** As in rule.js: it knows where it was 5 ticks ago, and reckons on from there. */
    act(t, { x, z }) {
        const { seen, looked, wrist, way, table } = this;
        seen.push({ x, z });
        looked.push(wrist.yaw);
        const last = Math.max(0, seen.length - 1 - this.delay), before = Math.max(0, last - 3), ticks = Math.max(1, last - before);
        const old = seen[last], vx = (old.x - seen[before].x) / ticks, vz = (old.z - seen[before].z) / ticks;
        const speed = Math.hypot(vx, vz);
        let here = { x: old.x, z: old.z };
        for (let i = last + 1; i < looked.length; i++) {
            const angle = looked[i] * Math.PI / 180;
            const next = { x: here.x + vx / 2 - Math.sin(angle) * speed / 2, z: here.z + vz / 2 + Math.cos(angle) * speed / 2 };
            if (!way.clear(here, next)) break;
            here = next;
        }

        let to = way.next(here);
        if (Math.hypot(to.x - here.x, to.z - here.z) < PASSED) to = way.next({ x: to.x, z: to.z }, PASSED);
        const after = way.next({ x: to.x, z: to.z }, PASSED);
        const first = towards(here, to), distance = Math.hypot(to.x - here.x, to.z - here.z);
        const more = Math.hypot(after.x - to.x, after.z - to.z) > PASSED;
        const bend = more ? wrap(towards(to, after) - first) : 0;
        const away = more ? distance / Math.max(speed, 0.1) : FAR;
        let zone = TICKS_AWAY.findIndex(limit => away < limit);
        if (zone < 0) zone = TICKS_AWAY.length;
        const grounded = t >= this.due;
        const row = table[(zone * 2 + (Math.abs(bend) > SHARP ? 1 : 0)) * 2 + (grounded ? 1 : 0)];

        // room is on the outside of the bend
        const side = Math.sign(bend), angle = first * Math.PI / 180;
        const aim = { x: to.x + side * Math.cos(angle) * row.room / 2, z: to.z + side * Math.sin(angle) * row.room / 2 };
        const look = towards(here, more ? aim : to) + 1.5 * row.look * bend;
        this.now.mouse = wrist.tick(wrist.yaw + wrap(look - wrist.yaw));

        if (grounded && row.jump && this.jumps) {
            this.press = t;
            this.due = t + FLIGHT;
        }
        let keys = [KEYS.forward, 0, KEYS.back][row.legs] | (row.sprint ? KEYS.sprint : 0);
        if (row.side && side) keys |= side > 0 === (row.side === 1) ? KEYS.right : KEYS.left;
        if (t < this.press + LIMITS.min_press_ticks) keys |= KEYS.jump;
        this.now.keys = this.fingers.tick(keys);
        return this.now;
    }
}

export function tryCorners(course, way, table, jumps, each) {
    const rule = new CornerRule(course, table, way, { jumps });
    return play(course, way, Math.ceil(way.left(course.start) / 0.14) + 40, (t, player) => rule.act(t, player), each);
}

const POPULATION = 40, STARTS = 2;

function learnTable({ seed, jumps, seconds }) {
    const chance = random(seed);
    const courses = Object.keys(CORNERS).flatMap(name => {
        const course = build(name), way = new Way(course), fair = way.left(course.start) / 0.28;
        return Array.from({ length: STARTS }, () => ({ course: shifted(course, chance), way, fair }));
    });
    const gene = (name) => CHOICES[name] ? Math.floor(chance() * CHOICES[name]) : chance();
    const anything = () => Array.from({ length: SITUATIONS }, () => Object.fromEntries(GENES.map(name => [name, gene(name)])));
    const rate = (table) => {
        let sum = 0;
        for (const { course, way, fair } of courses) {
            const { arrived, score } = tryCorners(course, way, table, jumps);
            sum += score / fair + (arrived ? 0 : 6);
        }
        return { table, rating: sum / courses.length };
    };
    const curve = [];
    let best = null, tries = 0;
    const count = (one) => {
        tries++;
        if (!best || one.rating < best.rating) {
            best = one;
            curve.push([tries, one.rating]);
        }
        return one;
    };
    const group = Array.from({ length: POPULATION }, () => count(rate(anything())));
    const pick = () => {
        const [a, b] = [group[Math.floor(chance() * POPULATION)], group[Math.floor(chance() * POPULATION)]];
        return a.rating < b.rating ? a : b;
    };
    for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
        const [a, b] = [pick(), pick()], mixed = chance() < 0.4;
        const table = a.table.map((row, i) => ({ ...(mixed && chance() < 0.5 ? b.table[i] : row) }));
        for (let i = 0, times = 1 + Math.floor(chance() * 4); i < times; i++) {
            const row = table[Math.floor(chance() * SITUATIONS)], name = GENES[Math.floor(chance() * GENES.length)];
            row[name] = CHOICES[name] || chance() < 0.3 ? gene(name) : Math.min(1, Math.max(0, row[name] + (chance() - 0.5) * 0.3));
        }
        const child = count(rate(table)), other = Math.floor(chance() * POPULATION);
        if (group[other] !== best && child.rating <= group[other].rating) group[other] = child;
    }
    return { seed, jumps, rating: best.rating, table: best.table, curve, tries };
}

function inThread(job) {
    return new Promise((resolve, reject) => {
        const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { corners: job } });
        worker.once('message', resolve);
        worker.once('error', reject);
    });
}

function compare(set, courses) {
    const { jumping, plain } = JSON.parse(readFileSync(FILE, 'utf8')), { beats, settings } = readRule(), rows = [];
    const ways = {
        'plain sprint': (course, way) => tryRule(course, way, settings.plain, beats, 'plain'),
        'table, no jumps': (course, way) => tryCorners(course, way, plain, false),
        'first rule': (course, way) => tryRule(course, way, settings.learned, beats, 'learned'),
        'table': (course, way) => tryCorners(course, way, jumping, true),
    };
    console.log(`\n${set}: seconds to the goal, middle of 20 starts (slowest), and how many arrived\n${' '.repeat(14)}${Object.keys(ways).map(name => name.padStart(24)).join('')}`);
    for (const name of Object.keys(courses)) {
        const course = build(name), way = new Way(course);
        const line = Object.entries(ways).map(([style, run]) => {
            const chance = random(4242), runs = Array.from({ length: 20 }, () => run(shifted(course, chance), way));
            const times = runs.filter(one => one.arrived).map(one => one.ticks / 20).sort((a, b) => a - b);
            rows.push({ course: name, style, runs });
            return `${times.length ? `${times[Math.floor(times.length / 2)].toFixed(2)} (${times.at(-1).toFixed(2)})` : '-'} ${times.length}/20`.padStart(24);
        });
        console.log(`${name.padEnd(14)}${line.join('')}`);
    }
    return rows;
}

async function main() {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
    if (process.argv.includes('--held-out')) {
        writeFileSync(path.join(RESULTS, 'corners_held_out.json'), JSON.stringify(compare('held out', CORNERS_HELD_OUT)));
        return;
    }
    const seconds = Number(process.argv[2] ?? 60);
    const found = await Promise.all([1, 2, 3].flatMap(seed => [true, false].map(jumps => inThread({ seed, jumps, seconds }))));
    const best = (jumps) => found.filter(one => one.jumps === jumps).sort((a, b) => a.rating - b.rating);
    for (const jumps of [true, false]) console.log(jumps ? 'may jump:' : 'may not: ', best(jumps).map(one => `${one.rating.toFixed(3)} (${one.tries} tries)`).join('  '));
    const short = (table) => table.map(row => Object.fromEntries(Object.entries(row).map(([name, value]) => [name, Math.round(value * 1000) / 1000])));
    writeFileSync(FILE, JSON.stringify({ jumping: short(best(true)[0].table), plain: short(best(false)[0].table) }) + '\n');
    writeFileSync(path.join(RESULTS, 'corners_learned.json'), JSON.stringify(found));
    writeFileSync(path.join(RESULTS, 'corners_practice.json'), JSON.stringify(compare('practice', CORNERS)));
}

if (!isMainThread && workerData?.corners) parentPort.postMessage(learnTable(workerData.corners));
else if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exitCode = 1; });
