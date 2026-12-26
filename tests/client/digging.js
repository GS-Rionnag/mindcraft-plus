// Measures how it digs in a real client: how long from one block that broke to the first crack in the next, how much the button is
// down, and how far the view turns for a block. With --film it also films each time, beside the rows of its ticks, in
// client-mod/run/<slot>/films/dig-<scene>-<name>-<time>.
//
// Usage: node tests/client/digging.js [--times 3] [--out file.json] [--film name] [scene ...]

import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { connected, startAgent } from './lib/agent.js';
import { check, count, killAll, seconds, sleep } from './lib/checks.js';
import { driver, endGame, focus, home, newWorld, pace as evenness, removeWorld, server, startGame } from './lib/game.js';
import { connectApp } from './lib/outside.js';
import { game, removeTemp } from './lib/places.js';
import { startRelay } from './lib/relay.js';
import { task } from './lib/task.js';
import { about, part } from './lib/wall.js';

const args = process.argv.slice(2);
const option = (name) => args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : null;
const times = Number(option('--times') ?? 3);
const out = option('--out');
const film = option('--film');
const FILM = { width: 960, height: 540, per_tick: 2 };
const F = -50; // the feet

const seam = (block, ...boxes) => boxes.map(box => `fill ${box} ${block}`);
/** What each builds, where it starts, and the task. All of it is in a large block of stone, with a room of 5 by 5 and 4 high. */
const SCENES = {
    'stair': [[], ['digDown', { distance: 8 }]],
    // two high, six ahead and then five to the side
    'tunnel': [seam('coal_ore', `0 ${F} 3 0 ${F + 1} 8`, `1 ${F} 8 5 ${F + 1} 8`), ['collectBlocks', { type: 'coal_ore', num: 22 }]],
    'trunk': [seam('oak_log', `0 ${F} 2 0 ${F + 3} 2`), ['collectBlocks', { type: 'oak_log', num: 4 }]],
    'vein': [seam('iron_ore', `-1 ${F} 3 1 ${F + 1} 3`, `0 ${F + 1} 4 1 ${F + 2} 4`), ['collectBlocks', { type: 'iron_ore', num: 9 }]],
};

const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

/** @param {number[]} ticks - five for each tick, as DevDriver.java writes them. */
export function pace(ticks) {
    const all = Array.from({ length: Math.floor(ticks.length / 5) }, (_, i) => ticks.slice(i * 5, i * 5 + 5));
    const breaks = all.flatMap(([, , broke], i) => broke ? [i] : []);
    const first = all.findIndex(([, crack]) => crack >= 0);
    const last = breaks.at(-1);
    const gaps = breaks.slice(0, -1).map(at => all.findIndex(([, crack], i) => i > at && crack >= 0) - at);
    let turned = 0;
    let presses = 0;
    for (let i = first + 1; i <= last; i++) {
        const yaw = ((all[i][3] - all[i - 1][3] + 540) % 360 + 360) % 360 - 180;
        turned += Math.hypot(yaw * Math.cos(all[i][4] * Math.PI / 180), all[i][4] - all[i - 1][4]);
        if (all[i][0] && !all[i - 1][0]) presses++;
    }
    return { broken: breaks.length, ticks: last - first, gaps, median: median(gaps), turned: Math.round(turned / breaks.length), presses: presses + 1 };
}

async function main() {
    about('The bot digs a tunnel, a tree trunk and an ore vein, and each pause between two blocks is measured');
    startRelay();
    startAgent([]);
    await startGame({ film: !!film });
    await newWorld();
    await connected();
    await focus();
    for (const line of ['time set noon', 'gamerule advance_time false', 'gamerule spawn_mobs false', 'difficulty peaceful']) await server(line);
    const app = await connectApp();
    const results = [];
    for (const [name, [build, [skill, params]]] of Object.entries(SCENES)) {
        if (args.length && !args.includes(name)) continue;
        for (let i = 0; i < times; i++) {
            part({ n: i + 1, of: times, name, about: `The bot digs a ${name}` });
            await focus();
            await app.call('stop');
            await server('gamemode creative @a');
            for (const line of ['clear @a', `fill -12 ${F - 13} -12 12 ${F - 1} 12 stone`, `fill -12 ${F} -12 12 ${F + 8} 12 stone`, `fill -2 ${F} -2 2 ${F + 3} 2 air`, ...build,
                'kill @e[type=!player]', 'give @a iron_pickaxe 1', 'give @a iron_axe 1', 'give @a iron_shovel 1', 'effect give @a night_vision infinite 0 true', `tp @a 0.5 ${F} 0.5 0 10`]) await server(line);
            await server('gamemode survival @a');
            await app.call('resume', { restart_task: false });
            await sleep(film ? 11000 : 800); // what stands in the chat fades
            const folder = path.join(game, 'films', `dig-${name}-${film}-${i + 1}`);
            if (film) {
                rmSync(folder, { recursive: true, force: true });
                await driver('tape', { folder, film: FILM });
            }
            await driver('pace');
            await driver('digging');
            const result = await task(app, skill, params);
            const { ticks } = await driver('digging');
            console.log(`      ${await evenness()}`);
            if (film) await driver('tape', { stop: true });
            const measured = pace(ticks);
            results.push({ name, ...measured, done: result.done, seconds: result.seconds });
            check(`${name}, time ${i + 1}: ${measured.broken} blocks in ${measured.ticks} ticks, ${measured.median} ticks from a break to the next crack, turned ${measured.turned} a block, pressed ${measured.presses} times`,
                result.done, `${measured.gaps.join(' ')}: ${result.text.slice(0, 250)}`);
        }
    }
    if (out) writeFileSync(out, JSON.stringify(results));
    await home();
    await app.close();
}

main().catch(error => {
    count.failures++;
    console.log('FAIL ', error.message);
}).then(async () => {
    endGame();
    killAll();
    await sleep(500);
    removeWorld();
    removeTemp();
    console.log(`${count.failures} failed in ${seconds()} s`);
    process.exit(count.failures ? 1 : 0);
});
