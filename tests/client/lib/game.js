// The test client: starting it, the owner's hands in it, and the state of the game.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { kill, sleep, start, until } from './checks.js';
import { DRIVER_PORT, RELAY_PORT, game, mod, tempFile, token } from './places.js';
import { said, showGame } from './wall.js';

export const KEY = { W: 87, T: 84, TAB: 258, ENTER: 257, ESCAPE: 256, SLASH: 47, LEFT_ALT: 342, LEFT_WINDOWS: 343 };
export const ALT = 4;

let send = null; // null until the game has connected
let client = null;
let world = null;
let server_socket = null;
let listening = false;
const last = { at: 0, answer: null }; // the newest state of the game
const ANSWER_S = 60; // the longest the game is given for one answer. It takes a second or so, and more only while a world loads

function listen() {
    if (listening) return;
    listening = true;
    const waiting = new Map();
    let next = 1;
    const server = createServer(socket => {
        server_socket = socket;
        let why = 'the game closed';
        socket.on('error', () => {});
        const lines = createInterface({ input: socket });
        lines.on('error', () => {}); // the game closed
        lines.on('line', line => {
            const answer = JSON.parse(line);
            waiting.get(answer.id)?.(answer);
            waiting.delete(answer.id);
        });
        // whoever waits for a game that is gone would wait forever
        socket.on('close', () => {
            for (const settle of waiting.values()) settle({ error: why });
            waiting.clear();
        });
        send = (op, params, { patient = false } = {}) => new Promise((resolve, reject) => {
            if (socket.destroyed) return reject(new Error(`${op}: ${why}`));
            // a game that hangs keeps its connection open, and would hold the test and its place in the queue for good. Whoever
            // only looks on (patient) does not end it
            const hung = patient ? null : setTimeout(() => {
                why = `the game hung, with no answer for ${ANSWER_S} s`;
                socket.destroy(); // which tells all who wait
                kill(client);
            }, ANSWER_S * 1000);
            waiting.set(next, answer => {
                clearTimeout(hung);
                if (answer.error) reject(new Error(`${op}: ${answer.error}`));
                else resolve(answer);
            });
            socket.write(JSON.stringify({ id: next++, op, ...params }) + '\n');
        });
    });
    server.listen(DRIVER_PORT, '127.0.0.1');
}

/** Asks the second mod in the client for something. The ops are in client-mod/src/dev, DevDriver.java. */
export function driver(op, params = {}) {
    return ask(op, params);
}

async function ask(op, params, options) {
    if (!send) throw new Error(`${op}: the game is not running`);
    const answer = await send(op, params, options);
    if (op === 'status') Object.assign(last, { at: Date.now(), answer });
    return answer;
}

/**
 * Opens the client and waits for the title screen.
 * @param {string[]} options - lines for options.txt, over the usual ones.
 * @param {string[]} args - for gradlew, before the task.
 */
export async function startGame({ options = [], args = [] } = {}) {
    listen();
    const look = (op, params) => ask(op, params, { patient: true });
    showGame({ status: () => look('status', {}), last, look, screenshots: path.join(game, 'screenshots') });
    mkdirSync(game, { recursive: true });
    // quiet, no welcome screens, and pausing when unfocused as in a normal game
    writeFileSync(path.join(game, 'options.txt'), ['onboardAccessibility:false', 'pauseOnLostFocus:true', 'soundCategory_master:0.0',
        'tutorialStep:none', 'renderDistance:6', 'narrator:0', 'skipMultiplayerWarning:true', 'maxFps:60', ...options].join('\n') + '\n');
    const wrapper = path.join(mod, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
    client = start(`"${wrapper}"`, ['--console=plain', ...args, 'runDevClient'], { cwd: mod, shell: true,
        env: { ...process.env, MINDCRAFT_CLIENT_FILE: tempFile('mod.json', { port: RELAY_PORT, token }), MINDCRAFT_DEV_PORT: DRIVER_PORT } });
    client.on('exit', code => {
        client.gone = true;
        if (!client.ending) console.log(client.text.slice(-3000), '\nThe client exited with', code);
    });
    await until('the game window', () => { if (client.gone) throw new Error('The client did not start.'); return send; }, 150);
    await until('the title screen', async () => { const now = await status(); return now.screen === 'TitleScreen' && !now.overlay; }, 60);
}

export const gameRuns = () => !!client && !client.gone && !!send && !server_socket.destroyed;

/** Closes the client, so that another can be started, and deletes its world. */
export async function stopGame() {
    endGame();
    server_socket?.destroy(); // the second mod closes the game when the test is gone
    send = null;
    await until('the game to close', () => !client || client.gone, 30).catch(() => kill(client));
    removeWorld();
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

export const status = () => driver('status');
/** Runs a command as the server's console would. */
export const server = (command) => driver('server', { command });
export const press = (key, mods = 0) => driver('key', { key, action: 1, mods });
export const release = (key, mods = 0) => driver('key', { key, action: 0, mods });
export const tap = async (key) => { await press(key); await release(key); };

/** Types a command in the game, as the owner would. */
export async function type(text) {
    said('owner', text);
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
