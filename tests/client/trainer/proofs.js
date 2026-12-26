// Shows that a recording of trainer-mod is right, in a real test client:
//   node tests/client/trainer/proofs.js replay        the view of each tick and picture comes out of the mouse alone, and the keys as they were held
//   node tests/client/trainer/proofs.js replay --alone     the same without client-mod, with only the owner's hands
//   node tests/client/trainer/proofs.js silent        nothing is written outside a recording, and nothing that is typed
//   node tests/client/trainer/proofs.js crash         a game that is killed loses less than a second
//   node tests/client/trainer/proofs.js long --minutes 60      no movement of a fast mouse is lost, and the memory stays
//   node tests/client/trainer/proofs.js cost          what a picture takes with and without a recording
//   node tests/client/trainer/proofs.js trouble       a key that is held, a field of another mod, a world open to others, faults, a file that is there
//   node tests/client/trainer/proofs.js looks         pictures of the card and the red dot, for a person to look at
// Each plays one game.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { ClientBody } from '../../../src/body/client_body.js';
import { ClientLink } from '../../../src/body/client_link.js';
import { TASKS } from '../../../src/body/skills/index.js';
import { TaskRunner } from '../../../src/body/task_runner.js';
import { useVersion } from '../../../src/utils/mcdata.js';
import { HELD, bits, count as countAll, parts, replay } from '../../../trainer-mod/study/read.js';
import { check, count, killAll, seconds, section, sleep, until } from '../lib/checks.js';
import { RELAY_PORT, game, removeTemp, token } from '../lib/places.js';
import { about } from '../lib/wall.js';
import { F8, TASK, begin, end, leave, made, open, taskWorld } from './game.js';

const args = process.argv.slice(2);
const alone = args.includes('--alone');
const minutes = args.includes('--minutes') ? Number(args[args.indexOf('--minutes') + 1]) : 2;
const SEED = 7; // the land of tests/client/terrain.js
const read = (file) => [...parts(readFileSync(file))];
let lib = null;

/** Follows the keys from their events, as the game does: a screen that opens lets go of all. @returns how many ticks were looked at, and those in which the game had others */
function keysAgain(all) {
    let table = [], down = new Set(), numbered = [], ticks = 0, screen = '';
    const wrong = [];
    const names = { 'key.forward': 'forward', 'key.back': 'back', 'key.left': 'left', 'key.right': 'right', 'key.jump': 'jump', 'key.sneak': 'sneak', 'key.sprint': 'sprint', 'key.attack': 'attack', 'key.use': 'use' };
    const buttons = { 0: 'key.mouse.left', 1: 'key.mouse.right', 2: 'key.mouse.middle' };
    const does = (part) => (part.what === 'button' ? table.find(({ key }) => key === buttons[part.button]) : table[part.key])?.does.map(name => names[name]).filter(name => name) ?? [];
    for (const part of all) {
        if (part.what === 'keys') table = part.list;
        else if (part.what === 'move' || part.what === 'scroll') numbered.push(null);
        else if (part.what === 'key' || part.what === 'button') {
            numbered.push({ before: new Set(down) });
            if (screen === '') for (const name of does(part)) if (part.down) down.add(name); else down.delete(name);
        } else if (part.what === 'ignored') down = numbered[numbered.length - 1 - part.back]?.before ?? down;
        else if (part.what === 'screen') {
            screen = part.kind;
            down = new Set();
        } else if (part.what === 'tick') {
            ticks++;
            const held = bits(HELD, part.held);
            const other = HELD.filter(name => held[name] !== down.has(name));
            if (other.length) wrong.push({ t: part.t, other });
        }
    }
    return { ticks, wrong };
}

