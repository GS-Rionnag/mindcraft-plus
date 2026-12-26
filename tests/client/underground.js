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
    await server(`forceload add ${x} ${z}`);
    await sleep(1500);
    for (const range of [8, 40, 100]) {
        await server(`spreadplayers ${x} ${z} 0 ${range} false @a`);
        const came = await until('the player to come there', async () => {
            const now = await status();
            return Math.max(Math.abs(now.x - x), Math.abs(now.z - z)) < range + 2;
        }, 3).catch(() => false);
        if (came) {
            // so far away the server puts it back into the air until it has the ground there. The last state can be from before
            const stands = (now) => {
                const state = relay.from_mod.findLast(({ message }) => message.event === 'state')?.message;
                return state?.on_ground && Math.hypot(now.x - state.x, now.y - state.y, now.z - state.z) < 0.01;
            };
            let last = await status();
            let hung = 0;
            await until('the player to stand', async () => {
                await sleep(200);
                const now = await status();
                const still = Math.hypot(now.x - last.x, now.y - last.y, now.z - last.z) < 0.001;
                last = now;
                if (still && !stands(now)) hung++;
                return still && stands(now);
            }, 30).catch(() => console.log('      it does not come to stand there'));
            if (hung) console.log(`      it hung in the air there for ${hung * 200} ms or more`);
            return;
        }
        console.log(`      there is no ground within ${range} blocks of ${x}, ${z}`);
    }
    throw new Error(`There is no ground near ${x}, ${z}`);
}

/** Whether nothing but leaves is over the player, by the game's own map of heights. They can also stand on top of a tree. */
const inTheOpen = async () => /passed/i.test((await driver('console', { command: 'execute as @p at @s positioned over motion_blocking_no_leaves positioned ~ ~-1.5 ~ if entity @s[dx=0,dy=40,dz=0]' })).text);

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
        say(`place ${i}, down to ${Math.round(low.y - top.y)}`, (down.done && Math.round(top.y - low.y) === DEPTH || / because of (a drop|lava|water|.*may have built|.*would come down on you)|Get on dry ground first/.test(down.text)) && down.least === 20, down);
        const back = await task(app, 'goToSurface');
        const now = await status();
        // down a slope the first steps lie in the open too, so it can be out before it is as high as it was
        const open = await inTheOpen();
        say(`place ${i}, back up to ${Math.round(now.y - top.y)}${open ? ', in the open' : ''}`, back.done && (open || now.y > top.y - 3) && back.least === 20, back);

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
