// Digging, picking up, eating and placing. Set HANDS_TIMES to do each scene that many times, and HANDS_SCENES to some of
// their names, as in HANDS_SCENES=tree,eat.

import process from 'node:process';
import { command } from '../lib/agent.js';
import { check, section, sleep, until } from '../lib/checks.js';
import { bot, driver, focus, home, server, status, type } from '../lib/game.js';
import { connectApp, first } from '../lib/outside.js';

const times = Number(process.env.HANDS_TIMES ?? 1);
const only = process.env.HANDS_SCENES?.split(',');

export const rules = [
    { match: 'mine some grass', respond: 'Digging. ' + command('collectBlocks', { type: 'grass', num: 2 }) },
    { match: 'get the log', respond: command('collectBlocks', { type: 'wood', num: 1 }) },
];

let app = null;

/** Gives a task as an outside agent, and waits for its end. Unfocused, or the real mouse passing over the window stops it. */
async function task(name, params) {
    const started = app.call(name, params);
    await until('the task to start or end', async () => (await status()).bot, 5).catch(() => {});
    await driver('focus_event', { focused: false });
    let result = await started;
    while (result.text.includes('STILL RUNNING')) result = await app.call('wait');
    return { ...result, done: result.text.includes('is DONE') };
}

async function has(name) {
    const { text } = await app.call('inventory');
    return Number(text.match(new RegExp(`^- ${name}: (\\d+)`, 'm'))?.[1] ?? 0);
}

const flat = (text) => text.replaceAll('\n', ' ').slice(0, 330);
const collected = async (type, num, item) => {
    const { done, text } = await task('collectBlocks', { type, num });
    const count = await has(item);
    return done && count >= num ? null : `${count} ${item}: ${flat(text)}`;
};
const attacking = () => until('digging', async () => (await status()).down.includes('key.attack'), 20);

/** What each builds, and what it does: null when it went well, else what went wrong. */
const SCENES = {
    grass: [[], () => collected('grass', 3, 'dirt')],
    dirt: [['fill 2 -60 3 4 -60 3 dirt', 'setblock 3 -59 3 dirt'], () => collected('dirt', 4, 'dirt')],
    tree: [['fill 2 -58 4 6 -57 8 oak_leaves', 'fill 3 -56 5 5 -55 7 oak_leaves', 'fill 4 -60 6 4 -56 6 oak_log'], () => collected('wood', 5, 'oak_log')],
    stone: [['fill -1 -60 4 1 -59 4 stone', 'give @a stick 1', 'give @a wooden_pickaxe 1'], () => collected('stone', 4, 'cobblestone')],
    sand: [['fill 0 -60 4 0 -58 4 sand'], () => collected('sand', 3, 'sand')],
    'stone without a pickaxe': [['fill -1 -60 4 1 -59 4 stone'], async () => {
        const { done, text } = await task('collectBlocks', { type: 'stone', num: 1 });
        return !done && text.includes('better tool') ? null : flat(text);
    }],
    'lava behind it': [['setblock 1 -60 5 glass', 'setblock -1 -60 5 glass', 'setblock 0 -60 6 glass', 'setblock 0 -60 5 lava',
        'setblock 1 -60 4 glass', 'setblock -1 -60 4 glass', 'setblock 0 -60 4 birch_log'], async () => {
        const { done, text } = await task('collectBlocks', { type: 'birch_log', num: 1 });
        return !done && text.includes('lava') ? null : flat(text);
    }],
    eat: [['give @a stone 1', 'give @a bread 3', 'difficulty easy', 'effect give @a hunger 3 255 true'], async () => {
        await sleep(3300);
        const { done, text } = await task('consume', { item_name: 'bread' });
        await server('difficulty peaceful');
        const [, before, after] = text.match(/from (\d+) to (\d+)/) ?? [];
        return done && await has('bread') === 2 && Number(after) > Number(before) ? null : flat(text);
    }],
    place: [['give @a stick 1', 'give @a cobblestone 5'], async () => {
        const { done, text } = await task('placeHere', { type: 'cobblestone' });
        const { text: view } = await app.call('view');
        return done && await has('cobblestone') === 4 && /cobblestone: 1 seen/.test(view) ? null : flat(text);
    }],
    'the owner stops it in mid-dig': [['setblock 0 -60 3 oak_log'], async () => {
        const running = app.call('collectBlocks', { type: 'wood', num: 1 });
        await attacking();
        await sleep(500);
        await driver('focus_event', { focused: true });
        await driver('move', { x: 500, y: 300 });
        await driver('move', { x: 503, y: 300 });
        const now = await status();
        const { text } = await running;
        await sleep(3000); // longer than the rest of it would have taken
        const logs = await has('oak_log');
        await app.call('resume', { restart_task: false });
        return !now.bot && !now.down.length && text.includes('owner took the controls') && !logs ? null : `bot ${now.bot}, held ${now.down}, ${logs} logs, ${first(text)}`;
    }],
};

async function build(commands) {
    await focus();
    await app.call('stop');
    await server('tp @a 0.5 -60 0.5 0 0');
    for (const line of ['fill -20 -60 -20 20 -48 20 air', 'fill -20 -61 -20 20 -61 20 grass_block', 'fill -20 -63 -20 20 -62 20 dirt',
        'kill @e[type=!player]', 'clear @a', 'effect clear @a', ...commands]) await server(line);
    await home();
    await sleep(400);
}

export async function run() {
    app = await connectApp();
    if (!only) {
        section('/bot, in its own words');
        await build([]);
        await type('/bot mine some grass');
        await bot(true);
        await bot(false, 60);
        const dirt = await has('dirt');
        check('"mine some grass" gives dirt', dirt >= 2, `${dirt} dirt`);

        section('chat in mid-dig');
        await build(['setblock 0 -60 3 oak_log']);
        await type('/bot get the log');
        await attacking();
        await driver('key', { key: 84, action: 1 });
        await driver('key', { key: 84, action: 0 });
        await sleep(300);
        const chatting = await status();
        check('the button is let go while chat is open', chatting.bot && !chatting.down.length, chatting.down.join());
        await driver('key', { key: 256, action: 1 });
        await bot(false, 60);
        check('and it digs on when chat closes', await has('oak_log') === 1);
    }

    section('digging, eating and placing');
    for (const [name, [commands, play]] of Object.entries(SCENES)) {
        if (only && !only.includes(name)) continue;
        let good = 0;
        const took = [];
        for (let i = 0; i < times; i++) {
            await build(commands);
            const from = Date.now();
            const wrong = await play().catch(error => error.message);
            took.push(Math.round((Date.now() - from) / 1000));
            if (wrong === null) {
                good++;
                continue;
            }
            const { x, y, z } = await status();
            console.log(`      ${name}, time ${i + 1}, at ${[x, y, z].map(n => n.toFixed(1)).join(' ')}: ${wrong}`);
            await driver('screenshot', { name: `hands-${name.replaceAll(' ', '-')}-${i + 1}.png` });
        }
        check(`${name}, ${good} of ${times}`, good === times, `${took.join(', ')} s`);
    }
    await focus();
}