async function proveReplay() {
    about('A recording of the bot and of the owner gives the same view and keys again');
    const link = new ClientLink({ port: RELAY_PORT, token });
    useVersion('26.1');
    const body = new ClientBody(link);
    const runner = new TaskRunner(body, TASKS);
    if (!alone) await link.listen();
    lib = await open({ alone });
    const { driver, server, status, press, release, focus } = lib;
    await taskWorld(lib, SEED);
    if (!alone) await until('the body', () => body.state, 30);
    await server('give @a oak_planks 20');
    await driver('motion');
    const file = await begin(lib);
    if (!alone) {
        section('the bot walks');
        for (const [x, z] of [[30, 10], [-20, 25], [10, -30], [35, 35]]) {
            const now = await status();
            runner.allow();
            const said = await runner.run('goTo', { target: { block_loc: [Math.floor(now.x) + x, Math.floor(now.y), Math.floor(now.z) + z] }, closeness: 3 }).catch(error => error.message);
            console.log(`      ${JSON.stringify(said).slice(0, 160)}`);
        }
        section('the owner takes over while it walks');
        const now = await status();
        runner.allow();
        const walk = runner.run('goTo', { target: { block_loc: [Math.floor(now.x) - 40, Math.floor(now.y), Math.floor(now.z)] }, closeness: 3 }).catch(() => {});
        await until('the bot to walk', lib.walking, 20);
        await driver('move', { x: 500, y: 300 });
        await walk;
    }
    section('the owner plays');
    let x = 480, y = 270;
    await focus();
    const W = 87, A = 65, SPACE = 32, E = 69;
    await press(W);
    for (let i = 0; i < 150; i++) {
        x += Math.round(14 * Math.sin(i / 9)) + i % 3;
        y += Math.round(5 * Math.cos(i / 5));
        await driver('move', { x, y });
        if (i % 20 === 5) await press(A);
        if (i % 20 === 11) await release(A);
        if (i % 30 === 7) { await press(SPACE); await release(SPACE); }
        if (i === 60 || i === 90) await driver('button', { button: i === 60 ? 0 : 1, action: 1 });
        if (i === 80 || i === 95) await driver('button', { button: i === 80 ? 0 : 1, action: 0 });
        if (i % 40 === 0) await driver('scroll');
    }
    await release(W);
    await lib.tap(E);
    await sleep(200);
    await driver('move', { x: 400, y: 400 });
    await driver('button', { button: 0, action: 1 });
    await driver('button', { button: 0, action: 0 });
    await lib.tap(E);
    await sleep(200);
    await driver('move', { x: 700, y: 100 });
    await driver('move', { x: 720, y: 120 });
    await server('tp @a ~ ~ ~ 77 12'); // the game turns the head
    await sleep(300);
    await driver('move', { x: 820, y: 100 });
    await sleep(300);
    const truth = await driver('motion');
    await end(lib);

    section('what the recording gives');
    const all = read(file);
    copyFileSync(file, path.join(game, 'replay.mctr'));
    const whole = countAll(all);
    check('it is whole', whole.whole, `${whole.events} events, ${whole.end?.ticks} ticks, ended by ${whole.end?.why}`);
    const again = replay(all);
    check('the view comes out of the mouse alone, in each picture and tick', again.worst === 0 && again.worst_tick === 0 && again.turned > 100,
        `largest error ${again.worst} and ${again.worst_tick} degrees over ${again.pictures} pictures, ${again.turned} of them turned, and ${again.ticks} ticks; the game set the view ${again.given} times`);
    // the test mod wrote the same down by itself: yaw, pitch and flags in samples, and 17 numbers a tick in body, of which 4 are the keys and 9 the tick of the world
    const WIDE = truth.body.length / (truth.samples.length / 3);
    const others = Array.from({ length: truth.samples.length / 3 }, (_, i) => ({ yaw: truth.samples[i * 3], pitch: truth.samples[i * 3 + 1], keys: truth.body[i * WIDE + 4], x: truth.body[i * WIDE + 1], clock: truth.body[i * WIDE + 9] }));
    // side by side from the first tick of the recording on: the clock of the world alone will not do, since the server sets it now and then
    const ticks = all.filter(({ what }) => what === 'tick');
    const from = others.findIndex((_, at) => ticks.slice(0, 5).every((tick, i) => others[at + i]?.clock === tick.clock));
    let compared = 0, far = 0, place = 0, keys = 0;
    for (const [i, tick] of ticks.entries()) {
        const other = others[from + i];
        if (from < 0 || !other) break; // it was asked a little before the end
        compared++;
        far = Math.max(far, Math.abs(tick.yaw - other.yaw), Math.abs(tick.pitch - other.pitch));
        place = Math.max(place, Math.abs(tick.x - other.x));
        if (tick.held !== other.keys) keys++;
    }
    check('another recorder in the same game saw the same', compared > 60 && far <= 0.0052 && place <= 0.00051 && keys === 0,
        `${compared} ticks: view off by ${far.toFixed(4)} at most and place by ${place.toFixed(4)}, where that one rounds to 0.01 and 0.001; other keys in ${keys}`);
    const pressed = keysAgain(all);
    check('the presses and releases give the keys the game had', pressed.wrong.length === 0, `${pressed.ticks} ticks, other keys in ${pressed.wrong.length}${pressed.wrong.length ? `: ${JSON.stringify(pressed.wrong.slice(0, 5))}` : ''}`);
    const by = (bot) => all.filter(part => part.bot === bot).length;
    check('it is known whose hands they were', alone ? by(true) === 0 && by(false) > 150 : by(true) > 500 && by(false) > 150, `${by(true)} events of the bot, ${by(false)} of the owner`);
    if (!alone) check('what the bot was not let have is marked', all.some(({ what }) => what === 'ignored'), `${all.filter(({ what }) => what === 'ignored').length} events`);
    console.log(`      ${(statSync(file).size / 1e6).toFixed(2)} MB for ${(all.at(-1).t / 1e6).toFixed(0)} s`);
}

