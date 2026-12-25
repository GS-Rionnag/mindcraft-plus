// Copies pieces of natural ground out of a world the game made, for the lab to walk on without the game. Each piece holds
// walks of about 60 blocks over dry land. Which walks is decided here, before anything has walked them.
//
// In the practice world it also plays tapes on three of the places, and compares the game with the simulator tick by tick:
// one tape that does anything at all, and one of the planner that is told every block, on its way over the place.
//
// node C:/Users/giris/.orca/bots/mindcraft/skills/client-slot/client-slot.mjs -- node lab/movement/client/survey.js 11 6
//     the seed of the world, and how many places
// ... survey.js 7-3 7-5
//     only plays the tapes, on the first walk of the races over these places that were copied before

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';
import { sleep } from '../../../tests/client/lib/checks.js';
import { driver, server, status } from '../../../tests/client/lib/game.js';
import { groundCourses, planIt } from '../natural.js';
import { ICE, touched } from '../physics.js';
import { PRACTICE, surveyed, unpacked, walksOver } from '../terrain.js';
import { RESULTS } from '../train.js';
import { anything, simulate } from './compare.js';
import { Client } from './real.js';

const SIZE = 96, LOW = 50, HIGH = 130;

/** Off this thread: the mod lets go of everything when it hears nothing for 5 seconds. */
function planned(name, one) {
    return new Promise((resolve, reject) => {
        const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { name, one } });
        worker.once('message', resolve);
        worker.once('error', reject);
    });
}

/** The same tapes in both, on a place that was just copied. */
async function prove(client, name, rows, raced = false) {
    const terrain = surveyed(name), one = raced ? groundCourses(true).concat(groundCourses(false)).find(course => course.ground === name).one : walksOver(terrain, 900, 1)[0];
    if (!one) return console.log(`${name}: no walk without water, so no tapes`);
    const course = { name, blocks: terrain.blocks, start: one.start }, tapes = [];
    for (let seed = 31; !tapes.length && seed < 90; seed++) {
        const tape = anything(seed);
        touched.bad = false;
        simulate(course, tape);
        if (!touched.bad) tapes.push(['anything', tape]);
    }
    tapes.push(['planner', await planned(name, one)]);
    client.low = { x: terrain.low.x, y: terrain.low.y, z: terrain.low.z };
    client.course = course;
    await client.toStart();
    await sleep(1500); // the first time at a place the ground may come late
    for (const [what, tape] of tapes) {
        const promised = simulate(course, tape), { played, same_keys } = await client.tape(tape);
        const apart = (list) => list.map((tick, t) => Math.hypot(tick.x - played[t].x, tick.y - played[t].y, tick.z - played[t].z));
        const own = apart(simulate(course, tape, played)), whole = apart(promised.slice(0, played.length));
        const row = { place: name, what, ticks: played.length, same_keys, own: Math.max(...own), first: own.findIndex(far => far > 0.001), worst: Math.max(...whole), on_ice: played.filter(tick => tick.on_ground && terrain.blocks.get(Math.floor(tick.x), Math.floor(tick.y - 0.5), Math.floor(tick.z)) === ICE).length, climbed: played.reduce((sum, tick, t) => sum + Math.max(0, t && tick.y - played[t - 1].y), 0), start: one.start, played, promised };
        rows.push(row);
        const at = played[Math.max(0, row.first)];
        console.log(`${name} ${what.padEnd(8)} ${row.ticks} ticks, keys ${same_keys ? 'the same' : 'DIFFER'}, up ${row.climbed.toFixed(1)} blocks, ${row.on_ice} ticks with a foot on ice, apart ${row.own.toExponential(2)} with the view as it was, ${row.worst.toExponential(2)} without${row.first < 0 ? '' : `, from tick ${row.first} at ${at.x.toFixed(2)} ${at.y.toFixed(2)} ${at.z.toFixed(2)}`}`);
    }
}

async function main() {
    const names = process.argv.slice(2).filter(name => name.includes('-'));
    const [seed, places] = names.length ? [Number(names[0].split('-')[0]), 0] : process.argv.slice(2).map(Number), tapes = seed === PRACTICE ? 3 : 0, rows = [], client = new Client();
    mkdirSync(path.join(RESULTS, 'ground'), { recursive: true });
    try {
        await client.open(seed);
        for (const name of names) await prove(client, name, rows, true);
        const spawn = await status();
        for (let i = 0, found = 0; found < places && i < places * 10; i++) {
            const angle = i * 2.4, out = 160 * Math.sqrt(i);
            const x1 = Math.round((spawn.x + out * Math.cos(angle)) / 16) * 16 - SIZE / 2, z1 = Math.round((spawn.z + out * Math.sin(angle)) / 16) * 16 - SIZE / 2;
            await server(`forceload add ${x1} ${z1} ${x1 + SIZE - 1} ${z1 + SIZE - 1}`);
            await sleep(300);
            const { types, runs } = await driver('blocks', { x1, y1: LOW, z1, x2: x1 + SIZE - 1, y2: HIGH, z2: z1 + SIZE - 1 });
            const piece = { seed, x: x1, y: LOW, z: z1, width: SIZE, height: HIGH - LOW + 1, length: SIZE, types, runs };
            const dry = walksOver(unpacked(piece), 100, 3).length;
            console.log(`place ${i} at ${x1} ${z1}: ${types.length} kinds of block, ${dry} dry walks`);
            const leave = () => server(`forceload remove ${x1} ${z1} ${x1 + SIZE - 1} ${z1 + SIZE - 1}`);
            if (dry < 3) {
                await leave();
                continue;
            }
            found++;
            writeFileSync(path.join(RESULTS, 'ground', `${seed}-${found}.json.gz`), gzipSync(JSON.stringify(piece)));
            if (found <= tapes) await prove(client, `${seed}-${found}`, rows);
            await leave();
        }
    } finally {
        await client.close();
        if (rows.length) writeFileSync(path.join(RESULTS, `compare_ground_${names.length ? names.join('_') : seed}.json`), JSON.stringify(rows));
    }
}

if (isMainThread) main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
else parentPort.postMessage(planIt(surveyed(workerData.name), workerData.one, { told: true, seed: 5 }).tape);
