// How often digging is clearly quicker than walking round, on natural ground that is known all over (src/body/works), and what
// the plans look like. Digging has to stay rare: many jobs here mean that a price or a rule is wrong.
//
// node lab/movement/works.js                   walks of 12 to 32 blocks on all pieces of ground, by hand and with iron tools
//     --long       of 45 to 70 blocks           --each 102   walks on each piece       --list   says each job
//     --sight      8 walks on each piece with only what is seen on the way: how often it thinks about digging, and how long
//     --only 11-1  pieces whose name begins like this. LAB_THREADS=8 for more at once

import process from 'node:process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { GROUND } from '../../src/body/calm/ground_way.js';
import { CalmPlanner } from '../../src/body/calm/calm_planner.js';
import { kindOf } from '../../src/body/calm/kinds.js';
import { GENTLE, LIMITS } from '../../src/body/calm/limits.js';
import { UNKNOWN } from '../../src/body/calm/physics.js';
import { check } from '../../src/body/works/check.js';
import { footFirst, straightTicks } from '../../src/body/works/gate.js';
import { PRICES, priceTable } from '../../src/body/works/prices.js';
import { WorksWay, knownBlocks } from '../../src/body/works/search.js';
import { stuffOf } from '../../src/body/works/may_dig.js';
import { random } from './learn.js';
import { LabBody } from './natural.js';
import { spread } from './person.js';
import { surveyed, walk } from './terrain.js';
import { RESULTS } from './train.js';

const option = (name, other) => { const at = process.argv.indexOf(name); return at < 0 ? other : Number(process.argv[at + 1]); };
const HOTBARS = { hand: [], iron: ['iron_pickaxe', 'iron_shovel', 'iron_axe'] };

/** All that a piece of ground is, as the search wants it. */
export function known(terrain) {
    const { width, height, length, cells } = terrain.blocks, kinds = terrain.shown.map(({ seen }) => stuffOf(seen));
    const blocks = knownBlocks({ width, height, length }, cells, Uint8Array.from(terrain.cells, id => kinds[id]));
    blocks.icy = terrain.blocks.icy;
    return blocks;
}

export function shortWalks(terrain, seed, count, [least, most]) {
    const chance = random(seed), { width, length } = terrain.blocks, walks = [];
    for (let i = 0; i < 5000 && walks.length < count; i++) {
        const [x1, z1, x2, z2] = [width, length, width, length].map(size => 4 + Math.floor(chance() * (size - 8))), far = Math.hypot(x2 - x1, z2 - z1);
        const one = far >= least && far <= most && walk(terrain, [x1, z1], [x2, z2]);
        if (one) walks.push(one);
    }
    return walks;
}

/** Where it is on its way on foot after so many ticks. The table for walking has to be the last that was worked out. */
function further(way, start, ticks) {
    let node = way.standsOn(start), left = ticks * PRICES.pace, at = { ...start, y: node.y };
    while (left > 0 && node.next.to && node.next.to !== way.end && !node.next.to.unknown) {
        const { to } = node.next, far = Math.hypot(to.x - at.x, to.z - at.z), steps = Math.ceil(Math.min(far, left) / 0.2), part = Math.min(1, left / far) / steps, [dx, dz] = [to.x - at.x, to.z - at.z];
        for (let i = 0; i < steps; i++) {
            const [x, z] = [at.x + dx * part, at.z + dz * part], floor = way._step(Math.floor(x), Math.floor(z), at.y);
            at = { x, y: floor?.y ?? at.y, z };
        }
        left -= far;
        if (left > 0) [node, at] = [to, { x: to.x, y: to.y, z: to.z }];
    }
    return at;
}