/** Every file of the game: path and what is in it. */
function disk(folder = game, into = new Map()) {
    for (const one of readdirSync(folder, { withFileTypes: true })) {
        const at = path.join(folder, one.name);
        if (one.isDirectory()) disk(at, into);
        else try { into.set(path.relative(game, at), readFileSync(at)); } catch { /* the game just deleted it */ }
    }
    return into;
}

const SECRET = 'swallowquaddy'; // letters of which several are keys of the game, but not the one that closes an inventory

async function typeSecret() {
    for (const letter of SECRET) await lib.tap(letter.toUpperCase().charCodeAt(0));
    await lib.driver('type', { text: SECRET });
}

async function playALittle() {
    const { driver, press, release } = lib;
    await press(87);
    for (let i = 0; i < 20; i++) await driver('move', { x: 500 + 9 * i, y: 300 });
    await release(87);
}

async function chat() {
    await lib.tap(84);
    await until('the chat', async () => (await lib.status()).screen === 'ChatScreen');
    await typeSecret();
    await lib.tap(257);
    await sleep(200);
}

async function proveSilent() {
    about('Nothing is written down outside a recording, and nothing that is typed');
    lib = await open({ alone });
    const { driver, tap, status, focus, newWorld } = lib;
    // a file that the recorder may not have touched: anything but what the game itself writes
    const traces = () => [...disk()].filter(([name, bytes]) => name.startsWith('trainer') || bytes.toString('latin1', 0, 7) === 'MCTRAIN');

    section('a world without a task');
    await newWorld();
    await focus();
    await tap(297);
    await playALittle();
    await chat();
    check('the key does nothing there', traces().length === 0, traces().map(([name]) => name).join());
    lib.keepWorld();
    await leave(lib);

    section('a world with a task, before the key');
    await taskWorld(lib);
    const before = disk();
    await playALittle();
    await chat();
    await tap(69);
    await until('the inventory', async () => (await status()).screen === 'InventoryScreen');
    await driver('move', { x: 300, y: 300 });
    await tap(256);
    const news = [...disk()].filter(([name, bytes]) => !before.get(name)?.equals(bytes)).map(([name]) => name);
    check('nothing of the trainer is written', traces().length === 0, `the game itself wrote ${news.join(', ') || 'nothing'}`);

    section('typing while it records');
    const file = await begin(lib);
    await playALittle();
    await chat();
    await tap(69); // the inventory, and letters in it: with the recipe book open they could be a search
    await until('the inventory', async () => (await status()).screen === 'InventoryScreen');
    await driver('recipe_book', { open: true });
    await sleep(200);
    await typeSecret();
    await driver('recipe_book', { open: false });
    if (!(await status()).screen) await tap(69);
    await driver('move', { x: 320, y: 280 });
    await driver('button', { button: 0, action: 1 });
    await driver('button', { button: 0, action: 0 });
    await sleep(200);
    await leave(lib); // in the middle, with the inventory open
    const all = read(file);
    let screen = '', typed = 0, moves = 0;
    const letters = new Set();
    for (const part of all) {
        if (part.what === 'screen') screen = part.kind;
        if (part.what === 'key' && screen !== '') typed++;
        if (part.what === 'key' && screen === '') letters.add(all.find(({ what }) => what === 'keys').list[part.key].key.replace('key.keyboard.', ''));
        if (part.what === 'move' && screen === 'inventory') moves++;
    }
    check('no letter typed in the chat or beside the recipe book is in it', !readFileSync(file).includes(SECRET) && ![...letters].some(key => key.length === 1 && !'wte'.includes(key)),
        `keys outside of screens: ${[...letters].join(' ')}; keys in screens: ${typed}; the mouse in the inventory: ${moves}`);
    check('the mouse in the inventory is', moves > 0);
    const last = all.at(-1);
    check('leaving the world ends it', last.what === 'end' && last.why === 'the world was left' && countAll(all).whole, JSON.stringify(last));
    const text = readFileSync(file).toString('latin1');
    check('neither the name of the account nor a path is in it', !text.includes('TestOwner') && !text.includes('/home') && !text.includes(path.basename(game)));

    section('after it ended');
    const ended = readFileSync(file);
    await newWorld();
    await focus();
    await tap(297);
    await playALittle();
    await chat();
    check('the file stays as it is, and there is no other', readFileSync(file).equals(ended) && made().length === 1 && traces().length === 1, made().map(name => path.basename(name)).join());
}

