// Digging down and getting out into the open again. DIG_TIMES does each scene that many times, and DIG_SCENES only some.

import process from 'node:process';
import { check, section, sleep, until } from '../lib/checks.js';
import { driver, focus, home, server, status } from '../lib/game.js';
import { connectApp } from '../lib/outside.js';
import { task } from '../lib/task.js';

export const about = 'The bot digs a stair down, and finds or digs its way back up into the open';

const times = Number(process.env.DIG_TIMES ?? 1);
const only = process.env.DIG_SCENES?.split(',');
const TOP = -30; // of the ground that is built for it, for the flat world is only 4 blocks deep

const ground = ['fill -24 -60 -24 24 -48 24 stone', 'fill -24 -47 -24 24 -35 24 stone', `fill -24 -34 -24 24 ${TOP - 2} 24 dirt`, `fill -24 ${TOP - 1} -24 24 ${TOP - 1} 24 grass_block`, `fill -24 ${TOP} -24 24 ${TOP + 1} 24 air`];
const cave = 'fill -2 -55 -2 2 -53 2 air';
const start = { grass: `tp @a 0.5 ${TOP} 0.5 0 0`, cave: 'tp @a 0.5 -55 0.5 0 0' };
const APART = 200; // blocks, further than it sees
/** A command for the same place that many blocks further west. */
const west = (line, blocks) => {
    const words = line.split(' ');
    for (const i of { fill: [1, 4], tp: [2] }[words[0]] ?? []) words[i] = Number(words[i]) - blocks;
    return words.join(' ');
};
const tell = ({ text }) => text.slice(0, 420);

/** What each builds over the ground, where it starts, and what it does: null when it went well, else what went wrong. */
const SCENES = {
    'down and back': [[], start.grass, async (run) => {
        const down = await run('digDown', { distance: 10 });
        const { y } = await status();
        if (!down.done || Math.round(y) !== TOP - 10) return tell(down);
        const up = await run('goToSurface');
        return up.done && (await status()).y > TOP - 1.1 && up.text.includes('the way you know') ? null : tell(up);
    }],
    'down with torches': [['give @a torch 8'], start.grass, async (run) => {
        const down = await run('digDown', { distance: 16 });
        return down.done && /You placed [1-4] torch/.test(down.text) ? null : tell(down);
    }],
    'in tall grass': [[`fill -3 ${TOP} -3 3 ${TOP} 3 tall_grass[half=lower] strict`, `fill -3 ${TOP + 1} -3 3 ${TOP + 1} 3 tall_grass[half=upper] strict`], start.grass, async (run) => {
        const down = await run('digDown', { distance: 4 });
        return down.done ? null : tell(down);
    }],
    'a cave below': [['fill -20 -44 -20 20 -40 20 air'], start.grass, async (run) => {
        const down = await run('digDown', { distance: 16 });
        return !down.done && down.text.includes('because of a drop') && (await status()).y > -39 ? null : tell(down);
    }],
    ...Object.fromEntries(['sand', 'gravel'].map(what => [`down and back through ${what}`, [[`fill -24 -40 -24 24 ${TOP - 1} 24 ${what}`], start.grass, async (run) => {
        // ten blocks of it, and four of the stone below
        const down = await run('digDown', { distance: 14 });
        if (!down.done || Math.round((await status()).y) !== TOP - 14) return tell(down);
        if (down.nodded > 300) return `it nodded ${down.nodded} degrees on the way down`;
        const up = await run('goToSurface');
        return up.done && (await status()).y > TOP - 1.1 ? null : tell(up);
    }]])),
    'out through sand': [[cave, 'fill -24 -50 -24 24 -47 24 sand'], start.cave, async (run) => {
        const up = await run('goToSurface');
        return up.done && (await status()).y > TOP - 2.1 ? null : tell(up);
    }],
    'gravel on its head': [['fill 0 -55 0 0 -48 0 air', 'fill 0 -53 0 0 -50 0 gravel'], start.cave, async (run) => {
        const up = await run('goToSurface');
        return up.done && (await status()).y > TOP - 2.1 ? null : tell(up);
    }],
    'the foot of a pit': [[`fill 14 -50 14 18 ${TOP} 18 air`], 'tp @a 16.5 -50 16.5 0 0', async (run) => {
        const up = await run('goToSurface');
        return !up.done && up.text.includes('but in a pit') && up.turned < 400 ? null : tell(up);
    }],
    'the foot of a ravine': [[`fill -3 -50 -24 3 ${TOP} 24 air`], 'tp @a 0.5 -50 0.5 0 0', async (run) => {
        const up = await run('goToSurface');
        return !up.done && up.text.includes('but between high walls') && up.turned < 400 ? null : tell(up);
    }],
    'out of a cave': [[cave], start.cave, async (run) => {
        const up = await run('goToSurface');
        return up.done && (await status()).y > TOP - 2.1 ? null : tell(up); // the side of what is built is in the open too
    }],
    'out through gravel': [[cave, 'fill -24 -50 -24 24 -47 24 gravel'], start.cave, async (run) => {
        const up = await run('goToSurface');
        return up.done && (await status()).y > TOP - 2.1 ? null : tell(up); // the side of what is built is in the open too
    }],
    'water above': [[cave, 'fill -20 -48 -20 20 -45 20 water'], start.cave, async (run) => {
        const up = await run('goToSurface');
        return !up.done && up.text.includes('because of water') ? null : tell(up);
    }],
    'the owner stops it': [[], start.grass, async (run) => {
        const running = run('digDown', { distance: 10 });
        await until('digging', async () => (await status()).down.includes('key.attack'), 20);
        await sleep(1500);
        await driver('focus_event', { focused: true });
        await driver('move', { x: 500, y: 300 });
        await driver('move', { x: 503, y: 300 });
        const now = await status();
        const { text } = await running;
        return !now.bot && !now.down.length && text.includes('owner took the controls') ? null : `bot ${now.bot}, held ${now.down}: ${text.slice(0, 200)}`;
    }],
    'lava below': [['fill -20 -42 -20 20 -40 20 lava'], start.grass, async (run) => {
        const down = await run('digDown', { distance: 16 });
        return !down.done && down.text.includes('because of lava') && (await status()).y > -39 ? null : tell(down);
    }],
};

