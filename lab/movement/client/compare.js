// Plays the same tapes in the real client and in the simulator, and reports how far apart the player is after each tick.
//
// node C:/Users/giris/.orca/bots/mindcraft/skills/client-slot/client-slot.mjs -- node lab/movement/client/compare.js [times]

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { FLOOR, build } from '../courses.js';
import { random } from '../learn.js';
import { Blocks, FULL, KEYS, Player, SLAB } from '../physics.js';
import { RESULTS } from '../train.js';
import { legal } from '../tape.js';
import { LIMITS } from '../limits.js';
import { Client } from './real.js';

const TICKS = 160;

/** A walled yard with something of everything: slabs, blocks, posts, low roofs of two sorts, and holes to sneak along. */
export function yard() {
    const blocks = new Blocks(15, 14, 15), chance = random(7);
    blocks.fill(0, FLOOR - 2, 0, 14, FLOOR - 1, 14, FULL);
    for (const [x1, z1, x2, z2] of [[0, 0, 14, 0], [0, 14, 14, 14], [0, 0, 0, 14], [14, 0, 14, 14]]) blocks.fill(x1, FLOOR, z1, x2, FLOOR + 4, z2, FULL);
    for (let i = 0; i < 34; i++) {
        const x = 1 + Math.floor(chance() * 13), z = 1 + Math.floor(chance() * 13), what = i % 5;
        if (Math.abs(x - 7) < 2 && Math.abs(z - 7) < 2) continue;
        if (what === 0) blocks.set(x, FLOOR, z, SLAB);
        else if (what === 1) blocks.set(x, FLOOR, z, FULL);
        else if (what === 2) blocks.fill(x, FLOOR, z, x, FLOOR + 1, z, FULL);
        else if (what === 3) blocks.set(x, FLOOR - 1, z, 0);
        else blocks.fill(x, FLOOR + 2 + i % 2, z, Math.min(13, x + 2), FLOOR + 2 + i % 2, Math.min(13, z + 2), FULL);
    }
    return { name: 'yard', blocks, start: { x: 7.5, z: 7.5, yaw: 0 } };
}

/** Hands that do anything at all. */
export function anything(seed) {
    const chance = random(seed), keys = new Uint8Array(TICKS), yaw = new Float32Array(TICKS);
    const often = { forward: 0.75, back: 0.12, left: 0.2, right: 0.2, jump: 0.35, sprint: 0.6, sneak: 0.12 };
    for (const [name, share] of Object.entries(often)) for (let t = 1; t < TICKS;) {
        const length = 2 + Math.floor(chance() * 14), down = chance() < share;
        for (const end = t + length; t < end && t < TICKS; t++) if (down) keys[t] |= KEYS[name];
    }
    keys[1] |= KEYS.forward;
    for (let t = 0, wish = 0; t < TICKS; t++) {
        if (chance() < 0.08) wish += (chance() - 0.5) * 240;
        yaw[t] = wish;
    }
    return legal(keys, yaw, 0);
}

/** @param {Array<{yaw: number}>} [seen] - when given, the view is what it really was in each tick, and the mouse is not used */
export function simulate(course, { keys, mouse }, seen) {
    const player = new Player(course.blocks, { y: FLOOR, ...course.start });
    return Array.from(keys, (bits, t) => {
        if (seen) player.yaw = seen[t].yaw;
        player.tick(bits, seen ? 0 : mouse[t] * LIMITS.degrees_per_step);
        const { x, y, z, yaw, on_ground, sprinting, hit_ceiling } = player;
        return { x, y, z, yaw, on_ground, sprinting, hit_ceiling };
    });
}

async function main() {
    const times = Number(process.argv[2] ?? 2);
    const free = JSON.parse(readFileSync(path.join(RESULTS, 'free.json'), 'utf8'));
    const jobs = [{ course: yard(), tapes: [11, 12, 13, 14].map(anything) }];
    for (const name of ['low', 'high', 'open', 'zigzag', 'gaps']) {
        const best = free.filter(run => run.course === name).sort((a, b) => a.best.score - b.best.score)[0].best;
        jobs.push({ course: build(name), tapes: [best] });
    }
    const client = new Client(), rows = [];
    try {
        await client.open();
        for (const { course, tapes } of jobs) {
            await client.build(course);
            for (const [index, tape] of tapes.entries()) for (let time = 0; time < times; time++) {
                const promised = simulate(course, tape);
                const { played, before, same_keys } = await client.tape(tape);
                const off = played.map((tick, t) => Math.hypot(tick.x - promised[t].x, tick.y - promised[t].y, tick.z - promised[t].z));
                // a slow frame brings a mouse step a tick late. With the view as it really was, what is left is the simulator's own error
                const own = simulate(course, tape, played).map((tick, t) => Math.hypot(tick.x - played[t].x, tick.y - played[t].y, tick.z - played[t].z));
                const turned = played.map((tick, t) => Math.abs(tick.yaw - promised[t].yaw));
                const first = off.findIndex(distance => distance > 0.001);
                const row = { course: course.name, tape: index, time, ticks: tape.keys.length, same_keys, off, worst: Math.max(...off), own: Math.max(...own), first, turned: Math.max(...turned), before, played, promised };
                rows.push(row);
                console.log(`${course.name.padEnd(7)} tape ${index} run ${time}: ${row.ticks} ticks, keys ${same_keys ? 'the same' : 'DIFFER'}, worst ${row.worst.toExponential(2)} blocks, ${row.own.toExponential(2)} with the view as it was, view off by ${row.turned.toFixed(4)} degrees${first < 0 ? '' : `, apart from tick ${first}`}`);
            }
        }
    } finally {
        await client.close();
    }
    mkdirSync(RESULTS, { recursive: true });
    writeFileSync(path.join(RESULTS, 'compare.json'), JSON.stringify(rows));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
