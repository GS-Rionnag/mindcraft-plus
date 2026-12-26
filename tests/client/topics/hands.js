// Digging, picking up, eating and placing. Set HANDS_TIMES to do each scene that many times, and HANDS_SCENES to some of
// their names, as in HANDS_SCENES=tree,eat.

import process from 'node:process';
import { command } from '../lib/agent.js';
import { check, section, sleep, until } from '../lib/checks.js';
import { bot, driver, focus, home, server, status, type } from '../lib/game.js';
import { connectApp, first } from '../lib/outside.js';
import { relay } from '../lib/relay.js';

export const about = 'The bot digs, picks up, eats and places things';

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

/** In peaceful one gets saturated, and that has to go first. How long it takes depends on how long the world has run. */
async function getHungry() {
    const food = () => relay.from_mod.findLast(({ message }) => message.event === 'state').message.food;
    await until('hunger', () => food() <= 14, 20);
    await server('effect clear @a');
}

/** An oak as the game grows it. With 4 logs, as one in three has, its leaves hang at head height. */
const oak = (x, z, logs) => [`fill ${x - 2} ${logs - 63} ${z - 2} ${x + 2} ${logs - 62} ${z + 2} oak_leaves`,
    `fill ${x - 1} ${logs - 61} ${z - 1} ${x + 1} ${logs - 60} ${z + 1} oak_leaves`, `fill ${x} -60 ${z} ${x} ${logs - 61} ${z} oak_log`];

