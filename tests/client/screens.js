// Works in inventory screens in a real client, with the skills but no agent, and counts every item on the server.
//
// Usage: node tests/client/screens.js [--times 5] [--from 6] [--window 4] [--trace] [scene ...]
//
// Each scene is repeated that many times, going round the WINDOWS below, or in one of them, counted from 1. --from is the first round,
// so that a long series can be shared by several games. After each one the items the server has, wherever they are, must add up to what they were before.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { ClientBody } from '../../src/body/client_body.js';
import { ClientLink } from '../../src/body/client_link.js';
import { Notebook } from '../../src/body/remember/notebook.js';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { killAll, seconds, sleep, until } from './lib/checks.js';
import { KEY, driver, endGame, newWorld, pace, press, release, removeWorld, server, startGame, status } from './lib/game.js';
import { RELAY_PORT, game, removeTemp, token } from './lib/places.js';
import { about, checked, part, watchRunner } from './lib/wall.js';

const args = process.argv.slice(2);
const tracing = args.includes('--trace') && args.splice(args.indexOf('--trace'), 1).length > 0;
const times = args.includes('--times') ? Number(args.splice(args.indexOf('--times'), 2)[1]) : 1;
const first_round = args.includes('--from') ? Number(args.splice(args.indexOf('--from'), 2)[1]) - 1 : 0;
const only_window = args.includes('--window') ? Number(args.splice(args.indexOf('--window'), 2)[1]) : 0;

const WINDOWS = [
    { width: 854, height: 480, scale: 2, book: false },
    { width: 1280, height: 760, scale: 3, book: true },
    { width: 854, height: 480, scale: 1, book: true },
    { width: 700, height: 500, scale: 2, book: true }, // so narrow that the open book lies over the slots
    { width: 1280, height: 760, scale: 1, book: false },
];

const link = new ClientLink({ port: RELAY_PORT, token });
let body, runner, real_click;
let clicks = 0;
let opened = 0; // containers

/** A bot that knows nothing but these notes. */
function startBot(notes) {
    link.removeAllListeners();
    body = new ClientBody(link, notes);
    runner = new TaskRunner(body, TASKS);
    watchRunner(runner);
    real_click = body.clickSlot.bind(body);
    body.clickSlot = async (index, options) => {
        clicks++;
        // a hand that slips: every ninth click goes to the slot after the one meant
        const at = body.slips && clicks % 9 === 0 && index >= 0 ? index + 1 : index;
        const began = Date.now();
        const screen = await real_click(at, options);
        await body.after_click?.();
        if (tracing) console.log(`      ${seconds()} click ${at}${at === index ? '' : ` (meant ${index})`} ${JSON.stringify(options ?? {})} ${Date.now() - began} ms, on the cursor ${screen?.carried?.count ?? 0} ${screen?.carried?.name ?? ''}`);
        return screen;
    };
    const real_open = body.containerOpens.bind(body);
    body.containerOpens = async () => {
        const screen = await real_open();
        opened++;
        return screen;
    };
    body.on('control', ({ bot, reason }) => { if (!bot && reason !== 'released' && tracing) console.log(`      control lost: ${reason}`); });
}
startBot();

/** The bot is started again: the game connects anew, and only what is in the folder is left of what it knew. */
async function restartBot(folder) {
    await body.notes.saved();
    startBot(new Notebook(folder));
    link.socket.terminate();
    await until('the game to connect again', () => link.connected && body.state, 15);
}

/** Gives a scene a folder for notes, and a bot without them afterwards. */
async function withNotes(scene) {
    const folder = mkdtempSync(path.join(tmpdir(), 'mindcraft-notes-'));
    try {
        await restartBot(folder);
        await scene(folder);
    } finally {
        await restartBot(null);
        rmSync(folder, { recursive: true, force: true });
    }
}

const run = (name, params) => {
    runner.allow();
    return runner.run(name, params);
};
/** Runs a task that has to go well. */
const good = async (name, params) => {
    const { status: end, message } = await run(name, params);
    if (end !== 'done') throw new Error(`${name} ${JSON.stringify(params)}: ${end}: ${message}`);
    return message;
};
const give = async (...items) => {
    for (const item of items) await server(`give @a ${item}`);
    const names = items.map(item => item.split(' ')[0]);
    await until(`the ${names}`, async () => { const { items: held } = await body.inventory(); return names.every(name => held.some(item => item.name === name)); }, 5);
    await sleep(200); // the game shows a given item on the ground for a moment, where it would be counted twice
};
const all = async () => {
    const { own, screen, ground, boxes } = await driver('items');
    const sum = {};
    for (const part of [own, screen, ground, boxes]) for (const [name, count] of Object.entries(part)) sum[name] = (sum[name] ?? 0) + count;
    return { own, screen, ground, boxes, sum };
};
const text = (counts) => JSON.stringify(Object.fromEntries(Object.entries(counts).filter(([, count]) => count).sort()));
const expect = (what, counts, wanted) => { if (text(counts) !== text(wanted)) throw new Error(`${what}: ${text(counts)}, not ${text(wanted)}`); };

/** The owner's hand, in the middle of a task. */
const OWNER = {
    async key() { await press(KEY.W); await release(KEY.W); },
    async escape() { await press(KEY.ESCAPE); await release(KEY.ESCAPE); },
    async click() { await driver('button', { button: 0, action: 1 }); await driver('button', { button: 0, action: 0 }); },
    async scroll() { await driver('scroll'); },
    async mouse() {
        for (const x of [500, 503, 509]) await driver('move', { x, y: 300 });
    },
};

