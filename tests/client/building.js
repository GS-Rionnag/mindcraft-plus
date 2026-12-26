// Builds in natural terrain in a real client: at each place a floor in the ground, and a wall that stands on it.
//
// Usage: node tests/client/building.js [places] [seed]        5 places if not given. One takes about two minutes.

import process from 'node:process';
import { check } from './lib/checks.js';
import { driver } from './lib/game.js';
import { atPlaces } from './lib/natural.js';
import { task } from './lib/task.js';
import { cells, countBlocks } from './topics/fill.js';

atPlaces({ about: 'The bot lays a floor and builds a wall in natural ground', places: Number(process.argv[2] ?? 5), seed: Number(process.argv[3] ?? 7), items: ['iron_pickaxe 1', 'iron_shovel 1', 'cobblestone 128'] }, async (app, i, { x, y, z }) => {
    const [x1, y1, z1] = [Math.floor(x) + 2, Math.round(y) - 1, Math.floor(z) - 2];
    for (const [name, box] of [['floor', [x1, y1, z1, x1 + 4, y1, z1 + 4]], ['wall', [x1 + 4, y1 + 1, z1, x1 + 4, y1 + 3, z1 + 4]]]) {
        const all = cells(box);
        const { done, text, seconds, turned, least } = await task(app, 'fillBlocks', { type: 'cobblestone', x1: box[0], y1: box[1], z1: box[2], x2: box[3], y2: box[4], z2: box[5] });
        const there = await countBlocks(all, 'cobblestone');
        const told = Number(/(\d+) of \d+ blocks are cobblestone/.exec(text)?.[1]);
        await driver('screenshot', { name: `building-${i}-${name}.png` });
        // what cannot be done is told, such as a tree that is in the way
        check(`place ${i}, ${name}, ${there} of ${all.length}`, (done ? there === all.length : / not done, because /.test(text)) && told === there && least === 20,
            `${seconds} s, turned ${turned}, least health ${least}: ${text.slice(0, 420)}`);
    }
}).catch(error => {
    console.error(error);
    process.exit(1);
});
