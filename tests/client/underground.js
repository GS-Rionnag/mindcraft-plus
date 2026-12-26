// Digs down in natural ground in a real client, comes back up, and then digs its way out of a hole deep under another place.
//
// Usage: node tests/client/underground.js [places] [seed]        5 places if not given. One takes about two minutes.

import process from 'node:process';
import { check, sleep } from './lib/checks.js';
import { driver, focus, server, status } from './lib/game.js';
import { atPlaces } from './lib/natural.js';
import { task } from './lib/task.js';

const DEPTH = 14;
const say = (name, good, { text, seconds: took, turned, least }) =>
    check(name, good, `${took} s, turned ${turned}, least health ${least}: ${text.slice(0, 380)}`);

atPlaces({ about: 'The bot digs down in natural ground and gets back up into the open', places: Number(process.argv[2] ?? 5), seed: Number(process.argv[3] ?? 7), items: ['iron_pickaxe 1', 'iron_shovel 1', 'torch 16'] }, async (app, i, top) => {
    const down = await task(app, 'digDown', { distance: DEPTH });
    const low = await status();
    await driver('screenshot', { name: `underground-${i}-down.png` });
    // stopping before a danger and saying why is as good
    say(`place ${i}, down to ${Math.round(low.y - top.y)}`, (down.done && Math.round(top.y - low.y) === DEPTH || / because of (a drop|lava|water|.*may have built|.*would come down on you)/.test(down.text)) && down.least === 20, down);
    const back = await task(app, 'goToSurface');
    const now = await status();
    // down a slope the first steps lie in the open too: each of those has grass on it
    const slope = Number(/(\d+) grass_block/.exec(down.text)?.[1] ?? 0);
    say(`place ${i}, back up to ${Math.round(now.y - top.y)}`, back.done && now.y > top.y - Math.max(3, slope + 1) && back.least === 20, back);

    // a hole that it never saw the way into
    await focus();
    const deep = Math.round(top.y) - 22;
    const at = [Math.floor(top.x) + 8, deep, Math.floor(top.z) + 8];
    await server(`fill ${at[0] - 3} ${deep - 1} ${at[2] - 3} ${at[0] + 3} ${deep + 3} ${at[2] + 3} stone`);
    await server(`fill ${at[0] - 1} ${deep} ${at[2] - 1} ${at[0] + 1} ${deep + 2} ${at[2] + 1} air`);
    await server(`tp @a ${at[0] + 0.5} ${deep} ${at[2] + 0.5} 0 0`);
    await sleep(1500);
    const up = await task(app, 'goToSurface');
    const end = await status();
    await driver('screenshot', { name: `underground-${i}-up.png` });
    say(`place ${i}, out from ${deep} to ${Math.round(end.y)}`, (up.done || / because of (lava|water)/.test(up.text)) && up.least === 20, up);
}).catch(error => {
    console.error(error);
    process.exit(1);
});
