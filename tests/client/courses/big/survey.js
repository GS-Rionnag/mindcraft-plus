// Makes maps of natural land, from which search.js chooses where the big run is played:
//   node tests/client/courses/big/survey.js --seeds 11,12 --reach 384
// One map for each seed goes to results/land/<seed>.json.gz, the origin in its middle.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { killAll } from '../../lib/checks.js';
import { driver, newWorld, removeWorld, startGame, stopGame, endGame } from '../../lib/game.js';

const PART = 64; // blocks asked for at once: more would keep the game from answering in time
const argv = yargs(hideBin(process.argv))
    .option('seeds', { type: 'string', demandOption: true, describe: 'Of the worlds, 1,2,3' })
    .option('reach', { type: 'number', default: 256, describe: 'Blocks from the origin to each side' })
    .strict().parse();
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '../results/land');

async function survey(seed) {
    const side = 2 * argv.reach;
    const map = { seed, x: -argv.reach, z: -argv.reach, size: side, names: [], ...Object.fromEntries(['height', 'water', 'tree', 'top'].map(name => [name, Array(side * side).fill(0)])) };
    for (let dz = 0; dz < side; dz += PART) for (let dx = 0; dx < side; dx += PART) {
        const part = await driver('survey', { x: map.x + dx, z: map.z + dz, size: PART });
        const names = part.names.map(name => { if (!map.names.includes(name)) map.names.push(name); return map.names.indexOf(name); });
        for (let i = 0; i < PART * PART; i++) {
            const at = (dz + Math.floor(i / PART)) * side + dx + i % PART;
            for (const name of ['height', 'water', 'tree']) map[name][at] = part[name][i];
            map.top[at] = names[part.top[i]];
        }
    }
    writeFileSync(path.join(out, `${seed}.json.gz`), gzipSync(JSON.stringify(map)));
}

async function main() {
    mkdirSync(out, { recursive: true });
    let open = false;
    for (const seed of argv.seeds.split(',').map(Number)) {
        if (open) await stopGame();
        await startGame();
        open = true;
        await newWorld(seed);
        const began = Date.now();
        await survey(seed);
        console.log(`seed ${seed}: ${2 * argv.reach} by ${2 * argv.reach} blocks in ${Math.round((Date.now() - began) / 1000)} s`);
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
}).finally(() => {
    endGame();
    killAll();
    removeWorld();
    process.exit();
});
