// Building boxes of blocks by hand. FILL_TIMES does each scene that many times, and FILL_SCENES only some.

import process from 'node:process';
import { check, section, sleep, until } from '../lib/checks.js';
import { driver, focus, home, server, status } from '../lib/game.js';
import { connectApp } from '../lib/outside.js';
import { task } from '../lib/task.js';

export const about = 'The bot lays floors and builds walls out of what it carries';

const times = Number(process.env.FILL_TIMES ?? 1);
const only = process.env.FILL_SCENES?.split(',');
const FLOOR = -60; // where the feet are
const START = `tp @a 0.5 ${FLOOR} 0.5 0 0`;
const STONE = 'give @a cobblestone 128';

/** Every place in a box, as commands take it. */
export const cells = ([x1, y1, z1, x2, y2, z2]) => {
    const all = [];
    for (let x = x1; x <= x2; x++) for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) all.push(`${x} ${y} ${z}`);
    return all;
};

/** How many places of a list have this block, asked of the server and not of the bot: each gives the player a paper. */
export async function countBlocks(places, name) {
    await server('clear @a paper');
    for (const place of places) await server(`execute if block ${place} ${name} run give @a paper 1`);
    await sleep(400);
    const { own } = await driver('items');
    await server('clear @a paper');
    return own.paper ?? 0;
}

const params = (type, [x1, y1, z1, x2, y2, z2]) => ({ type, x1, y1, z1, x2, y2, z2 });
const tell = ({ text }) => text.slice(0, 420);

/** Builds a box and compares the world with it and with what is told. */
const builds = (box) => async (run) => {
    const all = cells(box);
    const result = await run('fillBlocks', params('cobblestone', box));
    const there = await countBlocks(all, 'cobblestone');
    const [x1, y1, z1, x2, y2, z2] = box;
    const inside = new Set(all);
    const around = await countBlocks(cells([x1 - 1, y1, z1 - 1, x2 + 1, y2 + 1, z2 + 1]).filter(place => !inside.has(place)), 'cobblestone');
    return result.done && there === all.length && !around ? null : `${there} of ${all.length} there, ${around} beside it. ${tell(result)}`;
};
const F = FLOOR;

const SCENES = {
    'a wall': [[STONE], builds([-2, F, 4, 2, F + 2, 4])],
    'a wall of four': [[STONE], builds([-2, F, 4, 2, F + 3, 4])],
    'a box': [[STONE], builds([2, F, 2, 4, F + 2, 4])],
    'a floor in the ground': [[STONE], builds([-2, F - 1, 2, 2, F - 1, 5])],
    'around itself': [[STONE], builds([-2, F, -2, 2, F, 2])],
    // twelve kinds of things, so that the blocks are not in the hotbar
    'blocks from the inventory': [['dirt', 'sand', 'gravel', 'andesite', 'granite', 'diorite', 'stick', 'bone', 'string'].map(name => `give @a ${name} 1`).concat(STONE), builds([-1, F, 3, 1, F + 1, 3])],
    'beside a chest': [[STONE, `setblock 0 ${F} 4 chest`], async (run) => {
        const box = [-1, F + 1, 4, 1, F + 1, 4];
        const result = await run('fillBlocks', params('cobblestone', box));
        const there = await countBlocks(cells(box), 'cobblestone');
        return result.done && there === 3 && (await status()).screen === null ? null : `${there} there: ${tell(result)}`;
    }],
    'a cow in the way': [[STONE, `summon cow 0.5 ${F} 4.5 {NoAI:1b,Silent:1b}`], async (run) => {
        const box = [-2, F, 4, 2, F, 4];
        const result = await run('fillBlocks', params('cobblestone', box));
        const [middle, ends] = [await countBlocks([`0 ${F} 4`], 'cobblestone'), await countBlocks([`-2 ${F} 4`, `2 ${F} 4`], 'cobblestone')];
        return !result.done && result.text.includes('because cow is in the way') && middle === 0 && ends === 2 ? null : `${middle} in the cow, ${ends} at the ends: ${tell(result)}`;
    }],
    'clearing planks': [[`fill 2 ${F} 2 4 ${F + 1} 4 oak_planks`, 'give @a iron_axe 1'], async (run) => {
        const box = [2, F, 2, 4, F + 1, 4];
        const result = await run('fillBlocks', params('air', box));
        const there = await countBlocks(cells(box), 'air');
        const under = cells([2, F - 1, 2, 4, F - 1, 4]);
        const ground = await countBlocks(under, 'grass_block') + await countBlocks(under, 'dirt'); // which grass turns to under planks
        return result.done && there === 18 && ground === 9 ? null : `${there} of 18 free, ${ground} of 9 of the ground left: ${tell(result)}`;
    }],
    'the owner stops it': [[STONE], async (run) => {
        const running = run('fillBlocks', params('cobblestone', [-3, F, 4, 3, F + 2, 4]));
        await until('building', async () => (await driver('items')).own.cobblestone < 126, 20);
        await driver('focus_event', { focused: true });
        await driver('move', { x: 500, y: 300 });
        await driver('move', { x: 503, y: 300 });
        const now = await status();
        const { text } = await running;
        return !now.bot && !now.down.length && text.includes('owner took the controls') ? null : `bot ${now.bot}, held ${now.down}: ${text.slice(0, 200)}`;
    }],
};

export async function run() {
    section('building with blocks');
    const app = await connectApp();
    // not the wall at z -8, which hides the ore from it
    const clean = [`fill -8 ${F} -7 8 ${F + 8} 8 air`, `fill -8 ${F - 1} -7 8 ${F - 1} 8 grass_block`, 'kill @e[type=!player]'];
    for (const [name, [commands, play]] of Object.entries(SCENES)) {
        if (only && !only.includes(name)) continue;
        let good = 0;
        const took = [];
        for (let i = 0; i < times; i++) {
            await focus();
            await app.call('stop');
            for (const line of ['gamemode creative @a', 'clear @a', 'effect clear @a', ...clean, START, 'give @a iron_pickaxe 1', 'give @a iron_shovel 1', ...commands, 'gamemode survival @a']) await server(line);
            await app.call('resume', { restart_task: false });
            await sleep(700);
            const parts = [];
            const wrong = await play(async (...call) => {
                const result = await task(app, ...call);
                parts.push(`${result.seconds} s ${result.turned} deg${result.least < 20 ? ` health ${result.least}` : ''}`);
                return result;
            }).catch(error => error.message);
            took.push(parts.join(' + '));
            if (wrong === null) {
                good++;
                continue;
            }
            const { x, y, z } = await status();
            console.log(`      ${name}, time ${i + 1}, at ${[x, y, z].map(n => n.toFixed(1)).join(' ')}: ${wrong}`);
            await driver('screenshot', { name: `fill-${name.replaceAll(' ', '-')}-${i + 1}.png` });
        }
        check(`${name}, ${good} of ${times}`, good === times, took.join('; '));
    }
    await focus();
    for (const line of clean) await server(line);
    await home();
}
