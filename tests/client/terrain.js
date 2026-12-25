// Walks 100 blocks over natural terrain in a real client, from place to place it has never seen, and says how it went.
//
// Usage: node tests/client/terrain.js [walks] [seed]        5 walks if not given. One takes about half a minute.
//   TERRAIN_PLACES='217,67,526>310,68,525;...'   these ways, to compare two versions on the same ones. It says each way it went
//   TERRAIN_WATCH=1   cows stand beside the way, and it is to look at one in passing

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { agent, connected, startAgent } from './lib/agent.js';
import { check, count, killAll, seconds, sleep, until } from './lib/checks.js';
import { endGame, driver, focus, newWorld, removeWorld, server, startGame, status } from './lib/game.js';
import { connectApp } from './lib/outside.js';
import { game, removeTemp } from './lib/places.js';
import { relay, startRelay } from './lib/relay.js';
import { goThere, movement } from './topics/travel.js';

const walks = Number(process.argv[2] ?? 5);
const seed = Number(process.argv[3] ?? 7);
const LENGTH = 100;

/** On the ground at x, z or close by, looking at the sky, so that nothing there is seen before the walk. Null in a lake. */
async function drop(x, z) {
    await server('execute as @a at @s run tp @s ~ ~ ~ 0 -90');
    // the game refuses a place that is all water or trees
    for (const [dx, dz] of [[0, 0], [12, 0], [0, 12]]) {
        const near = (now) => Math.hypot(now.x - x - dx, now.z - z - dz) < 12;
        await server(`forceload add ${x + dx} ${z + dz}`);
        await sleep(700);
        await server(`spreadplayers ${x + dx} ${z + dz} 0 6 false @a`);
        const came = await until('the player to come there', async () => near(await status()), 2).catch(() => false);
        if (!came) continue;
        await server('execute as @a at @s run tp @s ~ ~ ~ 0 -90');
        let last = await status();
        return until('the player to stand', async () => {
            await sleep(200);
            const now = await status();
            const still = Math.abs(now.y - last.y) < 0.001;
            last = now;
            return still && now;
        });
    }
    return null;
}

/** Puts the player at a place that was found before. */
async function put([x, y, z]) {
    await server(`forceload add ${x} ${z}`);
    await sleep(700);
    await server(`execute as @a run tp @s ${x + 0.5} ${y} ${z + 0.5} 0 -90`);
    await sleep(700);
    return status();
}

async function main() {
    startRelay();
    startAgent([]);
    await startGame();
    await newWorld(seed);
    await connected();
    await focus();
    await server('time set noon');
    await server('gamerule advance_time false');
    const app = await connectApp();
    let went = 0;
    const spawn = await status(); // which is on land
    const places = process.env.TERRAIN_PLACES?.split(';').map(way => way.split('>').map(at => at.split(',').map(Number)));
    for (let i = 0, place = 0; i < (places?.length ?? walks); place++) {
        if (place > walks * 6) throw new Error('This world is mostly water. Take another seed.');
        const angle = place * 2.4, out = 90 * Math.sqrt(place); // every way, from places spread evenly around there
        const x = Math.round(spawn.x + out * Math.cos(angle)), z = Math.round(spawn.z + out * Math.sin(angle));
        const goal = places ? await put(places[i][1]) : await drop(Math.round(x + LENGTH * Math.cos(angle)), Math.round(z + LENGTH * Math.sin(angle)));
        const start = places ? await put(places[i][0]) : goal && await drop(x, z);
        if (!start) continue;
        i++;
        const to = [goal.x, goal.y + 0.01, goal.z].map(Math.floor);
        const watch = !!process.env.TERRAIN_WATCH;
        if (watch) {
            await server('kill @e[type=cow]');
            const aside = [-Math.sin(angle) * 4, Math.cos(angle) * 4];
            for (const part of [0.15, 0.3, 0.45, 0.6, 0.75, 0.9]) {
                const [cx, cz] = [start.x + (goal.x - start.x) * part, start.z + (goal.z - start.z) * part].map((v, axis) => Math.round(v + aside[axis] * (part * 100 % 2 ? 1 : -1)));
                await server(`summon cow ${cx} 200 ${cz} {NoAI:1b,Silent:1b,Tags:["beside"]}`);
                await server(`spreadplayers ${cx} ${cz} 0 2 false @e[tag=beside]`);
                await server('tag @e[tag=beside] remove beside');
            }
            await sleep(300);
        }
        const { answer, states, from } = await goThere(app, { block_loc: to }, 90, 3, watch ? { watch: { entity_type: 'cow' } } : {});
        if (watch) {
            const looks = relay.asked.filter(({ after, message }) => after >= from && message.op === 'aim' && message.why === 'glance').length;
            console.log(`      look ${i}: ${looks ? 'begun' : 'none'}. ${answer.text.split('\n').filter(line => /glanced|You saw|get to look/.test(line)).join(' ')}`);
        }
        const on_leaves = await driver('console', { command: `execute if block ${to[0]} ${to[1] - 1} ${to[2]} #minecraft:leaves` });
        console.log(`      way ${i}: ${[start.x, start.y, start.z].map(Math.floor)}>${to}${/passed/.test(on_leaves.text) ? ', which is on top of a tree' : ''}`);
        const now = await status();
        const how = movement(states);
        const there = Math.hypot(now.x - goal.x, now.z - goal.z) < 4.5;
        if (there) went++;
        await driver('screenshot', { name: `terrain-${i}.png` });
        check(`walk ${i}, ${Math.hypot(goal.x - start.x, goal.z - start.z).toFixed(0)} blocks`, there && how.longest <= 0.5 && how.shakes < 4,
            `${there ? 'got there' : 'did not get there'} in ${how.seconds.toFixed(1)} s, halted ${how.halted.toFixed(1)} s, at once ${how.longest.toFixed(1)}, turned at most ${how.fastest.toFixed(0)}/s, ` +
            `${how.shakes} shakes, health ${how.health}${there ? '' : `: ${answer.text.replaceAll('\n', ' ').slice(0, 400)}`}`);
        writeFileSync(path.join(game, `terrain-${i}.json`), JSON.stringify({ to, answer, states: states.map(({ message }) => message), first: from }));
    }
    console.log(`\n      got there ${went}/${walks}`);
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
