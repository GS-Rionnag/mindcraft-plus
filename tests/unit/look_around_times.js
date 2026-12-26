// How the bot looks around for things in the simulation: how often it finds them, how soon, and how the head goes. No test, since it
// takes minutes, but the numbers a change is judged by.
//
// Usage: node tests/unit/look_around_times.js [--against commit] [--times 400] [--speed 270] [--part 1/4] [--out file] [chest ore tree cow]
//
// --against plays the skills of that commit, in the same simulation and the same places. --part plays each fourth place only, from
// the first on: run the parts beside each other and give their --out files to --sum.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SimBody, SimWorld } from './helpers/sim_body.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const option = (name, value) => args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : value;
const against = option('--against', null);
const times = Number(option('--times', 400));
const speed = option('--speed', null);
const [part, parts] = option('--part', '1/1').split('/').map(Number);
const out = option('--out', null);
const sum = args.includes('--sum');

const VIEW_TICKS = 8; // until a look over the whole view is done
const TICK = 0.05;
const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

/** The same numbers for the same place, whoever plays. */
function chance(seed) {
    let state = seed * 2654435761 >>> 0;
    return () => {
        state = state + 0x6D2B79F5 >>> 0;
        let t = Math.imul(state ^ state >>> 15, 1 | state);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}

/** A few walls and trunks that hide some of what is behind them, and the thing itself. */
function place(kind, seed) {
    const random = chance(seed);
    const world = new SimWorld();
    const angle = random() * 360, far = 4 + random() * (kind === 'chest' ? 18 : 28);
    const [x, z] = [Math.floor(0.5 - Math.sin(angle * Math.PI / 180) * far), Math.floor(0.5 + Math.cos(angle * Math.PI / 180) * far)];
    for (let i = 0; i < 6; i++) {
        const turn = random() * 2 * Math.PI, away = 5 + random() * 14;
        const [wx, wz] = [Math.floor(Math.sin(turn) * away), Math.floor(Math.cos(turn) * away)];
        world.fill(wx, 64, wz, wx + Math.floor(random() * 3), 64 + Math.floor(random() * 4), wz + Math.floor(random() * 3), 'stone');
    }
    const height = kind === 'ore' ? 64 + Math.floor(random() * 4) : 64;
    if (kind === 'chest') world.set(x, 64, z, 'chest');
    if (kind === 'tree') {
        world.fill(x - 1, 67, z - 1, x + 1, 68, z + 1, 'oak_leaves');
        world.fill(x, 64, z, x, 67, z, 'oak_log');
    }
    if (kind === 'ore') { // in the face of a cliff
        world.fill(x - 3, 64, z - 3, x + 3, 69, z + 3, 'stone');
        const face = Math.abs(x) > Math.abs(z) ? [x - 3 * Math.sign(x), z] : [x, z - 3 * Math.sign(z)];
        world.set(face[0], height, face[1], 'iron_ore');
    }
    const cow = { id: 7, type: 'cow', x: x + 0.5, y: 64, z: z + 0.5, height: 1.4, walks: [(random() - 0.5) * 0.12, (random() - 0.5) * 0.12] };
    for (let y = 64; y < 67; y++) world.set(0, y, 0, 'air');
    return { world, creatures: kind === 'cow' ? [cow] : [], random };
}

const TARGETS = { chest: 'chest', ore: 'iron_ore', tree: 'oak_log' };

async function play({ find, search, settle, TaskRunner }, kind, seed) {
    const { world, creatures, random } = place(kind, seed);
    const body = new SimBody(world, { view_ticks: VIEW_TICKS });
    body.creatures = creatures;
    const usual = Math.random;
    Math.random = random; // what the skills vary, too
    let found = null, from = 0, known = null;
    const look = async (ctx) => {
        from = body.trace.length;
        found = kind === 'chest' ? (await search(ctx, ['chest']))[0] ?? null : await find(ctx, kind === 'cow' ? { entity_type: 'cow' } : { block_type: TARGETS[kind] }, 64, true);
        known = body.trace.length;
        await settle(ctx);
    };
    try {
        await new TaskRunner(body, { look: { run: look } }).run('look');
    } finally {
        body.stop();
        Math.random = usual;
    }
    const trace = body.trace.slice(from - 1);
    const point = found && (found.entity ? { x: creatures[0].x, z: creatures[0].z } : found.point);
    return { kind, seed, found: !!found, ...course(trace, point), known: (known - from) * TICK };
}

/** What the head did. A thing lies past the middle when below 0: the head ran on beyond it. */
function course(trace, point) {
    const yaws = trace.reduce((list, { yaw }) => [...list, list.length ? list.at(-1) + wrap(yaw - list.at(-1)) : yaw], []);
    const steps = yaws.slice(1).map((yaw, i) => yaw - yaws[i]);
    const first = steps.findIndex(step => Math.abs(step) > 0.2), last = steps.findLastIndex(step => Math.abs(step) > 0.05);
    const end = trace.at(-1);
    const to = point && Math.atan2(end.x - point.x, point.z - end.z) * 180 / Math.PI;
    const in_view = point && Math.abs(wrap(to - trace[0].yaw)) < 51;
    if (first < 0) return { turned: 0, back: 0, rest: 0, slowed: 0, stood: 0, in_view, lies: point ? wrap(to - end.yaw) : null };
    const way = Math.sign(yaws.reduce((most, yaw) => Math.abs(yaw - yaws[0]) > Math.abs(most) ? yaw - yaws[0] : most, 0));
    // slower than a third of the speed it had, and then on in the same direction
    let top = 0, low = Infinity, slowed = 0;
    for (const step of steps.map(step => step * way)) {
        if (step > top) top = step;
        if (top > 3 && step < top / 3) low = Math.min(low, step);
        else if (low < Infinity && step > Math.max(low * 2, top / 3)) { slowed++; low = Infinity; }
    }
    const furthest = Math.max(...yaws.map(yaw => yaw * way));
    return { rest: (last + 1) * TICK, begins: first * TICK, turned: steps.reduce((all, step) => all + Math.abs(step), 0), back: furthest - yaws.at(-1) * way, slowed,
        top: top / TICK, in_view, lies: point ? wrap(to - end.yaw) * way : null };
}

async function skillsOf() {
    let folder = root;
    if (against) {
        folder = mkdtempSync(path.join(root, 'client-mod', 'against-')); // in here, for its packages
        const packed = spawnSync('git', ['archive', against, 'src', 'package.json', 'human_limits.json'], { cwd: root, maxBuffer: 1e9 });
        const tar = spawnSync('tar', ['-x'], { cwd: folder, input: packed.stdout });
        if (packed.status || tar.status) throw new Error(`Cannot get ${against}: ${packed.stderr}${tar.stderr}`);
    }
    if (speed) {
        const file = path.join(mkdtempSync(path.join(tmpdir(), 'limits-')), 'limits.json');
        const sets = JSON.parse(readFileSync(path.join(folder, 'human_limits.json'), 'utf8'));
        writeFileSync(file, JSON.stringify({ person: { ...sets.person, look_speed: Number(speed) } }));
        process.env.MINDCRAFT_LIMITS = file;
    }
    const from = async (name) => await import(pathToFileURL(path.join(folder, 'src/body', name)).href);
    const [{ find, settle }, { search }, { TaskRunner }] = [await from('skills/look.js'), await from('skills/container.js'), await from('task_runner.js')];
    return { folder, find, settle, search, TaskRunner };
}

const at = (list, part) => list.length ? list.toSorted((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * part))] : NaN;