async function proveCrash() {
    about('A game that is killed while it records loses less than a second');
    lib = await open({ alone, load: true });
    await taskWorld(lib, SEED);
    for (let i = 1; i <= 3; i++) {
        const file = await begin(lib);
        writeFileSync(path.join(game, 'load.txt'), `1000 ${i}`);
        await sleep(6000 + 330 * i);
        if (i < 3) { // the way back from a normal end, to see that a next one begins
            await end(lib);
            check(`recording ${i} is whole`, countAll(read(file)).whole);
            await sleep(1000);
            continue;
        }
        const clock = Number(/\d+/.exec((await lib.driver('console', { command: 'time query gametime' })).text)[0]);
        await lib.killGame();
        const all = read(file);
        const last = all.filter(({ what }) => what === 'tick').at(-1);
        const again = replay(all);
        check('it can be read up to the end', all.at(-1).what !== 'end' && clock - last.clock <= 20 && again.worst === 0,
            `the last tick in the file is ${clock - last.clock} before the last one known of the world, and the view comes out of the mouse until then: ${JSON.stringify(again)}`);
    }
}

/** What the load mod counted since it was asked last, and from now on it sends so many movements a second. */
let asks = 0;
function measure(each) {
    asks++;
    rmSync(path.join(game, 'load-says.txt'), { force: true });
    writeFileSync(path.join(game, 'load.txt'), `${each} ${asks}`);
    return until('the load mod to answer', () => { try { return JSON.parse(readFileSync(path.join(game, 'load-says.txt'), 'utf8')); } catch { return null; } }, 10);
}

const RATE = 1000; // movements a second, as a good mouse makes

async function proveCost() {
    about('What recording costs a picture');
    lib = await open({ alone, load: true, options: ['maxFps:260', 'enableVsync:false'] }); // as many pictures as it can
    await taskWorld(lib, SEED);
    const PHASE = 6000, CARD = 31_000; // ms. The card that says where the file is takes time to draw as well, so it has to be gone
    await measure(RATE);
    const means = { off: [], on: [] };
    const rounds = args.includes('--rounds') ? Number(args[args.indexOf('--rounds') + 1]) : 3;
    for (let i = 0; i <= rounds; i++) {
        for (const on of [true, false]) {
            if (on) await begin(lib);
            else await sleep(CARD);
            await measure(RATE);
            await sleep(PHASE);
            const said = await measure(RATE);
            if (i) means[on ? 'on' : 'off'].push(said); // the first round is for java to warm up
            if (on) await end(lib);
        }
    }
    const mean = (list, what) => list.reduce((sum, one) => sum + one[what], 0) / list.length;
    for (const name of ['off', 'on']) console.log(`      ${name}: a picture ${means[name].map(one => (one.mean * 1000).toFixed(1)).join(', ')} microseconds, a movement ${means[name].map(one => one.movement.toFixed(2)).join(', ')}`);
    const picture = (mean(means.on, 'mean') - mean(means.off, 'mean')) * 1000, movement = mean(means.on, 'movement') - mean(means.off, 'movement');
    const all = picture + movement * RATE / 144;
    check('recording costs a picture less than a hundredth of its time', all < 69, `${picture.toFixed(1)} microseconds a picture and ${movement.toFixed(2)} a movement, so ${all.toFixed(1)} of the 6944 that a picture has at 144 a second`);
}