/** The owner stops a craft at a certain click, and nothing is lost or left. */
async function stopAt(click, hand, params, before) {
    const start = clicks;
    const task = run('craftRecipe', params);
    await until(`click ${click}`, () => clicks - start >= click || !runner.current, 25);
    await sleep(Math.random() * 120);
    await driver('focus_event', { focused: true }); // the owner comes back to the window
    await OWNER[hand]();
    const { status: end } = await task;
    const now = await status();
    if (now.bot || now.down.length) throw new Error(`after ${hand}: bot ${now.bot}, held ${now.down}`);
    if (now.screen && now.screen !== 'PauseScreen') throw new Error(`${now.screen} is open after ${hand} at click ${click}`);
    await sleep(300);
    const { sum, ground, screen } = await all();
    expect(`on the ground after ${hand} at click ${click}`, ground, {});
    expect(`in the screen after ${hand} at click ${click}`, screen, {});
    const { oak_planks = 0, stick = 0, wooden_pickaxe = 0 } = sum;
    if (oak_planks + 3 * wooden_pickaxe !== before.oak_planks || stick + 2 * wooden_pickaxe !== before.stick) throw new Error(`lost after ${hand} at click ${click}: ${text(sum)}`);
    return end;
}

const TABLE = 'setblock 0 -60 3 crafting_table';

/** Does something, and tells how long the player stood before that and how far the head turned. */
async function watched(act, look = () => {}) {
    const began = Date.now(), { x, z } = body.state;
    let moved = Infinity, opened_after = null;
    const watch = (state) => {
        const now = (Date.now() - began) / 1000;
        if (moved === Infinity && Math.hypot(state.x - x, state.z - z) > 0.05) moved = now;
        if (state.screen) opened_after ??= now;
        look(state);
    };
    await driver('motion');
    body.on('state', watch);
    try {
        await act();
    } finally {
        body.off('state', watch);
    }
    const { frames } = await driver('motion'); // ms, yaw and pitch of each
    let turned = 0, first = 0;
    const swings = []; // to one side each, to the right above 0
    for (let i = 3; i < frames.length; i += 3) {
        const step = ((frames[i + 1] - frames[i - 2] + 180) % 360 + 360) % 360 - 180;
        turned += Math.abs(step);
        if (step && Math.sign(step) === Math.sign(swings.at(-1))) swings[swings.length - 1] += step;
        else if (step) swings.push(step);
        if ((frames[i] - frames[0]) / 1000 <= moved) first = turned;
    }
    return { state: body.state, moved, text: `${moved === Infinity ? 'did not walk' : `stood ${moved.toFixed(2)} s, turned ${first.toFixed(0)} degrees by then`}, turned ${turned.toFixed(0)} in all (${swings.filter(swing => Math.abs(swing) >= 5).map(Math.round).join(' ')}), screen open after ${opened_after?.toFixed(2)} s` };
}