/** All walks on one piece of ground. */
function walksOn({ name, each, range }) {
    const terrain = surveyed(name), blocks = known(terrain), rows = [];
    for (const { start, goal } of shortWalks(terrain, 1, each, range)) for (const [tools, hotbar] of Object.entries(HOTBARS)) {
        const began = performance.now(), way = new WorksWay(blocks, goal, { ...GROUND, table: priceTable(hotbar), idle: true }), { foot, open } = footFirst(way, start, goal), gate_ms = performance.now() - began;
        way.again(start);
        const ms = performance.now() - began, best = way.best(start), { entries } = way, around = foot?.ticks ?? null, straight = straightTicks(start, goal);
        const row = { name, tools, start, goal, ms, gate_ms, open, entries, best, around, straight, wrong: best && check(blocks.stuffAt, best.jobs) };
        // meanwhile it has walked on, after waiting so many ticks for the answer
        if (best?.jobs.length) row.late = Object.fromEntries([0, 5].map(waits => {
            const thought = Math.ceil(ms / 50), walked = around === null ? 0 : Math.max(0, thought - waits);
            way.again(start, false);
            const at = further(way, start, walked);
            way.again(at);
            const then = way.best(at), spent = (around === null ? thought : Math.min(waits, thought) + walked) + (then?.ticks ?? Infinity);
            return [waits, { digs: !!then?.jobs.length, lost: spent - best.ticks }];
        }));
        rows.push(row);
    }
    return rows;
}

/** The same walks with only what is seen on the way: how often it thinks about digging, how long that takes, and what it would dig. */
function walksBySight({ name, each, range }) {
    const terrain = surveyed(name), rows = [];
    for (const { start, goal } of shortWalks(terrain, 1, each, range)) {
        const body = new LabBody(terrain, start), planner = new CalmPlanner(terrain.unknown(), { start, goal }, { view: GENTLE });
        body.stop();
        body.trace_news = body.news.map(([, ...seen]) => seen);
        const push = body.news.push.bind(body.news);
        body.news.push = (one) => {
            body.trace_news.push(one.slice(1));
            return push(one);
        };
        const { width, height, length } = terrain.blocks, size = width * height * length;
        const blocks = knownBlocks({ width, height, length }, new Uint8Array(size).fill(UNKNOWN), new Uint8Array(size)), asks = [];
        const ways = Object.entries(HOTBARS).map(([tools, hotbar]) => [tools, new WorksWay(blocks, goal, { ...GROUND, table: priceTable(hotbar), idle: true })]);
        let state = { ...start }, taken = 0, t = 0, arrived = false;
        for (; t < 400 && !body.wet && !arrived; t++) {
            while (body.news.length && body.news[0][0] <= t - planner.delay) planner.learn(...body.news.shift().slice(1));
            for (; taken < body.trace_news.length; taken++) {
                const [types, cells] = body.trace_news[taken], kinds = types.map(kindOf), stuffs = types.map(stuffOf);
                for (let i = 0; i < cells.length; i += 4) {
                    const [x, y, z] = cells.slice(i + 1, i + 4), at = (y * length + z) * width + x;
                    if (x < 0 || y < 0 || z < 0 || x >= width || y >= height || z >= length || blocks.cells[at] === kinds[cells[i]] && blocks.stuff[at] === stuffs[cells[i]]) continue;
                    [blocks.cells[at], blocks.stuff[at]] = [kinds[cells[i]], stuffs[cells[i]]];
                    for (const [, way] of ways) way.changed(x, z);
                }
            }
            if (t % 10 === 9) for (const [tools, way] of ways) {
                const began = performance.now();
                const { open } = footFirst(way, state, goal), jobs = open && way.again(state) ? way.best(state)?.jobs ?? [] : [];
                asks.push({ tools, t, open, ms: performance.now() - began, jobs });
            }
            const { keys, mouse, down } = planner.act(t, state);
            body.planned = { keys, yaw: body.yaw + mouse * LIMITS.degrees_per_step, pitch: body.pitch + down * LIMITS.degrees_per_step };
            body.tick();
            state = { x: body.me.x, y: body.me.y, z: body.me.z, yaw: body.me.yaw, pitch: body.pitch };
            arrived = Math.hypot(state.x - goal.x, state.z - goal.z) < 1 && Math.abs(state.y - goal.y) < 1.3;
        }
        rows.push({ name, start, goal, ticks: t, arrived, asks });
    }
    return rows;
}

const part = (list, of) => list.toSorted((a, b) => a - b)[Math.floor(list.length * of)] ?? 0;

