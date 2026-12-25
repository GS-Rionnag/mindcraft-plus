// Digging down and getting out into the open again. DIG_TIMES does each scene that many times, and DIG_SCENES only some.

import process from 'node:process';
import { check, section, sleep, until } from '../lib/checks.js';
import { driver, focus, home, server, status } from '../lib/game.js';
import { connectApp } from '../lib/outside.js';
import { relay } from '../lib/relay.js';

const times = Number(process.env.DIG_TIMES ?? 1);
const only = process.env.DIG_SCENES?.split(',');
const TOP = -30; // of the ground that is built for it, for the flat world is only 4 blocks deep

/** Gives a task as an outside agent and waits for its end: {done, text, turned, seconds, least}. least is the lowest health. */
export async function task(app, name, params = {}) {
    const from = relay.from_mod.length;
    const began = Date.now();
    const started = app.call(name, params);
    await until('the task to start or end', async () => (await status()).bot, 5).catch(() => {});
    await driver('focus_event', { focused: false }); // or the real mouse passing over the window stops it
    let result = await started;
    while (result.text.includes('STILL RUNNING')) result = await app.call('wait');
    const states = relay.from_mod.slice(from).filter(({ message }) => message.event === 'state').map(({ message }) => message);
    let turned = 0;
    for (let i = 1; i < states.length; i++) {
        const yaw = ((states[i].yaw - states[i - 1].yaw + 540) % 360 + 360) % 360 - 180;
        turned += Math.hypot(yaw * Math.cos(states[i].pitch * Math.PI / 180), states[i].pitch - states[i - 1].pitch);
    }
    return { done: result.text.includes('is DONE'), text: result.text.replaceAll('\n', ' '), turned: Math.round(turned),
        seconds: Math.round((Date.now() - began) / 1000), least: Math.min(...states.map(({ health }) => health)) };
}

const ground = ['fill -24 -60 -24 24 -48 24 stone', 'fill -24 -47 -24 24 -35 24 stone', `fill -24 -34 -24 24 ${TOP - 2} 24 dirt`, `fill -24 ${TOP - 1} -24 24 ${TOP - 1} 24 grass_block`];
const cave = 'fill -2 -55 -2 2 -53 2 air';
const start = { grass: `tp @a 0.5 ${TOP} 0.5 0 0`, cave: 'tp @a 0.5 -55 0.5 0 0' };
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
    'lava below': [['fill -20 -42 -20 20 -40 20 lava'], start.grass, async (run) => {
        const down = await run('digDown', { distance: 16 });
        return !down.done && down.text.includes('because of lava') && (await status()).y > -39 ? null : tell(down);
    }],
    'a cave below': [['fill -20 -44 -20 20 -40 20 air'], start.grass, async (run) => {
        const down = await run('digDown', { distance: 16 });
        return !down.done && down.text.includes('because of a drop') && (await status()).y > -39 ? null : tell(down);
    }],
    'out of a cave': [[cave], start.cave, async (run) => {
        const up = await run('goToSurface');
        return up.done && (await status()).y > TOP - 1.1 ? null : tell(up);
    }],
    'out through gravel': [[cave, 'fill -24 -50 -24 24 -47 24 gravel'], start.cave, async (run) => {
        const up = await run('goToSurface');
        return up.done && (await status()).y > TOP - 1.1 ? null : tell(up);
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
};

export async function run() {
    section('digging down and getting out');
    const app = await connectApp();
    for (const [name, [commands, place, play]] of Object.entries(SCENES)) {
        if (only && !only.includes(name)) continue;
        let good = 0;
        const took = [];
        for (let i = 0; i < times; i++) {
            await focus();
            await app.call('stop');
            await server('gamemode creative @a'); // not to be hurt while the ground is made
            for (const line of ['clear @a', 'effect clear @a', ...ground, ...commands, 'kill @e[type=!player]', 'give @a iron_pickaxe 1', 'give @a iron_shovel 1', place]) await server(line);
            await server('gamemode survival @a');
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
            await driver('screenshot', { name: `dig-${name.replaceAll(' ', '-')}-${i + 1}.png` });
        }
        check(`${name}, ${good} of ${times}`, good === times, took.join('; '));
    }
    await focus();
    await server('fill -24 -60 -24 24 -48 24 air');
    await server('fill -24 -47 -24 24 -35 24 air');
    await server('fill -24 -34 -24 24 -30 24 air');
    await home();
}