export async function run() {
    section('digging down and getting out');
    const app = await connectApp();
    let played = 0;
    for (const [name, [commands, place, play]] of Object.entries(SCENES)) {
        if (only && !only.includes(name)) continue;
        let good = 0;
        const took = [];
        for (let i = 0; i < times; i++) {
            await focus();
            await app.call('stop');
            await server('gamemode creative @a'); // not to be hurt while the ground is made
            // Each on ground of its own, made before it comes there. On the ground of the scene before it remembered the
            // grass that had been over the pit, took that for a roof and dug itself out, and stopped for a cave that was gone
            const far = APART * ++played, area = `${-24 - far} -24 ${24 - far} 24`;
            await server(`forceload add ${area}`);
            await until('the ground to be loaded', async () => (await driver('console', { command: west(ground[0], far) })).text.includes('Successfully'));
            const there = west(place, far);
            for (const line of ['clear @a', 'effect clear @a', ...[...ground.slice(1), ...commands].map(one => west(one, far)), 'kill @e[type=!player]', 'give @a iron_pickaxe 1', 'give @a iron_shovel 1']) await server(line);
            await sleep(4000); // else it sometimes kept the daylight from before there was ground, and placed no torch
            await server(there);
            await server('gamemode survival @a');
            await app.call('resume', { restart_task: false });
            // on a busy machine it can still be where it was, and then it began to dig there
            const [x_there, y_there, z_there] = there.split(' ').slice(2, 5).map(Number);
            const sent = Date.now();
            await until('the player to come there', async () => {
                const { x, y, z } = await status();
                return Math.hypot(x - x_there, y - y_there, z - z_there) < 0.1;
            });
            if (Date.now() - sent > 500) console.log(`      ${name}, time ${i + 1}: came there only after ${Date.now() - sent} ms`);
            await sleep(3000); // until it shows, and the light there is what tells the way out
            const parts = [];
            const wrong = await play(async (...call) => {
                const result = await task(app, ...call);
                parts.push(`${result.seconds} s ${result.turned} deg, ${result.nodded} up and down${result.least < 20 ? ` health ${result.least}` : ''}`);
                return result;
            }).catch(error => error.message);
            took.push(parts.join(' + '));
            await server(`forceload remove ${area}`);
            if (wrong === null) {
                good++;
                continue;
            }
            const { x, y, z } = await status();
            console.log(`      ${name}, time ${i + 1}, at ${[x, y, z].map(n => n.toFixed(1)).join(' ')}: ${wrong}`);
            await driver('screenshot', { name: `dig-${name.replaceAll(' ', '-')}-${i + 1}.png` });
        }
        check(`${name}, ${good} of ${times}`, good === times, took.join('; '));
    }
    await focus();
    await home();
}