function report(rows) {
    const share = (some, all) => `${(100 * some.length / Math.max(all.length, 1)).toFixed(1)} %`;
    console.log('| | searches | found | at rest, middle / slowest tenth | known | lies from the middle | nearer than 10° | on the side of the eyes | back over 3° | slow and on | degrees turned |\n|---|---|---|---|---|---|---|---|---|---|---|');
    const groups = [...new Set(rows.map(({ kind }) => kind))].flatMap(kind => [[`${kind}, out of view`, rows.filter(row => row.kind === kind && row.found && !row.in_view)], [`${kind}, in view`, rows.filter(row => row.kind === kind && row.found && row.in_view)]]);
    groups.push(['all, out of view', rows.filter(row => row.found && !row.in_view)]);
    for (const [name, some] of groups) {
        const each = (key) => some.map(row => row[key]);
        const same = rows.filter(row => name.startsWith('all') || row.kind === name.split(',')[0]);
        console.log(`| ${name} | ${some.length} | ${share(same.filter(row => row.found), same)} | ${at(each('rest'), 0.5).toFixed(2)} / ${at(each('rest'), 0.9).toFixed(2)} s | ${at(each('known'), 0.5).toFixed(2)} s | ${at(each('lies'), 0.5).toFixed(0)}° | ` +
            `${share(some.filter(({ lies }) => Math.abs(lies) < 10), some)} | ${share(some.filter(({ lies }) => lies > 0), some)} | ${share(some.filter(({ back }) => back > 3), some)} | ${share(some.filter(({ slowed }) => slowed), some)} | ${at(each('turned'), 0.5).toFixed(0)} |`);
    }
    const none = rows.filter(({ found }) => !found);
    if (none.length) console.log(`\nNot found: ${none.map(({ kind, seed }) => `${kind} ${seed}`).join(', ')}`);
}

async function main() {
    if (sum) {
        report(args.filter(arg => arg !== '--sum').flatMap(file => JSON.parse(readFileSync(file, 'utf8'))));
    } else {
        const kinds = args.length ? args : ['chest', 'ore', 'tree', 'cow'];
        const { folder, ...way } = await skillsOf();
        const rows = [];
        try {
            for (const kind of kinds) for (let seed = part; seed <= times; seed += parts) rows.push(await play(way, kind, seed));
        } finally {
            if (against) rmSync(folder, { recursive: true });
        }
        if (out) writeFileSync(out, JSON.stringify(rows));
        else report(rows);
    }
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
