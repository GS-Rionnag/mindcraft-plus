// Walks 100 blocks over natural terrain in a real client, from place to place it has never seen, and says how it went.
//
// Usage: node tests/client/terrain.js [walks] [seed]        5 walks if not given. One takes about half a minute.
//        node tests/client/terrain.js 1 7 493,70,759 574,64,824     one way again that went wrong, from and to where the feet are
// With SEE_ALL=1 in the environment it is in see-all, and digs coal afterwards. Either way it says what the mod costs the game.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { agent, connected, startAgent } from './lib/agent.js';
import { check, count, killAll, seconds, sleep, until } from './lib/checks.js';
import { endGame, driver, focus, newWorld, pace, removeWorld, server, startGame, status, type } from './lib/game.js';
import { nod } from './lib/nod.js';
import { connectApp } from './lib/outside.js';
import { added, heading, headingText } from './lib/heading.js';
import { game, removeTemp } from './lib/places.js';
import { relay, startRelay } from './lib/relay.js';
import { about, part } from './lib/wall.js';
import { goThere, movement } from './topics/travel.js';

const walks = Number(process.argv[2] ?? 5);
const seed = Number(process.argv[3] ?? 7);
const LENGTH = 100;
const way = process.argv.slice(4, 6).map(place => place.split(',').map(Number));
const see_all = process.env.SEE_ALL === '1';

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

/** At a place given, looking at the sky too. */
async function putAt([x, y, z]) {
    // the ground there comes to the client some time after the player
    await server(`forceload add ${x} ${z}`);
    await sleep(700);
    await server(`tp @a ${x + 0.5} ${y} ${z + 0.5} 0 -90`);
    await sleep(3000);
    return status();
}

/** Does something, and says what a tick of the mod took meanwhile and how many frames there were. */
async function measured(what, work) {
    const fps = [];
    const timer = setInterval(() => { status().then(now => fps.push(now.fps), () => {}); }, 500);
    await driver('timing');
    try {
        return await work();
    } finally {
        clearInterval(timer);
        const { mean, worst, ticks } = await driver('timing');
        fps.sort((a, b) => a - b);
        console.log(`      ${what}: ${mean.toFixed(2)} ms a tick, ${worst.toFixed(1)} at worst over ${ticks}; frames a second: ${fps[0]} at least, ${fps[fps.length >> 1]} mostly`);
    }
}

async function main() {
    about(`The bot walks ${LENGTH} blocks over hills and rivers it has never seen`);
    startRelay();
    startAgent([]);
    await startGame();
    await newWorld(seed);
    await connected();
    await focus();
    await server('time set noon');
    await server('gamerule advance_time false');
    const app = await connectApp();
    if (see_all) {
        await type('/bot see-all');
        await until('see-all', async () => (await status()).label.endsWith('SEE-ALL'));
        await app.call('status');
    }
    await measured('standing', () => sleep(4000));
    await measured('looking at all there is, ten times', async () => { for (let i = 0; i < 10; i++) await app.call('view'); });
    console.log(`      a look took ${relay.view_ms.join(', ')} ms`);
    let went = 0;
    const looks = [];
    const spawn = await status(); // which is on land
    for (let i = 0, place = 0; i < walks; place++) {
        if (place > walks * 6) throw new Error('This world is mostly water. Take another seed.');
        const angle = place * 2.4, out = 90 * Math.sqrt(place); // every way, from places spread evenly around there
        const x = Math.round(spawn.x + out * Math.cos(angle)), z = Math.round(spawn.z + out * Math.sin(angle));
        const goal = way.length === 2 ? { x: way[1][0] + 0.5, y: way[1][1], z: way[1][2] + 0.5 } : await drop(Math.round(x + LENGTH * Math.cos(angle)), Math.round(z + LENGTH * Math.sin(angle)));
        const start = goal && await (way.length === 2 ? putAt(way[0]) : drop(x, z));
        if (!start) continue;
        i++;
        part({ n: i, of: walks, name: `walk ${i}` });
        const to = [goal.x, goal.y + 0.01, goal.z].map(Math.floor);
        const { answer, states, from } = await measured(`walk ${i}`, () => goThere(app, { block_loc: to }, 90, 3));
        const now = await status();
        const how = movement(states);
        looks.push(heading(states.map(({ message }) => message)));
        const there = Math.hypot(now.x - goal.x, now.z - goal.z) < 4.5;
        if (there) went++;
        await driver('screenshot', { name: `terrain-${i}.png` });
        check(`walk ${i}, ${Math.hypot(goal.x - start.x, goal.z - start.z).toFixed(0)} blocks`, there && how.longest <= 0.5 && how.shakes < 4,
            `${there ? 'got there' : 'did not get there'} in ${how.seconds.toFixed(1)} s, halted ${how.halted.toFixed(1)} s, at once ${how.longest.toFixed(1)}, turned at most ${how.fastest.toFixed(0)}/s, ` +
            `${how.shakes} shakes, nodded ${nod(states.map(({ message }) => message.pitch)).toFixed(0)}, health ${how.health}${there ? '' : `: ${answer.text.replaceAll('\n', ' ').slice(0, 400)}`}`);
        console.log(`      ${headingText(looks.at(-1))}`);
        writeFileSync(path.join(game, `terrain-${i}.json`), JSON.stringify({ to, answer, states: states.map(({ message }) => message), first: from, seen: relay.from_mod.slice(from).filter(({ message }) => message?.event === 'seen').map(({ message }) => message) }));
    }
    if (see_all) {
        await server('give @a iron_pickaxe 1');
        // whether there is coal in a cave with a way in is up to the world, so here is one: steps down to a room 9 blocks under the ground
        const { x, y, z } = await status();
        const [bx, by, bz] = [x, y, z].map(Math.floor);
        for (let i = 1; i <= 9; i++) await server(`fill ${bx + i} ${by - i} ${bz} ${bx + i} ${by + 6} ${bz + 1} air`);
        for (let i = 1; i <= 9; i++) await server(`fill ${bx + i} ${by - i - 1} ${bz} ${bx + i} ${by - i - 1} ${bz + 1} stone`);
        await server(`fill ${bx + 10} ${by - 9} ${bz} ${bx + 14} ${by - 7} ${bz + 1} air`);
        await server(`fill ${bx + 15} ${by - 9} ${bz} ${bx + 15} ${by - 8} ${bz + 1} coal_ore`);
        await sleep(1000);
        await focus();
        const from = relay.from_mod.length;
        const text = await measured('digging coal', async () => {
            let answer = await app.call('collectBlocks', { type: 'coal', num: 3 });
            for (let n = 0; n < 6 && answer.text.includes('STILL RUNNING'); n++) answer = await app.call('wait');
            return answer.text;
        });
        const pitch = relay.from_mod.slice(from).filter(({ message }) => message.event === 'state').map(({ message }) => message.pitch);
        console.log(`      ${text.replaceAll('\n', ' ').slice(0, 700)}\n      the head nodded ${nod(pitch).toFixed(0)} degrees at most`);
    }
    console.log(`\n      got there ${went}/${walks}. All walks: ${headingText(added(looks))}`);
    console.log(`      ${await pace()}`);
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