/** Each throws when something is not as it should be. round counts from 0. */
const SCENES = {
    async craft() {
        await server('setblock 2 -60 4 crafting_table');
        await give('oak_log 3');
        await good('craftRecipe', { recipe_name: 'oak_planks', num: 3 });
        await good('craftRecipe', { recipe_name: 'stick', num: 1 });
        await good('craftRecipe', { recipe_name: 'crafting_table', num: 1 });
        expect('before the pickaxe', (await all()).sum, { oak_planks: 6, stick: 4, crafting_table: 1 });
        await good('craftRecipe', { recipe_name: 'wooden_pickaxe', num: 1 });
        const { own, sum } = await all();
        expect('at the end', own, { oak_planks: 3, stick: 2, crafting_table: 1, wooden_pickaxe: 1 });
        expect('in all', sum, own);
    },
    /** One task from ten logs to the pickaxe. In every second round it sees a table, in the others it makes its own. */
    async from_logs(round) {
        const sees = round % 2 === 1;
        if (sees) await server('setblock 2 -60 5 crafting_table');
        await give('oak_log 10');
        let opened = 0;
        const { openInventory } = body;
        body.openInventory = () => { opened++; return openInventory.call(body); };
        let message;
        try {
            message = await good('craftRecipe', { recipe_name: 'wooden_pickaxe' });
        } finally {
            delete body.openInventory;
        }
        const { own, sum } = await all();
        expect('at the end', own, { oak_log: sees ? 8 : 7, oak_planks: 3, stick: 2, wooden_pickaxe: 1 });
        expect('in all', sum, own);
        if (opened !== 1) throw new Error(`the inventory was opened ${opened} times`);
        const [, ...at] = message.match(/stands at \((-?\d+), (-?\d+), (-?\d+)\)/) ?? [];
        const [table] = await body.blocksAt([at.map(Number)]);
        if (table?.name !== 'crafting_table') throw new Error(`no table there: ${message}`);
        if (/You placed a crafting table/.test(message) === sees) throw new Error(message);
    },
    /** The owner stops it somewhere between the logs and the pickaxe. */
    async owner_from_logs(round) {
        const sees = round % 2 === 1;
        if (sees) await server('setblock 2 -60 5 crafting_table');
        await give('oak_log 10');
        const hands = Object.keys(OWNER), hand = hands[round % hands.length], click = 1 + round * 2 % 17;
        const start = clicks;
        const task = run('craftRecipe', { recipe_name: 'wooden_pickaxe' });
        await until(`click ${click}`, () => clicks - start >= click || !runner.current, 25);
        await sleep(Math.random() * 120);
        await driver('focus_event', { focused: true });
        await OWNER[hand]();
        const { status: end } = await task;
        if (end !== 'interrupted') throw new Error(`${end}, not stopped by ${hand} at click ${click}`);
        const now = await status();
        if (now.bot || now.down.length || now.screen && now.screen !== 'PauseScreen') throw new Error(`after ${hand}: bot ${now.bot}, held ${now.down}, ${now.screen}`);
        await sleep(300);
        const { sum, ground, screen } = await all();
        expect(`on the ground after ${hand} at click ${click}`, ground, {});
        expect(`in the screen after ${hand} at click ${click}`, screen, {});
        const { oak_log = 0, oak_planks = 0, stick = 0, crafting_table = 0, wooden_pickaxe = 0 } = sum;
        const own_table = !sees && body.memory.nearest('crafting_table', body.state, 6) ? 1 : 0;
        const planks = oak_log * 4 + oak_planks + stick / 2 + (crafting_table + own_table + wooden_pickaxe) * 4;
        if (planks !== 40) throw new Error(`${planks} planks and not 40 after ${hand} at click ${click}: ${text(sum)}`);
    },
    /** What is missing is told, and nothing is touched. */
    async no_wood() {
        await give('oak_log 5', 'iron_block 1');
        const before = clicks;
        const { status: end, message } = await run('craftRecipe', { recipe_name: 'iron_pickaxe' });
        if (end !== 'failed' || !/still need 3 iron_ingot/.test(message)) throw new Error(`${end}: ${message}`);
        if (clicks !== before) throw new Error('it clicked');
        expect('at the end', (await all()).own, { oak_log: 5, iron_block: 1 });
    },
    async slips() {
        body.slips = true;
        try {
            await SCENES.craft();
        } finally {
            body.slips = false;
        }
    },
    async armour() {
        const items = { iron_helmet: 1, iron_chestplate: 1, iron_leggings: 1, iron_boots: 1, shield: 1, leather_helmet: 1, iron_pickaxe: 1 };
        await server('item replace entity @a armor.head with leather_helmet');
        await give('dirt 576', 'iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots', 'shield', 'iron_pickaxe');
        for (const item_name of ['iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots', 'shield']) await good('equip', { item_name });
        const worn = (await body.inventory()).items.filter(({ slot }) => slot >= 36).map(({ name }) => name).sort();
        if (worn.join() !== 'iron_boots,iron_chestplate,iron_helmet,iron_leggings,shield') throw new Error(`worn: ${worn}`);
        await good('equip', { item_name: 'iron_pickaxe' });
        const { items: held, selected } = await body.inventory();
        if (held.find(({ slot }) => slot === selected)?.name !== 'iron_pickaxe') throw new Error('the pickaxe is not in hand');
        expect('in all', (await all()).own, { ...items, dirt: 576 });
    },
    async chest() {
        await server('setblock -2 -60 4 chest[facing=north]');
        await server('item replace block -2 -60 4 container.0 with iron_ingot 64');
        await server('item replace block -2 -60 4 container.13 with iron_ingot 6');
        await server('item replace block -2 -60 4 container.20 with bread 10');
        await give('cobblestone 100', 'coal 12');
        const before = (await all()).sum;
        const seen = await good('viewChest', {});
        if (!/70 iron_ingot/.test(seen) || !/10 bread/.test(seen)) throw new Error(seen);
        await good('takeFromChest', { items: { iron_ingot: 65, bread: 3 } });
        await good('putInChest', { items: { cobblestone: 70, coal: 12 } });
        const { own, boxes, sum } = await all();
        expect('with the player', own, { iron_ingot: 65, bread: 3, cobblestone: 30 });
        expect('in the chest', boxes, { iron_ingot: 5, bread: 7, cobblestone: 70, coal: 12 });
        expect('in all', sum, before);
    },
    /** It looks into chests for iron, is started again, and opens the right one alone. Then the iron is gone. */
    async iron() {
        const right = '8 -60 -6';
        for (const at of ['-6 -60 5', '6 -60 6', '-7 -60 -5', right, '0 -60 -9']) {
            await server(`setblock ${at} chest`);
            await server(`item replace block ${at} container.4 with ${at === right ? 'iron_ingot 20' : 'dirt 9'}`);
        }
        const back = () => server('tp @a 0.5 -60 0.5 0 0');
        await withNotes(async folder => {
            await good('takeFromChest', { items: { iron_ingot: 5 } });
            for (const [has, wanted] of [[10, 'done'], [10, 'failed']]) {
                if (wanted === 'failed') await server(`item replace block ${right} container.4 with air`);
                await body.releaseControl();
                await back();
                await restartBot(folder);
                opened = 0;
                const { status: end, message } = await run('takeFromChest', { items: { iron_ingot: 5 } });
                if (end !== wanted || wanted === 'failed' && !/There is no iron_ingot in the chest at \(8, -60, -6\) any more/.test(message)) throw new Error(`${end}: ${message}`);
                if (opened !== 1 && wanted === 'done') throw new Error(`it opened ${opened} chests`);
                expect('with the player', { iron_ingot: (await all()).own.iron_ingot }, { iron_ingot: has });
            }
        });
    },
    /** Its chest is at the back wall of a house, and after a restart it stands behind that wall or beside the house. */
    async house(round) {
        await server('fill -4 -61 3 4 -57 9 oak_planks hollow');
        await server('fill 0 -60 3 0 -59 3 air');
        await server('setblock 2 -60 8 chest[facing=north]');
        await server('item replace block 2 -60 8 container.4 with iron_ingot 20');
        await withNotes(async folder => {
            await server('tp @a 0.5 -60 5.5 0 0');
            await good('takeFromChest', { items: { iron_ingot: 5 } });
            await body.releaseControl();
            const [x, z] = [[2.5, 11.5], [-7.5, 7.5], [7.5, 9.5], [-1.5, 11.5], [8.5, 4.5]][round % 5];
            await server(`tp @a ${x} -60 ${z} 0 0`);
            await restartBot(folder);
            opened = 0;
            await good('takeFromChest', { items: { iron_ingot: 5 } });
            if (opened !== 1) throw new Error(`it opened ${opened} chests`);
            expect('with the player', (await all()).own, { iron_ingot: 10 });
        });
    },
    /**
     * The owner says that this is home. While the bot is away one thing goes, or nothing does: it walks home, tells the one
     * thing and is silent about the rest. Each round is two visits with a change and four without.
     */
    async home(round) {
        const things = {
            door: ['oak_door', 'fill 0 -60 4 0 -59 4 air', [0, -60, 4], [0, -59, 4]], bed: ['red_bed', 'fill 2 -60 7 2 -60 8 air', [2, -60, 7], [2, -60, 8]],
            chest: ['chest', 'fill -3 -60 8 -2 -60 8 air', [-3, -60, 8], [-2, -60, 8]],
            furnace: ['furnace', 'setblock 3 -60 6 air', [3, -60, 6]], barrel: ['barrel', 'setblock -3 -60 6 air', [-3, -60, 6]],
        };
        const build = async () => {
            for (const command of [
                'fill -4 -61 4 4 -57 9 oak_planks hollow',
                'setblock 0 -60 4 oak_door[facing=south,half=lower]', 'setblock 0 -59 4 oak_door[facing=south,half=upper]',
                'setblock 2 -60 7 red_bed[facing=south,part=foot]', 'setblock 2 -60 8 red_bed[facing=south,part=head]',
                'setblock -3 -60 8 chest[facing=north,type=left]', 'setblock -2 -60 8 chest[facing=north,type=right]',
                'setblock 3 -60 6 furnace[facing=west]', 'setblock -3 -60 6 barrel', 'kill @e[type=item]',
            ]) await server(command);
        };
        await build();
        await withNotes(async folder => {
            const goHome = () => good('goTo', { target: { block_loc: [0, -60, 6] }, closeness: 1 });
            const lookAbout = async () => {
                await body.takeControl();
                for (const yaw of [-60, 60]) {
                    await body.aimAlong(yaw, 20);
                    await sleep(1000);
                }
            };
            await goHome();
            await lookAbout(); // the owner's home is a place it has had a look at
            const { done, text: answer } = body.notes.namePlace('home', [0, -60, 6]);
            if (!done || !/I know 5/.test(answer)) throw new Error(answer);
            const names = Object.keys(things);
            const visits = [null, names[round % 5], null, null, names[(round + 2) % 5], null];
            for (const [i, thing] of visits.entries()) {
                await body.releaseControl();
                await server('tp @a 0.5 -60 -40.5 180 0'); // with its back to the house: of what it watches it says nothing
                await sleep(300);
                if (thing) await server(things[thing][1]);
                await sleep(300);
                if (thing || i % 2) await restartBot(folder); // else it is the same bot that comes back
                await server('tp @a 0.5 -60 -40.5 0 0');
                await goHome();
                await sleep(500);
                // what stands beside the door need not come into view. Then it says nothing, and does when it turns there
                if (thing && !things[thing].slice(2).some(at => body.memory.get(...at))) {
                    if (body.notes.news.length) throw new Error(`told and not seen: ${body.notes.news}`);
                    console.log(`the ${thing} was not in view on the way`);
                    await lookAbout();
                }
                const news = body.notes.news.splice(0);
                const right = thing ? news.length === 1 && news[0].startsWith(`At "home" the ${things[thing][0]} `) && news[0].endsWith('is gone.') : !news.length;
                if (!right) throw new Error(`visit ${i + 1}, without the ${thing}: ${JSON.stringify(news)}`);
                if (!thing) continue;
                await build(); // before its eyes, and it learns that
                await sleep(1500);
                if (body.notes.news.length) throw new Error(`while it was built: ${body.notes.news}`);
            }
            await server('kill @a');
            await until('the death', () => /You died at \(0, -60, \d\)/.test(body.notes.recall(body.state, 'died')), 5);
            await driver('respawn');
            await until('to live again', () => body.state?.dead === false, 10);
        });
    },
    /** With the rule immediate_respawn the player lives again at once. Each death is known all the same, and once. */
    async deaths(round) {
        await withNotes(async () => {
            await server('gamerule immediate_respawn true');
            try {
                const known = () => body.notes.recall(body.state, 'died').match(/You died at \(-?\d+/g)?.map(text => Number(text.split('(')[1])) ?? [];
                const died = [];
                for (let i = 0; i < 10; i++) {
                    const x = 20 + 3 * i + round % 3;
                    await server(`tp @a ${x}.5 -60 0.5 0 0`);
                    await until('to be there', () => Math.floor(body.state?.x) === x && !body.state.dead, 10);
                    await server('kill @a');
                    died.unshift(x);
                    await until(`the death at ${x}`, () => known()[0] === x, 5);
                    await until('to live again', () => body.state?.dead === false && Math.floor(body.state.x) !== x, 10);
                    await sleep(100 * (i % 4));
                    if (known().join() !== died.slice(0, 3).join()) throw new Error(`died at ${died.slice(0, 3)}, and it knows ${known()}`);
                }
            } finally {
                await server('gamerule immediate_respawn false');
            }
        });
    },
    /**
     * It has seen the chest, and then the wall before it. It sets off at once, and does not stop first to look for the
     * chest there. When it did, it never went before 1.45 s. Now it is mostly 0.8, and more in one of 40, when it finds no way at first.
     * Which way it faces and how far the chest is are different each round.
     */
    async behind_wall(round) {
        const far = [10, 20, 30][round % 3], yaw = [-90, 90, 180, -135, 135][round % 5];
        try {
            await server('fill -10 -60 4 6 -57 4 stone');
            await server(`setblock 0 -60 ${far} chest[facing=north]`);
            await server(`item replace block 0 -60 ${far} container.4 with iron_ingot 20`);
            await restartBot(null);
            await server(`tp @a 0.5 -60 ${far - 3.5} 0 10`);
            await until('the chest in view', () => body.memory.get(0, -60, far)?.name === 'chest', 10);
            await server('tp @a 0.5 -60 5.5 0 10'); // and the ground on the way
            await sleep(500);
            await server('tp @a 0.5 -60 0.5 0 0');
            await until('the wall in view', () => body.memory.get(0, -59, 4)?.name === 'stone', 10);
            await server(`tp @a 0.5 -60 0.5 ${yaw} 0`);
            await sleep(1000);
            const { state: end, moved, text: told } = await watched(() => good('takeFromChest', { items: { iron_ingot: 5 } }));
            console.log(`      behind the wall, ${far} blocks, facing ${yaw}: ${told}`);
            expect('with the player', (await all()).own, { iron_ingot: 5 });
            if (Math.hypot(end.x - 0.5, end.z - far - 0.5) > 5) throw new Error('it is not at the chest');
            if (moved > 1.3) throw new Error(`it stood for ${moved.toFixed(2)} s`);
        } finally {
            await server('fill -10 -60 4 6 -57 4 air');
            await server(`setblock 0 -60 ${far} air`);
        }
    },
    /** In a small room it throws out of the doorway behind it, which it has never seen. */
    async doorway(round) {
        await server('fill -3 -60 -3 3 -57 3 stone');
        await server('fill -2 -60 -2 2 -58 2 air');
        await server('fill 0 -60 -3 0 -59 -3 air');
        await server(`tp @a 0.5 -60 0.5 ${round % 2 ? 5 : -5} 0`);
        await give('cobblestone 64');
        await restartBot(null);
        await sleep(1500);
        let free = null;
        const { text: told } = await watched(() => good('discard', { items: { cobblestone: 64 } }), state => { if (state.screen) free ??= !state.target; });
        console.log(`      the doorway: ${told}, ${free ? 'free' : 'NOT free'} before it`);
        expect('on the ground', (await all()).ground, { cobblestone: 64 });
        if (!free) throw new Error('it threw at a wall');
    },
    /** Three double chests side by side: the game tells which halves belong together, so each has one note. */
    async row() {
        for (const x of [-3, -1, 1]) for (const [at, type] of [[x, 'left'], [x + 1, 'right']]) await server(`setblock ${at} -60 5 chest[facing=north,type=${type}]`);
        await server('item replace block -1 -60 5 container.4 with iron_ingot 20');
        await withNotes(async () => {
            for (const x of [-1, 0]) await good('takeFromChest', { items: { iron_ingot: 5 }, chest: { block_loc: [x, -60, 5] } });
            const joined = [-3, -2, -1, 0, 1, 2].map(x => body.memory.get(x, -60, 5)?.joined).join();
            if (joined !== 'east,west,east,west,east,west') throw new Error(`joined: ${joined}`);
            const [note] = body.notes.near(body.state);
            if (body.notes.near(body.state).length !== 1 || note.items.iron_ingot !== 10 || body.notes.chest([0, -60, 5]) !== body.notes.chest([-1, -60, 5])) throw new Error(`notes: ${JSON.stringify(body.notes.near(body.state))}`);
        });
    },
    /** The owner's barrel holds the only iron, and stays shut. */
    async barrel() {
        await server('setblock 4 -60 5 barrel');
        await server('item replace block 4 -60 5 container.0 with iron_ingot 30');
        await withNotes(async folder => {
            await until('the barrel in view', () => body.memory.get(4, -60, 5)?.name === 'barrel', 5);
            const { done, text: answer } = body.notes.forbid([4, -60, 5], 'never take from my barrel');
            if (!done) throw new Error(answer);
            await restartBot(folder);
            opened = 0;
            for (const chest of [undefined, { block_loc: [4, -60, 5] }]) {
                const { status: end, message } = await run('takeFromChest', { items: { iron_ingot: 1 }, ...(chest && { chest }) });
                if (end !== 'failed' || !/never take from my barrel/.test(message)) throw new Error(`${end}: ${message}`);
            }
            if (opened) throw new Error('it opened the barrel');
        });
    },
    async full() {
        await server('setblock 0 -60 3 barrel[facing=up]');
        await server('item replace block 0 -60 3 container.0 with bread 10');
        await give('bread 60', 'dirt 2240');
        const { status: end, message } = await run('takeFromChest', { items: { bread: 10 } });
        if (end !== 'failed' || !/inventory is full: 6 bread/.test(message)) throw new Error(message);
        const { own, boxes, ground } = await all();
        expect('with the player', own, { bread: 64, dirt: 2240 });
        expect('in the barrel', boxes, { bread: 6 });
        expect('on the ground', ground, {});
    },
    async smelt() {
        await server('setblock 2 -60 3 furnace[facing=north]');
        await give('raw_iron 3', 'coal 2');
        await good('smeltItem', { item_name: 'raw_iron', num: 2 });
        expect('with the player', (await all()).own, { iron_ingot: 2, raw_iron: 1, coal: 1 });
    },
    async clear() {
        await server('setblock 2 -60 3 furnace[facing=north]');
        await server('item replace block 2 -60 3 container.0 with raw_iron 5');
        await server('item replace block 2 -60 3 container.1 with coal 3');
        await server('item replace block 2 -60 3 container.2 with iron_ingot 7');
        await sleep(200);
        await good('clearFurnace', {});
        const { own, boxes } = await all();
        expect('with the player', own, { coal: 2, iron_ingot: 7, raw_iron: 5 }); // one coal is burning
        expect('in the furnace', boxes, {});
    },
    async discard() {
        await give('dirt 94', 'stick 3');
        await good('discard', { items: { dirt: 70 } });
        const { own, ground } = await all();
        expect('with the player', own, { dirt: 24, stick: 3 });
        expect('on the ground', ground, { dirt: 70 });
    },
    async owner(round) {
        await server(TABLE);
        await give('oak_planks 9', 'stick 9');
        const hands = Object.keys(OWNER);
        let stopped = 0;
        for (let i = 0; i < 3; i++) {
            const before = (await all()).sum;
            const table = i < 2;
            const params = table ? { recipe_name: 'wooden_pickaxe', num: 2 } : { recipe_name: 'crafting_table', num: 1 };
            if (!table && (before.oak_planks ?? 0) < 4) continue;
            const end = await stopAt(1 + (round * 3 + i * 2) % 7, hands[(round + i) % hands.length], params, { oak_planks: before.oak_planks + 3 * (before.wooden_pickaxe ?? 0), stick: before.stick + 2 * (before.wooden_pickaxe ?? 0) });
            if (end === 'interrupted') stopped++;
            await calm();
        }
        if (!stopped) throw new Error('the owner never came in time');
    },
    /** A server that hears everything 300 ms late. */
    async lag() {
        await server('setblock 2 -60 3 furnace[facing=north]');
        await server('setblock -2 -60 4 chest[facing=north]');
        await server('item replace block -2 -60 4 container.4 with raw_iron 5');
        await server('setblock 0 -60 4 crafting_table');
        await give('oak_planks 5', 'stick 2', 'coal 1');
        await driver('lag', { ms: 300 });
        try {
            await good('takeFromChest', { items: { raw_iron: 1 } });
            await good('craftRecipe', { recipe_name: 'wooden_pickaxe', num: 1 });
            await good('smeltItem', { item_name: 'raw_iron', num: 1 });
            await good('putInChest', { items: { iron_ingot: 1 } });
        } finally {
            await driver('lag', { ms: 0 });
        }
        await sleep(400);
        const { own, boxes, ground } = await all();
        expect('with the player', own, { oak_planks: 2, wooden_pickaxe: 1 });
        expect('in the chest', boxes, { raw_iron: 4, iron_ingot: 1 });
        expect('on the ground', ground, {});
    },
    /** The server undoes a click after 600 ms: what was taken is gone when it hears of the click. */
    async refused() {
        await server('setblock 0 -60 3 chest[facing=north]');
        await server('item replace block 0 -60 3 container.0 with diamond 5');
        await driver('lag', { ms: 600 });
        body.after_click = () => server('item replace block 0 -60 3 container.0 with air');
        try {
            const { status: end, message } = await run('takeFromChest', { items: { diamond: 5 } });
            if (end !== 'failed' || !/server did not allow/.test(message)) throw new Error(`${end}: ${message}`);
            const { items } = await body.inventory();
            if (items.length) throw new Error(`the bot believes it has ${JSON.stringify(items)}`);
        } finally {
            body.after_click = null;
            await driver('lag', { ms: 0 });
        }
        await sleep(700);
        expect('in all', (await all()).sum, {});
    },
    /** The chest is broken while the bot takes things out of it. */
    async broken() {
        await server('setblock 0 -60 3 chest[facing=north]');
        await server('item replace block 0 -60 3 container.0 with bread 10');
        await server('item replace block 0 -60 3 container.9 with coal 30');
        const task = run('takeFromChest', { items: { bread: 3, coal: 7 } });
        await until('something on the cursor', async () => (await all()).screen.bread, 25);
        await server('setblock 0 -60 3 air destroy'); // without destroy the command deletes what is in the chest
        const { status: end, message } = await task;
        if (end !== 'failed') throw new Error(`${end}: ${message}`);
        await sleep(300);
        const { sum, screen } = await all();
        expect('in the screen', screen, {});
        expect('in all', sum, { bread: 10, coal: 30, chest: 1 });
        if ((await status()).screen) throw new Error(`${(await status()).screen} is open`);
    },
    /** The owner stops chest and furnace work at some click, and nothing is lost. */
    async owner_boxes(round) {
        await server('setblock 2 -60 3 furnace[facing=north]');
        await server('setblock -2 -60 4 chest[facing=north]');
        await server('item replace block -2 -60 4 container.4 with bread 10');
        await give('raw_iron 9', 'coal 9', 'cobblestone 40');
        const hands = Object.keys(OWNER);
        const tasks = [['takeFromChest', { items: { bread: 3 } }], ['putInChest', { items: { cobblestone: 13 } }], ['smeltItem', { item_name: 'raw_iron', num: 4 }]];
        for (const [i, [name, params]] of tasks.entries()) {
            const start = clicks;
            const task = run(name, params);
            await until('a click', () => clicks - start >= 1 + (round + i) % 3 || !runner.current, 25);
            await sleep(Math.random() * 120);
            const hand = hands[(round + i) % hands.length];
            await driver('focus_event', { focused: true });
            await OWNER[hand]();
            const { status: end } = await task;
            if (end !== 'interrupted') throw new Error(`${name} was ${end}, not stopped by ${hand}`);
            const now = await status();
            if (now.bot || now.down.length || (now.screen && now.screen !== 'PauseScreen')) throw new Error(`after ${hand}: bot ${now.bot}, held ${now.down}, ${now.screen}`);
            await sleep(300);
            const { sum, screen, ground } = await all();
            expect(`in the screen after ${name}`, screen, {});
            expect(`on the ground after ${name}`, ground, {});
            const { raw_iron = 0, iron_ingot = 0, coal, ...rest } = sum;
            expect(`in all after ${name}`, { ...rest, iron: raw_iron + iron_ingot }, { bread: 10, cobblestone: 40, iron: 9 });
            if (coal < 8) throw new Error(`${coal} coal`); // one may burn
            await calm();
        }
    },
    /** The owner stops it with an item on the cursor and no other room. */
    async owner_full() {
        await server(TABLE);
        await give('oak_planks 5', 'stick 9', 'dirt 2176');
        await stopAt(3, 'key', { recipe_name: 'wooden_pickaxe', num: 1 }, { oak_planks: 5, stick: 9 });
        if ((await all()).own.dirt !== 2176) throw new Error('dirt was lost');
    },
    /** The owner stops it when nothing has room: the screen stays open, and the next take-over does not close it either. */
    async no_room() {
        await server(TABLE);
        await give('oak_planks 5', 'stick 9', 'dirt 2176');
        const task = run('craftRecipe', { recipe_name: 'wooden_pickaxe', num: 1 });
        await until('the sticks on the cursor', async () => (await all()).screen.stick, 25);
        await server('give @a dirt 64'); // into the slot the sticks were in
        await until('the dirt', async () => (await all()).own.dirt === 2240, 3);
        await driver('focus_event', { focused: true });
        await OWNER.key();
        await task;
        const kept = async (when) => {
            const { sum, ground } = await all();
            expect(`on the ground ${when}`, ground, {});
            expect(`in all ${when}`, sum, { dirt: 2240, oak_planks: 5, stick: 9 });
            const { screen } = await status();
            if (screen !== 'CraftingScreen') throw new Error(`${screen} is open ${when}`);
        };
        await sleep(300);
        await kept('after the owner stopped it');
        const { status: end } = await run('craftRecipe', { recipe_name: 'stick', num: 1 });
        if (end !== 'failed') throw new Error(`the next task: ${end}`);
        await kept('after the next task');
        await server('clear @a dirt');
    },
    /** A menu the server opens in the middle of a craft is not the bot's to use. */
    async not_own() {
        await server(TABLE);
        await give('oak_planks 5', 'stick 9');
        const start = clicks;
        const task = run('craftRecipe', { recipe_name: 'wooden_pickaxe', num: 1 });
        await until('two clicks', () => clicks - start >= 2, 25);
        await driver('foreign_menu');
        await until('the menu', async () => (await status()).screen === 'ContainerScreen', 5);
        await sleep(300);
        const used = clicks;
        if (await body.screen()) throw new Error('the bot has the menu as its own');
        if (!await real_click(0).then(() => false, () => true)) throw new Error('the bot can click in the menu');
        await sleep(700);
        if (clicks !== used) throw new Error('the bot went on clicking');
        const { status: end, message } = await task;
        if (end !== 'failed') throw new Error(`${end}: ${message}`);
        const { own, ground } = await all();
        expect('with the player', own, { oak_planks: 5, stick: 9 });
        expect('on the ground', ground, {});
    },
};

/** Leaves no screen open and the window without focus, or the real mouse passing over it counts as the owner's hand. */
async function calm() {
    if (body.has_control) await body.releaseControl();
    await driver('focus_event', { focused: false });
    for (let i = 0; i < 3 && (await status()).screen; i++) {
        await press(KEY.ESCAPE);
        await release(KEY.ESCAPE);
        await sleep(60);
    }
}

async function reset({ width, height, scale, book }) {
    await calm();
    await driver('resize', { width, height });
    await until('the window size', async () => { const now = await status(); return now.width === width && now.height === height; }, 5);
    await driver('gui_scale', { scale });
    await driver('recipe_book', { open: book });
    for (const command of ['tp @a 0.5 -60 0.5 0 0', 'fill -12 -60 -12 12 -52 12 air', 'fill -12 -61 -12 12 -61 12 grass_block', 'kill @e[type=!player]', 'clear @a', 'tp @a 0.5 -60 0.5 0 0']) await server(command);
    await sleep(400);
    await server('kill @e[type=item]');
    await sleep(100);
}

/** What each scene is about, for the page that shows running tests. */
const ABOUT = {
    craft: 'Crafts in the inventory and at a table',
    from_logs: 'Makes a pickaxe out of ten logs in one go, with the table that takes',
    owner_from_logs: 'The owner stops it on the way from logs to the pickaxe, and nothing is lost',
    no_wood: 'Says what is missing and makes nothing',
    slips: 'Crafts although its hand slips now and then',
    armour: 'Puts on armour and a shield',
    chest: 'Takes things out of a chest and puts others in',
    iron: 'Looks for iron in chests, and after a restart goes straight to the right one',
    house: 'Finds its way in to a chest it knows inside a house',
    behind_wall: 'Goes straight to a chest it knows behind a wall',
    doorway: 'Throws out of the doorway behind it',
    row: 'Tells three double chests in a row apart',
    barrel: 'Leaves the barrel of the owner shut',
    deaths: 'Dies ten times and lives again at once, and knows where each time',
    home: 'Comes home, and tells of the one thing that is gone, or says nothing',
    full: 'Works in a chest with full pockets',
    smelt: 'Smelts in a furnace',
    clear: 'Empties a furnace',
    discard: 'Throws things away',
    owner: 'The owner stops it in the middle of crafting, and nothing is lost',
    lag: 'Crafts on a slow server',
    refused: 'The server takes a click back',
    broken: 'The chest is broken while the bot uses it',
    owner_boxes: 'The owner stops it at a chest or furnace, and nothing is lost',
    owner_full: 'The owner stops it with an item on the cursor and full pockets',
    no_room: 'Stopped with no room for the item on the cursor',
    not_own: 'The server opens a menu that is not for the bot',
};

async function main() {
    const chosen = args.length ? args : Object.keys(SCENES);
    about('The bot works in inventory screens, chests and furnaces, and no item may be lost');
    await link.listen();
    await startGame();
    await driver('pause_unfocused', { on: false }); // the server stands still in a paused game
    await driver('focus_event', { focused: false });
    await newWorld();
    await until('the body', () => body.state, 30);
    for (const command of ['difficulty easy', 'gamerule spawn_mobs false', 'gamerule random_tick_speed 0', 'time set noon']) await server(command);
    console.log(`the world is ready after ${seconds()} s`);
    let failures = 0;
    for (const [i, name] of chosen.entries()) {
        part({ n: i + 1, of: chosen.length, name: name.replaceAll('_', ' '), about: ABOUT[name] });
        let went_well = 0;
        const took = [];
        let disturbed = 0;
        for (let round = first_round; round < first_round + times; round++) {
            const focus_changes = (await status()).outside_focus.length;
            const window = WINDOWS[only_window ? only_window - 1 : round % WINDOWS.length];
            let began = Date.now();
            let wrong = null;
            try {
                await reset(window);
                began = Date.now();
                await SCENES[name](round);
            } catch (error) {
                wrong = error.message;
            }
            // the real mouse and keyboard are the owner's when the window gets the real focus, and that is no fault of the bot
            if (wrong !== null && disturbed < 5 && (await status()).outside_focus.length > focus_changes) {
                disturbed++;
                console.log(`      ${name} ${round + 1} is done again, someone else changed the focus of the window: ${wrong}`);
                round--;
                continue;
            }
            took.push(((Date.now() - began) / 1000).toFixed(1));
            if (wrong === null) {
                went_well++;
                continue;
            }
            console.log(`FAIL  ${name} ${round + 1} in ${JSON.stringify(window)}: ${wrong}\n      ${JSON.stringify(await status()).slice(0, 300)}`);
            await driver('screenshot', { name: `screens-${name}-${round + 1}.png` });
        }
        failures += times - went_well;
        checked(ABOUT[name] ?? name, went_well === times, `${went_well} of ${times} times`);
        console.log(`${went_well === times ? 'PASS' : 'FAIL'}  ${name}: ${went_well} of ${times}  [${took.join(', ')} s]${disturbed ? `, ${disturbed} disturbed and done again` : ''}`);
    }
    console.log(`      ${await pace()}`);
    const { outside_focus } = await status();
    if (outside_focus.length) console.log(`      someone else changed the focus of the window: ${outside_focus.join(', ')}`);
    return failures;
}

async function play() {
    let failures = 1;
    try {
        failures = await main();
    } catch (error) {
        console.log('FAIL ', error.message);
    }
    endGame();
    killAll();
    await sleep(500);
    removeWorld();
    removeTemp();
    console.log(`${failures ? `${failures} FAILED` : 'All passed'}, ${clicks} clicks, ${seconds()} s. Screenshots: ${path.join(game, 'screenshots')}`);
    process.exit(failures ? 1 : 0);
}

play().catch(error => {
    console.error(error);
    process.exit(1);
});
