// Races over natural ground and through ridges with a low tunnel, in the real client. The walker of the movement branch
// plays as the bot does, and so does the calm planner, as with the setting client_walk. Both look with their own eyes.
//
// node C:/Users/giris/.orca/bots/mindcraft/skills/client-slot/client-slot.mjs -- node lab/movement/client/ground_race.js [--times 2] [--styles walker,hop,before,easy] [--film out.mp4] 1 2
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
import { about, part } from '../../../tests/client/lib/wall.js';
import { hopping } from '../hop.js';
import { LIMITS } from '../limits.js';
import { look, rates } from '../look.js';
import { getReady } from '../../../src/body/calm/calm_walk.js';
import { STYLES, groundCourses } from '../natural.js';
import { surveyed, tunnel } from '../terrain.js';
import { RESULTS } from '../train.js';
import { sideBySide } from './film.js';
import { Client, step } from './real.js';

const TITLES = { walker: 'the walker of today', hop: 'the walker with a sprint-jump', before: 'the calm planner before', easy: 'the calm planner now' };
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

/** As the bot walks: by the walker, or by the calm planner where that is chosen. @returns why it did not get there, and what the calm planner says of itself */
async function walk(client, real, { goal }, style) {
    const { walker, hop, settings, view } = STYLES[style], said = [], hear = (one) => said.push(one);
    real.calm = walker ? false : { how: { settings, view: { ...LIMITS, ...view } } };
    real.on('calm', hear);
    let left = LONGEST;
    const body = hop ? hopping(real) : real;
    const ctx = { body, check() {}, nextState: () => left-- < 0 ? Promise.reject(new Error('too long')) : body.nextState() };
    const to = { x: goal.x + client.low.x, y: goal.y + client.low.y, z: goal.z + client.low.z, radius: 0.6 };
    let reason = null;
    try {
        const end = await travel(ctx, () => to);
        reason = end && typeof end === 'object' ? end.reason : end; // Main's walker says more than the reason since e5ee2cde.
    } catch (error) {
        reason = error.message;
    }
    real.off('calm', hear);
    await body.hold([]);
    return { reason, said };
}

async function run(client, one, { course, style, time }, film) {
    part({ name: `${TITLES[style]}, walk ${time + 1}`, about: `${course.startsWith('tunnel') ? 'The bot walks over hills and through a tunnel' : 'The bot walks over natural ground it has never seen'}, by ${TITLES[style]}` });
    await client.toStart();
    await sleep(600);
    await driver('record', { on: true });
    if (film) await client.film(`lab-${style}-`);
    const { reason, said } = await walk(client, client.body, one, style);
    const ticks = await client.stopRecord();
    if (film) await client.film(null);
    const from = Math.max(0, ticks.findIndex(tick => tick.keys)), end = ticks.findIndex(tick => near(one.goal, tick));
    const way = ticks.slice(from, end < 0 ? ticks.length : end + 1);
    const row = {
        course, style, time, arrived: end >= 0, ticks: way.length, hits: way.filter(tick => tick.hit_ceiling).length, hurt: Math.max(...way.map(tick => way[0].health - tick.health)),
        path: way.map(tick => [tick.x, tick.y, tick.z, tick.yaw, tick.keys].map(v => Math.round(v * 100) / 100)), reason, said, look: look(way),
    };
    const { reversals, bursts, presses, degrees_a_minute, diagonal } = rates(row.look);
    console.log(`${course} ${style.padEnd(7)} ${row.arrived ? `${(row.ticks / 20).toFixed(2)} s` : 'FAILED'}, ceiling hits ${row.hits}, hurt ${row.hurt}, for 100 blocks ${reversals.toFixed(0)} reversals ${bursts.toFixed(0)} bursts ${presses.toFixed(0)} presses, ${degrees_a_minute.toFixed(0)} degrees a minute, diagonal ${diagonal.toFixed(0)}%, ${reason}${said.map(({ there, why, thinking }) => `, calm: ${there ? 'there' : why}${thinking ? `, ${thinking.ticks} ticks, ${thinking.late} late, ${thinking.astray} astray, ${thinking.middle.toFixed(1)} ms, worst ${thinking.worst.toFixed(0)}, ${thinking.plays} plays` : ''}`).join('')}`);
    return row;
}

/** Over natural ground. Every run has a new connection and with it an empty memory. */
async function natural(client, name, times, styles, rows, film) {
    const terrain = surveyed(name), { one } = groundCourses(Number(name.split('-')[0])).find(course => course.ground === name);
    client.low = { ...terrain.low };
    client.course = { start: one.start };
    for (let time = 0; time < times; time++) for (const style of styles) {
        await client.toStart(); // the ground is there and quiet
        await client.again();
        rows.push(await run(client, one, { course: name, style, time }, film));
    }
}

async function race(client, seed, first, times, styles, rows, film) {
    const { terrain, walks: [one] } = tunnel({ seed });
    await put(terrain, first, times * styles.length);
    client.course = { start: one.start };
    for (let run_number = 0; run_number < times * styles.length; run_number++) {
        const style = styles[run_number % styles.length], time = Math.floor(run_number / styles.length);
        client.low = { ...LOW, x: first + run_number * APART };
        rows.push(await run(client, one, { course: `tunnel ${seed}`, style, time }, film));
    }
}

async function main() {
    const args = process.argv.slice(2);
    const option = (name, other) => { const at = args.indexOf(name); return at < 0 ? other : args.splice(at, 2)[1]; };
    const film = option('--film', null), times = film ? 1 : Number(option('--times', 2)), styles = option('--styles', 'walker,easy').split(',');
    const client = new Client(), rows = [], wild = args.filter(name => name.includes('-'));
    about('Two ways to walk race over the same ground: the usual one and the calm one');
    getReady();
    try {
        await client.open(wild.length ? Number(wild[0].split('-')[0]) : null, link => {
            client.body = new ClientBody(link);
        });
        for (const name of wild) await natural(client, name, times, styles, rows, film);
        if (!wild.length) for (const [i, seed] of args.map(Number).entries()) await race(client, seed, i * times * styles.length * APART, times, styles, rows, film);
        await sleep(film ? 3000 : 0); // the last pictures are still being written
    } finally {
        await client.close();
        writeFileSync(path.join(RESULTS, `race_calm-${args.join('_')}-${styles.join('_')}${film ? '-film' : ''}.json`), JSON.stringify(rows));
    }
    if (film) sideBySide(rows.map(row => [`lab-${row.style}-`, row, TITLES[row.style]]), path.resolve(film));
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
