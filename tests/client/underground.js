// Digs down in natural ground in a real client, comes back up, and then digs its way out of a hole deep under another place.
//
// Usage: node tests/client/underground.js [places] [seed]        5 places if not given. One takes about two minutes.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { agent, connected, startAgent } from './lib/agent.js';
import { check, count, killAll, seconds, sleep, until } from './lib/checks.js';
import { driver, endGame, focus, newWorld, removeWorld, server, startGame, status } from './lib/game.js';
import { connectApp } from './lib/outside.js';
import { game, removeTemp } from './lib/places.js';
import { relay, startRelay } from './lib/relay.js';
import { task } from './lib/task.js';
import { about, part } from './lib/wall.js';

const places = Number(process.argv[2] ?? 5);
const seed = Number(process.argv[3] ?? 7);
const DEPTH = 14;

/** On the ground near x, z. The game refuses a place that is all water or trees, and then the player stays where it was. */
async function drop(x, z) {
    for (const [dx, dz] of [[0, 0], [16, 0], [0, 16], [-16, 0], [0, -16], [32, 32]]) {
        await server(`forceload add ${x + dx} ${z + dz}`);
        await sleep(1500);
        await server(`spreadplayers ${x + dx} ${z + dz} 0 8 false @a`);
        const came = await until('the player to come there', async () => {
            const now = await status();
            return Math.hypot(now.x - x - dx, now.z - z - dz) < 14;
        }, 3).catch(() => false);
        if (came) return;
        console.log(`      the game put nobody at ${x + dx}, ${z + dz}`);
    }
    throw new Error(`There is no ground near ${x}, ${z}`);
}

async function main() {
    about('The bot digs down in natural ground and gets back up into the open');
    startRelay();
    startAgent([]);
    await startGame();
    await newWorld(seed);
    await connected();
    await focus();
    for (const line of ['time set noon', 'gamerule advance_time false', 'gamerule spawn_mobs false', 'difficulty peaceful']) await server(line);
    const app = await connectApp();
    const spawn = await status();
    const say = (name, good, { text, seconds: took, turned, least }) =>
        check(name, good, `${took} s, turned ${turned}, least health ${least}: ${text.slice(0, 380)}`);
    for (let i = 1; i <= places; i++) {
        part({ n: i, of: places, name: `place ${i}` });
        const angle = i * 2.4, out = 90 * Math.sqrt(i);
        const [x, z] = [Math.round(spawn.x + out * Math.cos(angle)), Math.round(spawn.z + out * Math.sin(angle))];
        await focus();
        await drop(x, z);
        for (const line of ['clear @a', 'give @a iron_pickaxe 1', 'give @a iron_shovel 1', 'give @a torch 16']) await server(line);
        await app.call('resume', { restart_task: false });
        await sleep(2500);
        const top = await status();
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
    }
    await app.close();
}

main().catch(error => {
    count.failures++;
    console.log('FAIL ', error.message);
}).then(async () => {
    endGame();
    writeFileSync(path.join(game, 'agent.log'), agent.runs.map(child => child.text).join('\n----\n'));
    killAll();
    await sleep(500);
    removeWorld();
    removeTemp();
    console.log(`${count.failures} failed in ${seconds()} s, ${relay.from_mod.length} messages from the mod`);
    process.exit(count.failures ? 1 : 0);
});
