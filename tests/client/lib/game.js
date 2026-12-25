// The test client: starting it, the owner's hands in it, and the state of the game.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { sleep, start, until } from './checks.js';
import { DRIVER_PORT, RELAY_PORT, game, mod, tempFile, token } from './places.js';

export const KEY = { W: 87, T: 84, TAB: 258, ENTER: 257, ESCAPE: 256, SLASH: 47, LEFT_ALT: 342, LEFT_WINDOWS: 343 };
export const ALT = 4;

let send = null; // null until the game has connected
let client = null;
let world = null;

function listen() {
    const waiting = new Map();
    let next = 1;
    const server = createServer(socket => {
        socket.on('error', () => {});
        const lines = createInterface({ input: socket });
        lines.on('error', () => {}); // the game closed
        lines.on('line', line => {
            const answer = JSON.parse(line);
            waiting.get(answer.id)(answer);
            waiting.delete(answer.id);
        });
        // whoever waits for a game that is gone would wait forever
        socket.on('close', () => {
            for (const settle of waiting.values()) settle({ error: 'the game closed' });
            waiting.clear();
        });
        send = (op, params) => new Promise((resolve, reject) => {
            if (socket.destroyed) return reject(new Error(`${op}: the game closed`));
            waiting.set(next, answer => answer.error ? reject(new Error(`${op}: ${answer.error}`)) : resolve(answer));
            socket.write(JSON.stringify({ id: next++, op, ...params }) + '\n');
        });
    });
    server.listen(DRIVER_PORT, '127.0.0.1');
}

/** Asks the second mod in the client for something. The ops are in client-mod/src/dev, DevDriver.java. */
export function driver(op, params = {}) {
    return send ? send(op, params) : Promise.reject(new Error(`${op}: the game is not running`));
}

/** Opens the client and waits for the title screen. */
export async function startGame() {
    listen();
    mkdirSync(game, { recursive: true });
    // quiet, no welcome screens, and pausing when unfocused as in a normal game
    writeFileSync(path.join(game, 'options.txt'), ['onboardAccessibility:false', 'pauseOnLostFocus:true', 'soundCategory_master:0.0',
        'tutorialStep:none', 'renderDistance:6', 'narrator:0', 'skipMultiplayerWarning:true', 'maxFps:60'].join('\n') + '\n');
    const wrapper = path.join(mod, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
    client = start(`"${wrapper}"`, ['--console=plain', 'runDevClient'], { cwd: mod, shell: true,
        env: { ...process.env, MINDCRAFT_CLIENT_FILE: tempFile('mod.json', { port: RELAY_PORT, token }), MINDCRAFT_DEV_PORT: DRIVER_PORT } });
    client.on('exit', code => {
        client.gone = true;
        if (!client.ending) console.log(client.text.slice(-3000), '\nThe client exited with', code);
    });
    await until('the game window', () => { if (client.gone) throw new Error('The client did not start.'); return send; }, 150);
    await until('the title screen', async () => { const now = await status(); return now.screen === 'TitleScreen' && !now.overlay; }, 60);
}

/** From now on it is no news that the client exits. */
export function endGame() {
    if (client) client.ending = true;
}

/** Deletes the world that was made, once the game is gone. */
export function removeWorld() {
    if (world) rmSync(path.join(game, 'saves', world), { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
}

/** Makes a world and joins it: flat, or with a seed one of hills and rivers. */
export async function newWorld(seed) {
    world = `test-${Date.now()}`;
    await driver('world', { name: world, seed });
    await until('the world', async () => (await status()).x !== undefined, 60);
}

/** Joins a world made before, by another run of the test client. */
export async function oldWorld(name) {
    world = name;
    await driver('open_world', { name });
    await until('the world', async () => (await status()).x !== undefined, 60);
}

/** The world is not deleted at the end, for a run that comes back to it. @returns its name */
export function keepWorld() {
    const name = world;
    world = null;
    return name;
}

export const status = () => driver('status');
/** Runs a command as the server's console would. */
export const server = (command) => driver('server', { command });
export const press = (key, mods = 0) => driver('key', { key, action: 1, mods });
export const release = (key, mods = 0) => driver('key', { key, action: 0, mods });
export const tap = async (key) => { await press(key); await release(key); };

/** Types a command in the game, as the owner would. */
export async function type(text) {
    await tap(KEY.SLASH);
    await until('the chat screen', async () => (await status()).screen === 'ChatScreen');
    await driver('type', { text: text.substring(1) });
    await tap(KEY.ENTER);
}

/** Tells the game that its window has the focus, and leaves the pause menu. */
export async function focus() {
    await driver('focus_event', { focused: true });
    if ((await status()).screen === 'PauseScreen') await press(KEY.ESCAPE);
    await until('the game to be on screen', async () => (await status()).screen === null);
}

/** The state of the game when the bot is walking, else false. */
export const walking = async () => {
    const now = await status();
    return now.bot && now.down.includes('key.forward') && now;
};

/** Waits until the bot has the controls, or with false until the owner has. */
export const bot = (on, limit) => until(`control to be the ${on ? 'bot' : 'owner'}'s`, async () => { const now = await status(); return now.bot === on && now; }, limit);

/** Puts the player where every topic begins, facing south. */
export const home = async () => {
    await server('tp @a 0.5 -60 0.5 0 0');
    await sleep(300);
};
