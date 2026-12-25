// Walks 100 blocks over natural terrain in a real client, from place to place it has never seen, and says how it went.
//
// Usage: node tests/client/terrain.js [walks] [seed]        5 walks if not given. One takes about half a minute.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { agent, connected, startAgent } from './lib/agent.js';
import { check, count, killAll, seconds, sleep, until } from './lib/checks.js';
import { endGame, driver, focus, newWorld, removeWorld, server, startGame, status } from './lib/game.js';
import { connectApp } from './lib/outside.js';
import { added, heading, headingText } from './lib/heading.js';
import { game, removeTemp } from './lib/places.js';
import { relay, startRelay } from './lib/relay.js';
import { goThere, movement } from './topics/travel.js';

const walks = Number(process.argv[2] ?? 5);
const seed = Number(process.argv[3] ?? 7);
const LENGTH = 100;

/** On the ground at x, z or close by, looking at the sky, so that nothing there is seen before the walk. Null in a lake or a wood. */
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
        const stood = await until('the player to stand', async () => {
            await sleep(200);
            const now = await status();
            const still = Math.abs(now.y - last.y) < 0.001;
            last = now;
            return still && now;
        });
        // on top of a tree, where nobody can walk to. The server does not say what is there, but it can lift the player
        await server('execute as @a at @s if block ~ ~-1 ~ #minecraft:leaves run tp @s ~ ~3 ~');
        await sleep(150);
        if ((await status()).y > stood.y + 1) continue;
        return stood;
    }
    return null;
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
    const looks = [];
    const spawn = await status(); // which is on land
    for (let i = 0, place = 0; i < walks; place++) {
        if (place > walks * 6) throw new Error('This world is mostly water. Take another seed.');
        const angle = place * 2.4, out = 90 * Math.sqrt(place); // every way, from places spread evenly around there
        const x = Math.round(spawn.x + out * Math.cos(angle)), z = Math.round(spawn.z + out * Math.sin(angle));
        const goal = await drop(Math.round(x + LENGTH * Math.cos(angle)), Math.round(z + LENGTH * Math.sin(angle)));
        const start = goal && await drop(x, z);
        if (!start) continue;
        i++;
        const to = [goal.x, goal.y + 0.01, goal.z].map(Math.floor);
        const { answer, states, from } = await goThere(app, { block_loc: to }, 90, 3);
        const now = await status();
        const how = movement(states);
        looks.push(heading(states.map(({ message }) => message)));
        const there = Math.hypot(now.x - goal.x, now.z - goal.z) < 4.5;
        if (there) went++;
        await driver('screenshot', { name: `terrain-${i}.png` });
        check(`walk ${i}, ${Math.hypot(goal.x - start.x, goal.z - start.z).toFixed(0)} blocks`, there && how.longest <= 0.5 && how.shakes < 4,
            `${there ? 'got there' : 'did not get there'} in ${how.seconds.toFixed(1)} s, halted ${how.halted.toFixed(1)} s, at once ${how.longest.toFixed(1)}, turned at most ${how.fastest.toFixed(0)}/s, ` +
            `${how.shakes} shakes, health ${how.health}${there ? '' : `: ${answer.text.replaceAll('\n', ' ').slice(0, 400)}`}`);
        console.log(`      ${headingText(looks.at(-1))}`);
        writeFileSync(path.join(game, `terrain-${i}.json`), JSON.stringify({ to, answer, states: states.map(({ message }) => message), first: from, seen: relay.from_mod.slice(from).filter(({ message }) => message?.event === 'seen').map(({ message }) => message) }));
    }
    console.log(`\n      got there ${went}/${walks}. All walks: ${headingText(added(looks))}`);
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