/** What each builds, and what it does: null when it went well, else what went wrong. */
const SCENES = {
    grass: [[], () => collected('grass', 3, 'dirt')],
    dirt: [['fill 2 -60 3 4 -60 3 dirt', 'setblock 3 -59 3 dirt'], () => collected('dirt', 4, 'dirt')],
    tree: [oak(4, 6, 5), () => collected('wood', 5, 'oak_log')],
    'low tree': [oak(4, 6, 4), () => collected('wood', 4, 'oak_log')],
    'trees that touch': [[...oak(4, 6, 4), ...oak(8, 7, 5), ...oak(5, 10, 4)], () => collected('wood', 10, 'oak_log')],
    stone: [['fill -1 -60 4 1 -59 4 stone', 'give @a stick 1', 'give @a wooden_pickaxe 1'], () => collected('stone', 4, 'cobblestone')],
    // nobody can stand where the drop lies then: it is picked up from in front of the hole
    'ore in a wall': [['fill -6 -60 4 6 -55 4 stone', 'setblock 1 -59 4 iron_ore', 'give @a stone_pickaxe 1'], () => collected('iron_ore', 1, 'raw_iron')],
    'ore in a tunnel': [['fill -3 -60 -3 3 -57 9 stone', 'fill 0 -60 -3 0 -59 8 air', 'setblock 1 -59 4 iron_ore', 'give @a stone_pickaxe 1'],
        () => collected('iron_ore', 1, 'raw_iron')],
    sand: [['fill 0 -60 4 0 -58 4 sand'], () => collected('sand', 3, 'sand')],
    'stone without a pickaxe': [['fill -1 -60 4 1 -59 4 stone'], async () => {
        const { done, text } = await task('collectBlocks', { type: 'stone', num: 1 });
        return !done && text.includes('better tool') ? null : flat(text);
    }],
    'lava beside it': [['setblock 1 -60 3 glass', 'setblock 2 -60 4 glass', 'setblock 1 -60 5 glass', 'setblock 0 -60 4 birch_log', 'setblock 1 -60 4 lava'], async () => {
        const { done, text } = await task('collectBlocks', { type: 'birch_log', num: 1 });
        return !done && text.includes('lava is right') ? null : flat(text);
    }],
    eat: [['give @a stone 1', 'give @a bread 3', 'difficulty easy', 'effect give @a hunger 30 255 true'], async () => {
        await getHungry();
        const { done, text } = await task('consume', { item_name: 'bread' });
        await server('difficulty peaceful');
        const [, before, after] = text.match(/from (\d+) to (\d+)/) ?? [];
        return done && await has('bread') === 2 && Number(after) > Number(before) ? null : flat(text);
    }],
    'eat what does no harm': [['give @a potion 1', 'give @a pufferfish 1', 'give @a bread 2', 'difficulty easy', 'effect give @a hunger 30 255 true'], async () => {
        await getHungry();
        const { done, text } = await task('consume', { item_name: 'food' });
        await server('difficulty peaceful');
        const alone = await has('bread') === 1 && await has('pufferfish') === 1 && await has('potion') === 1;
        return done && alone ? null : flat(text);
    }],
    'eat berries over grass': [['give @a sweet_berries 3', 'difficulty easy', 'effect give @a hunger 30 255 true'], async () => {
        await getHungry();
        await server('tp @a 0.5 -60 0.5 0 60'); // the crosshair on the grass, where a click plants them
        await sleep(200);
        const { done, text } = await task('consume', { item_name: 'sweet_berries' });
        await server('difficulty peaceful');
        const { text: view } = await app.call('view');
        return done && await has('sweet_berries') === 2 && !view.includes('sweet_berry_bush') ? null : flat(text);
    }],
    place: [['give @a stick 1', 'give @a cobblestone 5'], async () => {
        const { done, text } = await task('placeHere', { type: 'cobblestone' });
        const { text: view } = await app.call('view');
        return done && await has('cobblestone') === 4 && /cobblestone: 1 seen/.test(view) ? null : flat(text);
    }],
    // water all around but for the ground its own stone hides, which it saw before the stone came
    'place behind its own stone': [['fill -4 -61 -4 5 -61 5 water', 'fill 0 -61 0 0 -61 2 stone', 'give @a cobblestone 5'], async () => {
        await server('tp @a 0.5 -60 0.5 0 45');
        await sleep(1000);
        await server('setblock 0 -60 1 cobblestone');
        await sleep(300);
        const { done, text } = await task('placeHere', { type: 'cobblestone' });
        return !done && await has('cobblestone') === 5 && /only free ground.*\(0, -60, 2\), where the cobblestone at \(0, -60, 1\) is in the way/.test(text) ? null : flat(text);
    }],
    'place elsewhere': [['fill -4 -61 -4 5 -61 5 water', 'fill 0 -61 0 0 -61 2 stone', 'setblock -2 -61 -1 stone', 'setblock 0 -60 1 cobblestone', 'give @a cobblestone 5'], async () => {
        const { done, text } = await task('placeHere', { type: 'cobblestone' });
        return done && await has('cobblestone') === 4 && /You placed cobblestone on the ground at \(-2, -60, -1\), level with your feet/.test(text) ? null : flat(text);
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

/**
 * How far the head turned, in degrees: all of it, towards blocks that were then dug or clicked, while walking, and the rest,
 * which is looking about. A turn is towards a block when the last thing aimed at before the button went down was that block.
 */
function turning(states_from, asked_from) {
    const asked = relay.asked.slice(asked_from).map(({ after, message }) => ({ after, ...message }));
    const goals = asked.map((ask, i) => {
        if (ask.op !== 'aim' || ask.x === undefined) return false;
        const at = [ask.x, ask.y, ask.z];
        const near = (block) => block && at.every((n, axis) => Math.abs(n - block[axis] - 0.5) <= 0.6);
        // the aims after it, up to the button, are at the same block
        const press = asked.slice(i).find(next => next.op === 'hold' && next.on);
        return !!press && near(press.on) && asked.slice(i, asked.indexOf(press)).every(next => next.op !== 'aim' || next.x !== undefined &&
            [next.x, next.y, next.z].every((n, axis) => Math.abs(n - press.on[axis] - 0.5) <= 0.6));
    });
    const sum = { all: 0, dug: 0, walking: 0, about: 0 };
    let last = null;
    let i = -1;
    let walking = false;
    let useful = false;
    relay.from_mod.slice(states_from).forEach(({ message }, index) => {
        while (i + 1 < asked.length && asked[i + 1].after <= states_from + index) {
            i++;
            if (asked[i].op === 'hold') walking = asked[i].keys.includes('forward');
            else useful = goals[i];
        }
        if (message.event !== 'state' || !message.bot) return;
        if (last) {
            const yaw = ((message.yaw - last.yaw + 540) % 360 - 180) * Math.cos(message.pitch * Math.PI / 180);
            const turned = Math.hypot(yaw, message.pitch - last.pitch);
            sum.all += turned;
            sum[useful ? 'dug' : walking ? 'walking' : 'about'] += turned;
        }
        last = message;
    });
    return sum;
}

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
        const heads = [];
        for (let i = 0; i < times; i++) {
            await build(commands);
            const from = Date.now();
            const marks = [relay.from_mod.length, relay.asked.length];
            const wrong = await play().catch(error => error.message);
            took.push(Math.round((Date.now() - from) / 1000));
            heads.push(turning(...marks));
            if (wrong === null) {
                good++;
                continue;
            }
            const { x, y, z } = await status();
            console.log(`      ${name}, time ${i + 1}, at ${[x, y, z].map(n => n.toFixed(1)).join(' ')}: ${wrong}`);
            await driver('screenshot', { name: `hands-${name.replaceAll(' ', '-')}-${i + 1}.png` });
        }
        const mean = (part) => Math.round(heads.reduce((sum, head) => sum + head[part], 0) / heads.length);
        console.log(`      the head turned ${mean('all')} degrees: ${mean('dug')} to what it then clicked on, ${mean('walking')} while walking, ${mean('about')} looking about`);
        check(`${name}, ${good} of ${times}`, good === times, `${took.join(', ')} s`);
    }
    await focus();
}
