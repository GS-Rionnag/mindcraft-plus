// The one to beat at corners: sprints without jumping, as a good player would take a corner. It looks round a corner before
// it gets there, presses the key to the inside, and turns against its own drift. A person wrote its shape; how much of each
// is tuned on the practice corners only.
//
// node lab/movement/sprinter.js       tunes it, writes sprinter.json

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { CORNERS, build } from './courses.js';
import { handed, shifted } from './distil.js';
import { random } from './learn.js';
import { LIMITS } from './limits.js';
import { KEYS } from './physics.js';
import { play } from './play.js';
import { Fingers, Wrist } from './tape.js';
import { Way } from './way.js';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sprinter.json');
const SETTINGS = {
    early: [0, 14], // ticks before a corner at which it begins to look round it
    round: [0, 1.6], // how far round it looks when it is there: 1 is along the way after it
    against: [0, 1.5], // how much it turns against sideways drift
    room: [0, 0.3], // blocks it stays away from the corner, more than it has to
    inside: [0, 90], // presses the key to the inside while the way it goes is off by more degrees than this
    slant: [0, 1], // over a half: runs slanted on straights, with a side key and the view turned, which is 2% faster
    passed: [0.05, 0.8], // blocks from a corner at which it is behind
};
const NAMES = Object.keys(SETTINGS);

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const towards = (from, to) => Math.atan2(-(to.x - from.x), to.z - from.z) * 180 / Math.PI;

export class Sprinter {
    constructor(course, settings, { delay = LIMITS.reaction_ticks, limits = LIMITS } = {}) {
        Object.assign(this, { settings, delay });
        this.way = new Way(course, settings.room);
        this.free = new Way(course);
        this.fingers = new Fingers(limits);
        this.wrist = new Wrist(course.start.yaw);
        this.seen = [];
        this.looked = [];
    }

    act(t, { x, z }) {
        const { settings, way, wrist, seen, looked } = this;
        seen.push({ x, z });
        looked.push(wrist.yaw);
        // where it must be by now, as in rule.js
        const last = Math.max(0, seen.length - 1 - this.delay), before = Math.max(0, last - 2), ticks = Math.max(1, last - before);
        let vx = (seen[last].x - seen[before].x) / ticks, vz = (seen[last].z - seen[before].z) / ticks;
        let here = seen[last];
        for (let i = last + 1; i < looked.length; i++) {
            const angle = looked[i] * Math.PI / 180;
            vx = vx * 0.546 - Math.sin(angle) * 0.1274;
            vz = vz * 0.546 + Math.cos(angle) * 0.1274;
            const next = { x: here.x + vx, z: here.z + vz };
            if (!this.free.clear(here, next)) break;
            here = next;
        }
        let to = way.next(here);
        if (Math.hypot(to.x - here.x, to.z - here.z) < settings.passed) to = way.following(to) ?? to;
        const after = way.following(to), first = towards(here, to);
        const speed = Math.hypot(vx, vz), away = Math.hypot(to.x - here.x, to.z - here.z) / Math.max(speed, 0.15);
        const bend = after ? wrap(towards(to, after) - first) : 0;
        let heading = first;
        if (settings.early > 0 && away < settings.early) heading += bend * settings.round * (1 - away / settings.early);
        const goes = speed > 0.05 ? Math.atan2(-vx, vz) * 180 / Math.PI : heading;
        const off = wrap(heading - goes);
        let keys = KEYS.forward | KEYS.sprint, look = heading + off * settings.against;
        if (Math.abs(off) > settings.inside) keys |= off > 0 ? KEYS.right : KEYS.left;
        else if (settings.slant > 0.5) {
            keys |= KEYS.right;
            look -= 45;
        }
        return { keys: this.fingers.tick(keys), mouse: wrist.tick(wrist.yaw + wrap(look - wrist.yaw)) };
    }
}

export const readSprinter = () => existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : null;

export function trySprinter(course, way, settings, each, hands = {}) {
    const sprinter = new Sprinter(course, settings, hands);
    return play(course, way, Math.ceil(way.left(course.start) / 0.14) + 40, handed((t, player) => sprinter.act(t, player), hands, sprinter.wrist), each);
}

function tune(seed) {
    const chance = random(seed);
    const courses = Object.keys(CORNERS).flatMap(name => {
        const course = build(name), way = new Way(course), fair = way.left(course.start) / 0.28;
        return Array.from({ length: 6 }, () => ({ course: shifted(course, chance), way, fair }));
    });
    const rate = (settings) => courses.reduce((sum, { course, way, fair }) => {
        const { arrived, score } = trySprinter(course, way, settings);
        return sum + score / fair + (arrived ? 0 : 6);
    }, 0) / courses.length;
    const normal = () => Math.sqrt(-2 * Math.log(1 - chance())) * Math.cos(2 * Math.PI * chance());
    let middle = NAMES.map(name => (SETTINGS[name][0] + SETTINGS[name][1]) / 2), width = NAMES.map(name => (SETTINGS[name][1] - SETTINGS[name][0]) / 2), best = null;
    for (let round = 0; round < 35; round++) {
        const tried = Array.from({ length: 40 }, () => {
            const values = NAMES.map((name, i) => Math.min(SETTINGS[name][1], Math.max(SETTINGS[name][0], middle[i] + width[i] * normal())));
            const settings = Object.fromEntries(NAMES.map((name, i) => [name, Math.round(values[i] * 1000) / 1000]));
            return { settings, values, rating: rate(settings) };
        }).sort((a, b) => a.rating - b.rating);
        if (!best || tried[0].rating < best.rating) best = tried[0];
        const good = tried.slice(0, 10);
        const mean = NAMES.map((_, i) => good.reduce((sum, { values }) => sum + values[i], 0) / good.length);
        const spread = NAMES.map((_, i) => Math.sqrt(good.reduce((sum, { values }) => sum + (values[i] - mean[i]) ** 2, 0) / good.length));
        middle = middle.map((value, i) => 0.3 * value + 0.7 * mean[i]);
        width = width.map((value, i) => 0.3 * value + 0.7 * spread[i]);
    }
    return best;
}

async function main() {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
    const found = await Promise.all([1, 2, 3, 4, 5, 6].map(seed => new Promise((resolve, reject) => {
        const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { sprinter: seed } });
        worker.once('message', resolve);
        worker.once('error', reject);
    })));
    found.sort((a, b) => a.rating - b.rating);
    console.log('rating on practice', found.map(one => one.rating.toFixed(3)).join(' '), JSON.stringify(found[0].settings));
    writeFileSync(FILE, JSON.stringify(found[0].settings) + '\n');
    let sum = 0;
    for (const name of Object.keys(CORNERS)) {
        const course = build(name), way = new Way(course), chance = random(4242);
        const runs = Array.from({ length: 20 }, () => trySprinter(shifted(course, chance), way, found[0].settings)), times = runs.filter(run => run.arrived).map(run => run.ticks / 20).sort((a, b) => a - b);
        sum += times[10];
        console.log(name.padEnd(12), times[10]?.toFixed(2), `${times.length}/20`);
    }
    console.log('together', sum.toFixed(2));
}

if (!isMainThread && workerData?.sprinter) parentPort.postMessage(tune(workerData.sprinter));
else if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exitCode = 1; });
