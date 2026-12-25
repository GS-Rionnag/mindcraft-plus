// Digs, collects, eats and places in a real client, with the skills but no agent.
//
// Usage: node tests/client/hands.js [--times 5] [--trace] [scene ...]
//
// Each scene builds what it needs in a flat survival world and is repeated that many times. See run.js for the client.

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { ClientBody } from '../../src/body/client_body.js';
import { ClientLink } from '../../src/body/client_link.js';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';

const mod = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../client-mod');
const game = path.join(mod, 'run/dev');
const temp = mkdtempSync(path.join(tmpdir(), 'mindcraft-hands-test-'));
const SLOT = 10 * Number(process.env.CLIENT_TEST_SLOT ?? 0);
const LINK_PORT = 8797 + SLOT;
const DRIVER_PORT = 8798 + SLOT;
const args = process.argv.slice(2);
const tracing = args.includes('--trace') && args.splice(args.indexOf('--trace'), 1).length > 0;
const times = args.includes('--times') ? Number(args.splice(args.indexOf('--times'), 2)[1]) : 1;

const sleep = (ms) => new Promise(resolve => { setTimeout(resolve, ms); });
const began = Date.now();
const trace = (...what) => tracing && console.log(`      ${((Date.now() - began) / 1000).toFixed(2)}`, ...what);
const token = randomBytes(32).toString('hex');
let driver = null;
let client = null;

async function until(what, fn, seconds = 15) {
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) {
        const value = await fn();
        if (value) return value;
        await sleep(30);
    }
    throw new Error(`Waited ${seconds} s for: ${what}`);
}

const waiting = new Map();
let next = 1;
createServer(socket => {
    socket.on('error', () => {});
    const lines = createInterface({ input: socket });
    lines.on('error', () => {});
    lines.on('line', line => {
        const answer = JSON.parse(line);
        waiting.get(answer.id)(answer);
        waiting.delete(answer.id);
    });
    driver = (op, params = {}) => new Promise((resolve, reject) => {
        waiting.set(next, answer => answer.error ? reject(new Error(`${op}: ${answer.error}`)) : resolve(answer));
        socket.write(JSON.stringify({ id: next++, op, ...params }) + '\n');
    });
}).listen(DRIVER_PORT, '127.0.0.1');

const status = () => driver('status');
const link = new ClientLink({ port: LINK_PORT, token });
const body = new ClientBody(link);
const runner = new TaskRunner(body, TASKS);
body.on('control', ({ bot, reason }) => { if (!bot && reason !== 'released') trace(`control lost: ${reason}`); });
if (tracing) {
    for (const name of ['aimAt', 'aimAlong', 'hold', 'select', 'view', 'partOf', 'digging']) {
        const real = body[name].bind(body);
        body[name] = async (...given) => {
            const answer = await real(...given);
            trace(name, JSON.stringify(given), ['partOf', 'digging'].includes(name) ? JSON.stringify(answer).slice(0, 110) : '');
            return answer;
        };
    }
}

const server = async (...commands) => {
    for (const command of commands) await driver('server', { command });
};
const run = (name, params) => {
    runner.allow();
    return runner.run(name, params);
};
const has = async (name) => (await body.inventory()).items.filter(item => item.name === name).reduce((sum, item) => sum + item.count, 0);

const TREE = ['fill 2 -58 4 6 -57 8 oak_leaves', 'fill 3 -56 5 5 -55 7 oak_leaves', 'fill 4 -60 6 4 -56 6 oak_log'];

