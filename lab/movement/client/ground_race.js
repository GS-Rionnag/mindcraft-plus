// Races over ground with a roof that is not in sight at the start, in the real client. The walker of the movement branch
// plays as the bot does, and the planner knows only what the mod reports as seen. Both look with their own eyes.
//
// node C:/Users/giris/.orca/bots/mindcraft/skills/client-slot/client-slot.mjs -- node lab/movement/client/ground_race.js [--times 2] [--film out.mp4] 1 2
//     the tunnels, by their seed: 1 to 8 practice, 21 to 28 kept apart
// ... ground_race.js 11-1 11-2
//     the first walk over each of these pieces of natural ground, in the world they were copied from (survey.js)

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { travel } from '../../../src/body/skills/travel.js';
import { ClientBody } from '../../../src/body/client_body.js';
import { sleep } from '../../../tests/client/lib/checks.js';
import { driver, server } from '../../../tests/client/lib/game.js';
import { GroundPlanner, groundCourses } from '../natural.js';
import { LIMITS } from '../limits.js';
import { HELD_OUT, surveyed, tunnel } from '../terrain.js';
import { RESULTS } from '../train.js';
import { sideBySide } from './film.js';
import { Client, step } from './real.js';

const LONGEST = 900, LOW = { x: 0, y: -60, z: 0 };
// every run has a copy of its own, further off than the eyes reach: what was seen in the run before is of no use
const APART = 112;

/** Puts a made piece of ground in the flat world. */
async function put(terrain, first, copies) {
    const { width, height, length } = terrain.blocks, cells = terrain.cells.slice(), at = (x, y, z) => (y * length + z) * width + x;
    await server(`forceload add ${first} 0 ${first + copies * APART} ${length}`);
    await sleep(1500);
    for (let y = 0; y < height; y += 8) await server(`fill ${first} ${y + LOW.y} 0 ${first + width - 1} ${y + LOW.y + 7} ${length - 1} air`);
    for (let y = 0; y < height; y++) for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) {
        const id = cells[at(x, y, z)], { name } = terrain.kind(x, y, z).seen;
        if (name === 'air' || !id) continue;
        const same = (x1, x2, z2, y2) => { for (let i = x1; i <= x2; i++) if (cells[at(i, y2, z2)] !== id) return false; return true; };
        let x2 = x, z2 = z, y2 = y;
        while (x2 + 1 < width && same(x2 + 1, x2 + 1, z, y)) x2++;
        while (z2 + 1 < length && same(x, x2, z2 + 1, y)) z2++;
        const layer = (j) => { for (let k = z; k <= z2; k++) if (!same(x, x2, k, j)) return false; return true; };
        while (y2 + 1 < height && (x2 - x + 1) * (z2 - z + 1) * (y2 - y + 2) < 32768 && layer(y2 + 1)) y2++;
        for (let j = y; j <= y2; j++) for (let k = z; k <= z2; k++) for (let i = x; i <= x2; i++) cells[at(i, j, k)] = 0;
        await server(`fill ${x + first} ${y + LOW.y} ${z} ${x2 + first} ${y2 + LOW.y} ${z2} ${name.endsWith('_leaves') ? `${name}[persistent=true]` : name}`);
    }
    for (let copy = 1; copy < copies; copy++) for (let y = 0; y < height; y += 8) await server(`clone ${first} ${y + LOW.y} 0 ${first + width - 1} ${y + LOW.y + 7} ${length - 1} ${first + copy * APART} ${y + LOW.y} 0`);
    await sleep(1000);
}

const near = (goal, { x, y, z }) => Math.hypot(x - goal.x, z - goal.z) < 1 && Math.abs(y - goal.y) < 1.3;

async function walker(client, body, { goal }) {
    let left = LONGEST;
    const ctx = { body, check() {}, nextState: () => left-- < 0 ? Promise.reject(new Error('too long')) : body.nextState() };
    const to = { x: goal.x + client.low.x, y: goal.y + client.low.y, z: goal.z + client.low.z, radius: 0.6 };
    let reason = null;
    try {
        reason = await travel(ctx, () => to);
    } catch (error) {
        reason = error.message;
    }
    await body.hold([]);
    return reason;
}