async function proveLong() {
    about('An hour of a fast mouse is recorded without a loss');
    lib = await open({ alone, load: true, options: ['maxFps:120', 'enableVsync:false'] });
    await taskWorld(lib, SEED);
    await lib.server('gamerule advance_time false');
    section(`${minutes} minutes`);
    const file = await begin(lib);
    const memory = [];
    const began = Date.now();
    while (Date.now() - began < minutes * 60_000) {
        await sleep(Math.min(60_000, minutes * 6_000));
        await lib.driver('motion'); // the test mod keeps all movements until it is asked for them, about 2 MB a minute
        const said = await measure(RATE);
        memory.push(said.memory / 1e6);
        if (memory.length % 5 === 1) console.log(`      ${((Date.now() - began) / 60_000).toFixed(0)} min: ${memory.at(-1).toFixed(0)} MB of memory in use, ${(statSync(file).size / 1e6).toFixed(1)} MB in the file`);
    }
    await end(lib);
    const bytes = readFileSync(file);
    const { whole, events, end: last } = countAll(parts(bytes));
    check('every event is there', whole, `${events} events and ${last?.ticks} ticks in ${(last?.t / 6e7).toFixed(1)} minutes`);
    // the load mod makes its movements by a rule from their number: find the first one, and the rest have to follow
    const moves = [];
    for (const part of parts(bytes)) if (part.what === 'move') moves.push([part.dx, part.dy]);
    const rule = (n) => [n * 7919 % 13 - 6, n * 104729 % 7 - 3];
    const fits = (at, n) => rule(n)[0] === moves[at][0] && rule(n)[1] === moves[at][1];
    const from = Array.from({ length: 91 }, (_, n) => n).find(n => Array.from({ length: 200 }, (_, i) => i).every(i => fits(i + 1, n + i)));
    const broken = from === undefined ? -1 : moves.findIndex((_, i) => i > 0 && !fits(i, from + i - 1));
    check('no movement is missing, doubled or changed', from !== undefined && broken < 0, `${moves.length} movements${broken > 0 ? `, the row breaks at ${broken}` : ''}`);
    const again = replay(parts(bytes));
    check('the view comes out of the mouse over all of it', again.worst === 0, `${again.worst} degrees at most over ${again.pictures} pictures`);
    const third = Math.max(1, Math.floor(memory.length / 3));
    const first_part = Math.min(...memory.slice(0, third)), last_part = Math.min(...memory.slice(-third));
    check('the memory does not grow', last_part - first_part < 25, `${first_part.toFixed(0)} MB in the first third and ${last_part.toFixed(0)} in the last`);
    console.log(`      ten minutes are ${(bytes.length / 1e6 / (last.t / 6e8)).toFixed(1)} MB with a mouse that never rests at ${RATE} movements a second`);
    console.log(`      ${await lib.pace()}`);
    if (bytes.length > 60e6) rmSync(file);
}

/** What the load mod does once: a field of another mod in the inventory, a world that is open to others, a fault. */
async function does(word) {
    const file = path.join(game, 'load-does.txt');
    writeFileSync(file, word);
    await until(`the load mod to do ${word}`, () => !existsSync(file), 5);
}