/** Each gives null when it went well, else what did not. */
const SCENES = {
    async buttons() {
        await server('setblock 0 -60 2 oak_log', 'give @a dirt 1');
        await driver('button', { button: 0, action: 1 });
        await body.takeControl('test');
        const taken = await status();
        if (taken.down.length) return `still held after take-over: ${taken.down}`;
        await driver('button', { button: 0, action: 0 });
        await body.aimAt({ x: 0.5, y: -59.5, z: 2.5 });
        await until('the crosshair', () => body.state.aimed && body.state.target?.name === 'oak_log', 5);
        await body.hold(['attack'], [0, -60, 3]);
        await sleep(200);
        if ((await status()).down.length) return 'the button was down for another block';
        await body.hold(['attack'], [0, -60, 2]);
        await until('the button', async () => (await status()).down.join() === 'key.attack', 3);
        for (const slot of [8, 3, 0]) {
            await body.select(slot);
            await until(`slot ${slot}`, async () => (await body.inventory()).selected === slot, 3);
        }
        await body.releaseControl();
        const after = await status();
        return after.down.length ? `held at the end: ${after.down}` : null;
    },
    async grass() {
        const { status: end, message } = await run('collectBlocks', { type: 'grass', num: 3 });
        return end === 'done' && await has('dirt') >= 3 ? null : message;
    },
    async dirt() {
        await server('fill 2 -60 3 4 -60 3 dirt', 'setblock 3 -59 3 dirt');
        const { status: end, message } = await run('collectBlocks', { type: 'dirt', num: 4 });
        return end === 'done' && await has('dirt') >= 4 ? null : `${end}: ${message}`;
    },
    async tree() {
        await server(...TREE);
        const { status: end, message } = await run('collectBlocks', { type: 'wood', num: 5 });
        return end === 'done' && await has('oak_log') === 5 ? null : message;
    },
    async stone() {
        await server('fill -1 -60 4 1 -59 4 stone', 'give @a stick 1', 'give @a wooden_pickaxe 1');
        await until('the pickaxe', () => has('wooden_pickaxe'), 5);
        const { status: end, message } = await run('collectBlocks', { type: 'stone', num: 4 });
        return end === 'done' && await has('cobblestone') >= 4 ? null : message;
    },
    async no_tool() {
        await server('fill -1 -60 4 1 -59 4 stone');
        const { status: end, message } = await run('collectBlocks', { type: 'stone', num: 1 });
        return end === 'failed' && message.includes('better tool') ? null : message;
    },
    async lava() {
        // the only logs: one with lava behind it, and one over the head with gravel on it
        await server('setblock 0 -60 4 birch_log', 'setblock 0 -60 5 lava', 'fill -1 -60 5 1 -60 6 glass', 'setblock 0 -60 5 lava', 'setblock 1 -60 4 glass', 'setblock -1 -60 4 glass');
        const { status: end, message } = await run('collectBlocks', { type: 'birch_log', num: 1 });
        return end === 'failed' && /lava/.test(message) ? null : message;
    },
    async sand() {
        await server('fill 0 -60 4 0 -58 4 sand');
        const { status: end, message } = await run('collectBlocks', { type: 'sand', num: 3 });
        return end === 'done' && await has('sand') === 3 ? null : message;
    },
    async owner() {
        await server('setblock 0 -60 3 oak_log');
        const task = run('collectBlocks', { type: 'wood', num: 1 });
        await until('digging', async () => (await status()).down.includes('key.attack'), 10);
        await sleep(500);
        await driver('focus_event', { focused: true });
        await driver('move', { x: 500, y: 300 });
        await driver('move', { x: 503, y: 300 });
        const now = await status();
        if (now.bot || now.down.length) return `bot ${now.bot}, held ${now.down}`;
        const { status: end } = await task;
        await sleep(3000); // longer than the rest of it would have taken
        return end === 'interrupted' && !await has('oak_log') ? null : `${end}, ${await has('oak_log')} logs`;
    },
    async eat() {
        await server('give @a stone 1', 'give @a bread 3', 'effect give @a hunger 3 255 true');
        await until('hunger', () => body.state.food < 14, 10);
        await server('effect clear @a');
        const { food } = body.state;
        const { status: end, message } = await run('consume', { item_name: 'bread' });
        return end === 'done' && await has('bread') === 2 && body.state.food > food ? null : message;
    },
    async place() {
        await server('give @a stick 1', 'give @a cobblestone 5');
        await until('the blocks', () => has('cobblestone'), 5);
        const { status: end, message } = await run('placeHere', { type: 'cobblestone' });
        if (end !== 'done' || await has('cobblestone') !== 4) return message;
        const { blocks } = await body.view(16);
        return blocks.cobblestone?.count === 1 ? null : `cobblestone seen: ${blocks.cobblestone?.count}`;
    },
};

