// Copies pieces of natural ground out of a world the game made, for the lab to walk on without the game. Each piece holds
// walks of about 60 blocks over dry land. Which walks is decided here, before anything has walked them.
//
// node C:/Users/giris/.orca/bots/mindcraft/skills/client-slot/client-slot.mjs -- node lab/movement/client/survey.js 7 6
//     the seed of the world, and how many places

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { gzipSync } from 'node:zlib';
import { killAll, sleep } from '../../../tests/client/lib/checks.js';
import { driver, endGame, focus, newWorld, removeWorld, server, startGame, status } from '../../../tests/client/lib/game.js';
import { RESULTS } from '../train.js';

const SIZE = 96, LOW = 50, HIGH = 130;

async function main() {
    const [seed, places] = process.argv.slice(2).map(Number);
    mkdirSync(path.join(RESULTS, 'ground'), { recursive: true });
    try {
        await startGame();
        await newWorld(seed);
        await focus();
        await sleep(1500);
        const spawn = await status();
        for (let i = 0, found = 0; found < places && i < places * 4; i++) {
            const angle = i * 2.4, out = 160 * Math.sqrt(i);
            const x1 = Math.round((spawn.x + out * Math.cos(angle)) / 16) * 16 - SIZE / 2, z1 = Math.round((spawn.z + out * Math.sin(angle)) / 16) * 16 - SIZE / 2;
            await server(`forceload add ${x1} ${z1} ${x1 + SIZE - 1} ${z1 + SIZE - 1}`);
            await sleep(2500);
            const { types, runs } = await driver('blocks', { x1, y1: LOW, z1, x2: x1 + SIZE - 1, y2: HIGH, z2: z1 + SIZE - 1 });
            await server(`forceload remove ${x1} ${z1} ${x1 + SIZE - 1} ${z1 + SIZE - 1}`);
            const water = runs.reduce((sum, id, j) => sum + (j % 2 === 0 && types[id].liquid ? runs[j + 1] : 0), 0);
            console.log(`place ${i} at ${x1} ${z1}: ${types.length} kinds of block, ${water} of water, ${runs.length / 2} runs`);
            if (water > 1500) continue;
            found++;
            writeFileSync(path.join(RESULTS, 'ground', `${seed}-${found}.json.gz`), gzipSync(JSON.stringify({ seed, x: x1, y: LOW, z: z1, width: SIZE, height: HIGH - LOW + 1, length: SIZE, types, runs })));
        }
    } finally {
        endGame();
        killAll();
        await sleep(500);
        removeWorld();
    }
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