async function planner(client, news, terrain, one, seed) {
    const mind = new GroundPlanner(terrain.unknown(), one, { seed }), slow = [];
    const learn = () => { for (const { types, cells } of news.splice(0)) mind.learn(types, cells, client.low); };
    let pitch = 0, sent = 0;
    await new Promise((resolve, reject) => {
        let t = 0;
        client.on_state = state => {
            learn();
            const here = { ...state, x: state.x - client.low.x, y: state.y - client.low.y, z: state.z - client.low.z };
            const over = t >= LONGEST || near(one.goal, here) || !state.bot;
            const began = performance.now();
            const now = over ? null : mind.act(t++, here);
            slow.push(performance.now() - began);
            if (over) client.on_state = null;
            // the mouse goes up and down in the same steps as it turns
            const down = Math.round((mind.pitch - pitch) / LIMITS.degrees_per_step);
            pitch += down * LIMITS.degrees_per_step;
            sent++;
            client.link.ask('play', { instead: true, steps: [now ? { ...step(now.keys, now.mouse), down } : step(0)] }).then(() => { if (over) resolve(); }, reject);
        };
    });
    slow.sort((a, b) => a - b);
    return `${sent} ticks, planning ${slow[slow.length >> 1].toFixed(1)} ms, worst ${slow.at(-1).toFixed(0)}`;
}

async function run(client, news, terrain, one, { course, style, time }, film) {
    await client.toStart();
    await sleep(600);
    await driver('record', { on: true });
    if (film) await client.film(`lab-${style}-`);
    const reason = style === 'walker' ? await walker(client, client.body, one) : await planner(client, news, terrain, one, time + 1);
    const ticks = await client.stopRecord();
    if (film) await client.film(null);
    const from = Math.max(0, ticks.findIndex(tick => tick.keys)), end = ticks.findIndex(tick => near(one.goal, tick));
    const way = ticks.slice(from, end < 0 ? ticks.length : end + 1);
    const row = {
        course, style, time, arrived: end >= 0, ticks: way.length, hits: way.filter(tick => tick.hit_ceiling).length, hurt: Math.max(...way.map(tick => way[0].health - tick.health)),
        path: way.map(tick => [tick.x, tick.y, tick.z, tick.yaw, tick.keys].map(v => Math.round(v * 100) / 100)), reason,
    };
    console.log(`${course} ${style.padEnd(7)} ${row.arrived ? `${(row.ticks / 20).toFixed(2)} s` : 'FAILED'}, ceiling hits ${row.hits}, hurt ${row.hurt}, ${reason}`);
    return row;
}

/** Over natural ground. Every run has a new connection and with it an empty memory. */
async function natural(client, news, name, rows) {
    const terrain = surveyed(name), { one } = groundCourses(Number(name.split('-')[0]) === HELD_OUT).find(course => course.ground === name);
    client.low = { ...terrain.low };
    client.course = { start: one.start };
    for (const style of ['walker', 'sight']) {
        await client.toStart(); // the ground is there and quiet
        news.length = 0;
        await client.again();
        rows.push(await run(client, news, terrain, one, { course: name, style, time: 0 }));
    }
}

async function race(client, news, seed, first, times, rows, film) {
    const { terrain, walks: [one] } = tunnel({ seed });
    await put(terrain, first, times * 2);
    client.course = { start: one.start };
    for (let run_number = 0; run_number < times * 2; run_number++) {
        const style = ['walker', 'sight'][run_number % 2], time = run_number >> 1;
        client.low = { ...LOW, x: first + run_number * APART };
        news.length = 0;
        rows.push(await run(client, news, terrain, one, { course: `tunnel ${seed}`, style, time }, film));
    }
}

async function main() {
    const args = process.argv.slice(2);
    const option = (name, other) => { const at = args.indexOf(name); return at < 0 ? other : args.splice(at, 2)[1]; };
    const film = option('--film', null), times = film ? 1 : Number(option('--times', 2));
    const client = new Client(), rows = [], news = [], wild = args.filter(name => name.includes('-'));
    try {
        await client.open(wild.length ? Number(wild[0].split('-')[0]) : null, link => {
            client.body = new ClientBody(link);
            link.on('event', event => { if (event.event === 'seen') news.push(event); });
        });
        for (const name of wild) await natural(client, news, name, rows);
        if (!wild.length) for (const [i, seed] of args.map(Number).entries()) await race(client, news, seed, i * times * 2 * APART, times, rows, film);
        await sleep(film ? 3000 : 0); // the last pictures are still being written
    } finally {
        await client.close();
        writeFileSync(path.join(RESULTS, `race_ground-${args.join('_')}${film ? '-film' : ''}.json`), JSON.stringify(rows));
    }
    if (film) sideBySide([['lab-walker-', rows[0], 'BEFORE - the walker of today'], ['lab-sight-', rows[1], 'AFTER - planning by what it sees']], path.resolve(film));
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