async function reset() {
    if (body.has_control) await body.releaseControl();
    // unfocused, or the real mouse passing over the window counts as the owner's hand
    await driver('focus_event', { focused: false });
    if ((await status()).screen === 'PauseScreen') await driver('key', { key: 256, action: 1, mods: 0 });
    await server('tp @a 0.5 -60 0.5 0 0', 'fill -20 -60 -20 20 -48 20 air', 'fill -20 -61 -20 20 -61 20 grass_block', 'fill -20 -63 -20 20 -62 20 dirt',
        'kill @e[type=!player]', 'clear @a', 'effect clear @a', 'tp @a 0.5 -60 0.5 0 0');
    await sleep(500);
}

async function main() {
    const chosen = args.length ? args : Object.keys(SCENES);
    await link.listen();
    mkdirSync(game, { recursive: true });
    writeFileSync(path.join(game, 'options.txt'), ['onboardAccessibility:false', 'pauseOnLostFocus:false', 'soundCategory_master:0.0',
        'tutorialStep:none', 'renderDistance:6', 'narrator:0', 'skipMultiplayerWarning:true', 'maxFps:60'].join('\n') + '\n');
    const file = path.join(temp, 'mod.json');
    writeFileSync(file, JSON.stringify({ port: LINK_PORT, token }));
    client = spawn(`"${path.join(mod, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew')}"`, ['--console=plain', 'runDevClient'], { cwd: mod, shell: true,
        stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, MINDCRAFT_CLIENT_FILE: file, MINDCRAFT_DEV_PORT: DRIVER_PORT } });
    let text = '';
    for (const stream of [client.stdout, client.stderr]) stream.on('data', data => { text += data; });
    client.on('exit', () => { client.gone = true; });
    await until('the game window', () => { if (client.gone) throw new Error(`The client did not start.\n${text.slice(-3000)}`); return driver; }, 150);
    await until('the title screen', async () => { const now = await status(); return now.screen === 'TitleScreen' && !now.overlay; }, 60);
    await driver('world', { name: `test-${Date.now()}` });
    await until('the world', async () => (await status()).x !== undefined && body.state, 60);
    await server('difficulty easy', 'gamerule spawn_mobs false', 'gamerule random_tick_speed 0', 'time set noon');
    console.log(`the world is ready after ${Math.round((Date.now() - began) / 1000)} s`);

    let failures = 0;
    for (const name of chosen) {
        let good = 0;
        const took = [];
        for (let i = 0; i < times; i++) {
            await reset();
            const start = Date.now();
            const wrong = await SCENES[name]().catch(error => error.message);
            took.push(((Date.now() - start) / 1000).toFixed(1));
            if (wrong === null) {
                good++;
                continue;
            }
            const { x, y, z, target } = body.state ?? {};
            console.log(`FAIL  ${name} ${i + 1}: ${wrong}\n      at ${x} ${y} ${z}, target ${JSON.stringify(target)}`);
            await driver('screenshot', { name: `hands-${name}-${i + 1}.png` });
        }
        failures += times - good;
        console.log(`${good === times ? 'PASS' : 'FAIL'}  ${name}: ${good} of ${times}  [${took.join(', ')} s]`);
    }
    return failures;
}

async function play() {
    let failures = 1;
    try {
        failures = await main();
    } catch (error) {
        console.log('FAIL ', error.message);
    }
    if (client?.pid) spawnSync('taskkill', ['/PID', String(client.pid), '/T', '/F']);
    await sleep(500);
    rmSync(temp, { recursive: true, force: true });
    console.log(`${failures ? `${failures} FAILED` : 'All passed'} in ${Math.round((Date.now() - began) / 1000)} s`);
    process.exit(failures ? 1 : 0);
}

play().catch(error => {
    console.error(error);
    process.exit(1);
});