function reportSight(rows) {
    for (const tools of Object.keys(HOTBARS)) {
        const asks = rows.map(row => row.asks.filter(ask => ask.tools === tools)), all = asks.flat(), ms = all.filter(({ open }) => open).map(one => one.ms);
        console.log(`${tools}, by sight: ${rows.length} walks (${rows.filter(({ arrived }) => arrived).length} arrived), the gate opened in ${asks.filter(list => list.some(({ open }) => open)).length} of them, ` +
            `at ${ms.length} of ${all.length} questions. In ${asks.filter(list => list.some(({ jobs }) => jobs.length)).length} walks a job was the answer at some time. ` +
            `An answer behind the gate took ${part(ms, 0.5).toFixed(0)} ms in the middle, 95 of 100 within ${part(ms, 0.95).toFixed(0)}`);
        if (process.argv.includes('--list')) for (const [i, list] of asks.entries()) {
            const first = list.find(({ jobs }) => jobs.length);
            if (first) console.log(' ', rows[i].name, JSON.stringify(rows[i].start), '->', JSON.stringify(rows[i].goal), 'at tick', first.t, `in ${list.filter(({ jobs }) => jobs.length).length} answers`, JSON.stringify(first.jobs));
        }
    }
}

async function main() {
    const long = process.argv.includes('--long'), only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : '';
    const names = readdirSync(path.join(RESULTS, 'ground')).map(file => file.replace('.json.gz', '')).filter(name => name.startsWith(only));
    const sight = process.argv.includes('--sight'), jobs = names.map(name => ({ name, sight, each: option('--each', sight ? 8 : long ? 4 : 102), range: long ? [45, 70] : [12, 32] }));
    const rows = (await spread(jobs, fileURLToPath(import.meta.url), 'works')).flat();
    if (sight) return reportSight(rows);
    for (const tools of Object.keys(HOTBARS)) {
        const mine = rows.filter(row => row.tools === tools), dug = mine.filter(({ best }) => best?.jobs.length);
        for (const { name, start, goal, best, around, wrong } of dug) if (wrong || process.argv.includes('--list'))
            console.log(name, tools, JSON.stringify(start), '->', JSON.stringify(goal), Math.round(best.ticks), 'round', around && Math.round(around), JSON.stringify(best.jobs.map(job => ({ ...job, ticks: Math.round(job.ticks) }))), wrong ?? '');
        console.log(`${tools}: ${mine.length} walks, digging clearly quicker ${dug.filter(({ around }) => around !== null).length} times, no way on foot ${mine.filter(({ around }) => around === null).length}, ` +
            `of these digging solves ${dug.filter(({ around }) => around === null).length}, plans that the check refuses ${mine.filter(({ wrong }) => wrong).length}`);
    }
    const times = rows.map(({ ms }) => ms), gate = rows.map(({ gate_ms }) => gate_ms), dug = rows.filter(({ best }) => best?.jobs.length);
    console.log(`the gate is open for ${rows.filter(({ open }) => open).length} of ${rows.length}, and for ${dug.filter(({ open }) => open).length} of the ${dug.length} where digging would be quicker`);
    for (const waits of [0, 5]) {
        const lost = dug.map(({ late }) => Math.round(late[waits].lost));
        console.log(`waiting up to ${waits} ticks for the answer: digging is still the way for ${dug.filter(({ late }) => late[waits].digs).length} of them, ticks lost by then ${lost.join(' ')}`);
    }
    console.log(`way on foot against the straight line, where digging is quicker: ${dug.map(({ around, straight }) => around ? (around / straight).toFixed(1) : 'none').join(' ')}`);
    console.log(`the gate: middle ${part(gate, 0.5).toFixed(1)} ms, 95 of 100 within ${part(gate, 0.95).toFixed(1)}. With the table: middle ${part(times, 0.5).toFixed(0)}, 95 of 100 within ${part(times, 0.95).toFixed(0)}, floors gone over at most ${Math.max(...rows.map(({ entries }) => entries))}`);
}

if (!isMainThread && workerData?.works) parentPort.on('message', ([i, job]) => parentPort.postMessage([i, job.sight ? walksBySight(job) : walksOn(job)]));
else if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exitCode = 1; });