async function proveTrouble() {
    about('A key that is held, a search field of another mod, a world open to others and faults do the recorder no harm');
    lib = await open({ alone, load: true });
    const { driver, tap, press, release, status } = lib;
    await taskWorld(lib, SEED);
    const hold = async (ms) => { // as Windows does: again and again after half a second
        await press(F8);
        await sleep(500);
        for (const from = Date.now(); Date.now() - from < ms - 500; await sleep(33)) await driver('key', { key: F8, action: 2, mods: 0 });
        await release(F8);
        await sleep(300);
    };
    const whys = () => made().map(file => read(file).at(-1)).map(({ what, why }) => what === 'end' ? why : 'runs');

    section('the key is held for two seconds');
    await hold(2000);
    check('that begins one recording and does not end it', made().length === 1 && whys()[0] === 'runs', whys().join());
    await hold(2000);
    check('held again it ends it, and begins none', made().length === 1 && whys()[0] === 'the key', whys().join());
    await sleep(1000);
    await begin(lib);
    await tap(F8);
    await sleep(1200);
    check('within a second of the begin it does nothing', made().length === 2 && whys()[1] === 'runs', whys().join());
    await press(F8); // and the chat opens under the finger
    await sleep(300);
    await tap(84);
    await until('the chat', async () => (await status()).screen === 'ChatScreen');
    await tap(256);
    await sleep(900);
    for (let i = 0; i < 20; i++) { await driver('key', { key: F8, action: 2, mods: 0 }); await sleep(33); }
    await release(F8);
    check('nor does it after a screen was open meanwhile', made().length === 2 && whys()[1] === 'the key', whys().join());

    section('keys in an inventory');
    await sleep(1000);
    const file = await begin(lib);
    const inside = async (keys) => { for (const key of keys) { await tap(key); await sleep(60); } };
    const [W, Q, ONE, SHIFT, F] = [87, 81, 49, 340, 70];
    await tap(69);
    await until('the inventory', async () => (await status()).screen === 'InventoryScreen');
    await inside([W, F, SHIFT, ONE, Q]);
    await does('field');
    await inside([W, F, SHIFT, ONE, Q]);
    await tap(256);
    await sleep(700);
    await tap(F8);
    await sleep(700);
    const all = read(file), table = all.find(({ what }) => what === 'keys').list;
    let screen = '';
    const told = [];
    for (const part of all) {
        if (part.what === 'screen') screen = part.kind;
        if (part.what === 'key' && screen && part.down) told.push(table[part.key].key.replace('key.keyboard.', ''));
    }
    check('only those that do something there are told, and none beside a field of another mod', told.join() === 'left.shift,1,q', told.join());

    section('a world that is open to others');
    await sleep(700);
    const before = made().length;
    await does('opened');
    await tap(F8);
    await sleep(300);
    await driver('screenshot', { name: 'trouble-open.png' });
    check('nothing can be recorded in it', made().length === before);
    await does('closed');
    await begin(lib);
    await sleep(500);
    await does('opened');
    await sleep(700);
    check('and a recording ends when it is opened', whys().at(-1) === 'the world was opened to others', whys().at(-1));
    await does('closed');

    section('faults');
    for (const kind of ['fault', 'draw']) {
        await sleep(1000);
        const broken = await begin(lib);
        await sleep(500);
        await does(kind);
        await sleep(700);
        const end = read(broken);
        check(`a fault (${kind}) ends the recording, by its kind alone, and the game goes on`, end.at(-1).why === 'fault java.lang.NullPointerException' && countAll(end).whole && (await status()).x !== undefined, end.at(-1).why);
        await driver('screenshot', { name: `trouble-${kind}.png` });
    }

    section('a file that is there already');
    await sleep(1000);
    const folder = path.join(game, 'trainer-recordings');
    mkdirSync(folder, { recursive: true });
    const two = (n) => String(n).padStart(2, '0');
    const there = Array.from({ length: 12 }, (_, i) => new Date(Date.now() + i * 1000)).map(at =>
        path.join(folder, `${TASK.id}-${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}.mctr`));
    for (const one of there) writeFileSync(one, 'mine');
    const beside = await begin(lib);
    await sleep(1100);
    await end(lib);
    check('it stays, and the new one has a number', there.every(one => readFileSync(one, 'utf8') === 'mine') && beside.endsWith('-2.mctr') && countAll(read(beside)).whole, path.basename(beside));
}

async function proveLooks() {
    about('What the owner sees of the trainer');
    lib = await open({ alone });
    const { driver, tap } = lib;
    await taskWorld(lib, SEED, { ...TASK, text: `${TASK.text} ${TASK.text} ${TASK.text}` });
    const shot = async (name) => { await sleep(400); await driver('screenshot', { name: `looks-${name}.png` }); };
    await shot('1-card');
    await begin(lib);
    await sleep(2500);
    await shot('2-records');
    await lib.press(258);
    await shot('3-read-again');
    await lib.release(258);
    await tap(290);
    await shot('4-f1');
    await tap(290);
    await tap(69);
    await shot('5-inventory');
    await tap(69);
    await end(lib);
    await shot('6-saved');
    await sleep(2000); // it is written while the game goes on
}

const PROOFS = { replay: proveReplay, silent: proveSilent, crash: proveCrash, cost: proveCost, long: proveLong, trouble: proveTrouble, looks: proveLooks };
const proof = PROOFS[args[0]];
if (!proof) {
    console.error(`Say which: ${Object.keys(PROOFS).join(', ')}`);
    process.exit(2);
}
rmSync(path.join(game, 'trainer-recordings'), { recursive: true, force: true });
for (const name of ['load.txt', 'load-does.txt']) rmSync(path.join(game, name), { force: true });
proof().catch(error => {
    count.failures++;
    console.log('FAIL ', error.stack);
}).then(async () => {
    lib?.endGame();
    killAll();
    await sleep(500);
    rmSync(path.join(game, 'saves'), { recursive: true, force: true });
    removeTemp();
    console.log(`${count.failures} failed of ${count.checks} in ${seconds()} s`);
    process.exit(count.failures ? 1 : 0);
});
