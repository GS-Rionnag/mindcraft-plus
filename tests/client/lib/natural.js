// Trying something at several places of a natural world, for the scripts beside run.js.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { agent, connected, startAgent } from './agent.js';
import { count, killAll, seconds, sleep } from './checks.js';
import { endGame, focus, newWorld, removeWorld, server, startGame, status } from './game.js';
import { connectApp } from './outside.js';
import { game, removeTemp } from './places.js';
import { relay, startRelay } from './relay.js';
import { about, part } from './wall.js';

/**
 * Opens a client in a world of hills, plays at each place, and ends the process with how it went.
 * @param {string} what - it is about, in one plain sentence for the owner.
 * @param {string[]} items - to have at each place, such as 'torch 16'.
 * @param {function(Object, number, Object): Promise<void>} play - gets the app that gives tasks, the number of the place, and the
 *   status there.
 */
export async function atPlaces({ about: what, places, seed, items }, play) {
    about(what);
    const visit = async () => {
        startRelay();
        startAgent([]);
        await startGame();
        await newWorld(seed);
        await connected();
        await focus();
        for (const line of ['time set noon', 'gamerule advance_time false', 'gamerule spawn_mobs false', 'difficulty peaceful']) await server(line);
        const app = await connectApp();
        const spawn = await status();
        for (let i = 1; i <= places; i++) {
            part({ n: i, of: places, name: `place ${i}` });
            const angle = i * 2.4, out = 90 * Math.sqrt(i);
            const [x, z] = [Math.round(spawn.x + out * Math.cos(angle)), Math.round(spawn.z + out * Math.sin(angle))];
            await focus();
            await server(`forceload add ${x} ${z}`);
            await sleep(1500);
            await server(`spreadplayers ${x} ${z} 0 8 false @a`);
            for (const line of ['clear @a', ...items.map(item => `give @a ${item}`)]) await server(line);
            await app.call('resume', { restart_task: false });
            await sleep(2500);
            await play(app, i, await status());
        }
        await app.close();
    };
    await visit().catch(error => {
        count.failures++;
        console.log('FAIL ', error.message);
    });
    endGame();
    writeFileSync(path.join(game, 'agent.log'), agent.runs.map(child => child.text).join('\n----\n'));
    killAll();
    await sleep(500);
    removeWorld();
    removeTemp();
    console.log(`${count.failures} failed in ${seconds()} s, ${relay.from_mod.length} messages from the mod`);
    process.exit(count.failures ? 1 : 0);
}
