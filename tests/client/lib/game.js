// The test client: starting it, the owner's hands in it, and the state of the game.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { buildClient } from './build.js';
import { CARD, giveCardBack, hasCard, roomForFilm } from './card.js';
import { kill, sleep, start, until } from './checks.js';
import { DRIVER_PORT, RELAY_PORT, game, no_display, tempFile, token, windowless } from './places.js';
import { givesVideo, said, showGame } from './wall.js';

export { buildClient, windowless };

export const KEY = { ONE: 49, A: 65, W: 87, T: 84, BACKSPACE: 259, TAB: 258, ENTER: 257, ESCAPE: 256, SLASH: 47, LEFT_ALT: 342, LEFT_WINDOWS: 343 };
export const ALT = 4;

let send = null; // null until the game has connected
let client = null;
let world = null;
let server_socket = null;
let listening = false;
const last = { at: 0, answer: null }; // the newest state of the game
// A game keeps about 300 MB. What it took while it started is given back, since many games run beside each other
const JVM = ['-Xms64m', '-Xmx1200m', '-XX:MaxHeapFreeRatio=25', '-XX:MinHeapFreeRatio=10', '-XX:G1PeriodicGCInterval=15000',
    ...(process.env.CLIENT_TEST_JVM?.split(' ').filter(option => option) ?? [])]; // more options for java, to try them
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
        send = (op, params, { patient = false, within = ANSWER_S } = {}) => new Promise((resolve, reject) => {
            if (socket.destroyed) return reject(new Error(`${op}: ${why}`));
            // a game that hangs keeps its connection open, and would hold the test and its place in the queue for good. Whoever
            // only looks on (patient) does not end it
            const hung = patient ? null : setTimeout(() => {
                why = `the game hung, with no answer for ${within} s`;
                socket.destroy(); // which tells all who wait
                kill(client);
            }, within * 1000);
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

/** Asks the second mod in the client for something. The ops are in client-mod/src/dev, DevDriver.java. @param {{within: number}} [options] - seconds, after which a game that did not answer is ended */
export function driver(op, params = {}, options = {}) {
    return ask(op, params, options);
}

async function ask(op, params, options) {
    if (!send) throw new Error(`${op}: the game is not running`);
    const answer = await send(op, params, options);
    if (op === 'status') Object.assign(last, { at: Date.now(), answer });
    return answer;
}

/** What the game is told by its surroundings when it has no window. */

function surroundings(film) {
    const pace = process.env.MINDCRAFT_TESTS_PACE; // a folder, where a machine that runs many games wants to know how they run
    return { ...drawing(film), ...(pace ? { MINDCRAFT_DEV_PACE_FILE: path.join(pace, `${process.pid}.json`) } : {}) };
}

function drawing(film) {
    if (!windowless) return {};
    // sound goes nowhere, by the sound library's own way for that
    const env = { MINDCRAFT_DEV_WINDOWLESS: '1', ALSOFT_DRIVERS: 'null' };
    if (!no_display) return env;
    // the processor is too slow for a film
    if (film) return { ...env, MINDCRAFT_DEV_NO_DISPLAY: '1', MINDCRAFT_DEV_CARD: '1', __EGL_VENDOR_LIBRARY_FILENAMES: CARD };
    // the processor does what is left to draw, even if the machine has a graphics card: that may be busy with something else.
    // It has both drivers, since it goes over to the card while somebody watches a video. The driver of the card would start a thread of
    // its own if it were not told not to, which brings nothing here
    return { ...env, MINDCRAFT_DEV_NO_DISPLAY: '1', LIBGL_ALWAYS_SOFTWARE: '1', GALLIUM_DRIVER: 'llvmpipe', LP_NUM_THREADS: '2', __GL_THREADED_OPTIMIZATIONS: '0', EGL_PLATFORM: 'surfaceless',
        __EGL_VENDOR_LIBRARY_FILENAMES: `/usr/share/glvnd/egl_vendor.d/50_mesa.json:${CARD}` };
}

/** How long the start took, in seconds: the build, java until the game has connected, and the game until its title screen. */
export const took = {};

/**
 * Opens the client and waits for the title screen.
 * @param {string[]} options - lines for options.txt, over the usual ones.
 * @param {string[]} args - for gradlew, before the task.
 * @param {Object} built - what buildClient gave, if it is built already.
 * @param {boolean} film - whether the op "tape" will be asked for a film. Without it a machine that has no screen draws too slowly for one.
 * @param {number[]} size - of the window, and so of what is drawn.
 */
export async function startGame({ options = [], args = [], built, film = false, size = [960, 540] } = {}) {
    if (film && no_display && !existsSync(CARD)) throw new Error('No film can be made here: there is neither a screen nor an NVIDIA graphics card.');
    if (film && spawnSync('ffmpeg', ['-version']).status !== 0) throw new Error('No film can be made here: ffmpeg is not installed.');
    if (film && no_display) await roomForFilm();
    listen();
    const look = (op, params) => ask(op, params, { patient: true });
    showGame({ status: () => look('status', {}), last, look, screenshots: path.join(game, 'screenshots') });
    mkdirSync(game, { recursive: true });
    // quiet, no welcome screens, and pausing when unfocused as in a normal game. A game nobody touches for a minute would make only 30 frames a second
    writeFileSync(path.join(game, 'options.txt'), ['onboardAccessibility:false', 'pauseOnLostFocus:true', 'soundCategory_master:0.0',
        'tutorialStep:none', 'renderDistance:6', 'narrator:0', 'skipMultiplayerWarning:true', 'maxFps:60',
        'inactivityFpsLimit:"minimized"', ...options].join('\n') + '\n');
    built ??= await buildClient({ args });
    took.build = built.seconds;
    await open(built, film, size);
    givesVideo(no_display && hasCard());
}

async function open(built, film, [width, height]) {
    let began = Date.now();
    const mine = client = start(built.java, [`@${built.file}`, ...JVM, built.main, ...built.args, '--username', 'TestOwner', '--width', String(width), '--height', String(height)], { cwd: game,
        env: { ...process.env, ...surroundings(film), MINDCRAFT_CLIENT_FILE: tempFile('mod.json', { port: RELAY_PORT, token }), MINDCRAFT_DEV_PORT: DRIVER_PORT } });
    mine.on('exit', code => { // another one may have been started by then
        mine.gone = true;
        if (!mine.ending) console.log(mine.text.slice(-3000), '\nThe client exited with', code);
    });
    await until('the game window', () => { if (client.gone) throw new Error('The client did not start.'); return send; }, 150);
    took.java = (Date.now() - began) / 1000;
    began = Date.now();
    await until('the title screen', async () => { const now = await status(); return now.screen === 'TitleScreen' && !now.overlay; }, 60);
    took.title = (Date.now() - began) / 1000;
}

export const gameRuns = () => !!client && !client.gone && !!send && !server_socket.destroyed;

/** Closes the client, so that another can be started, and deletes its world. */
export async function stopGame() {
    endGame();
    server_socket?.destroy(); // the second mod closes the game when the test is gone
    send = null;
    await until('the game to close', () => !client || client.gone, 30).catch(() => kill(client));
    givesVideo(false);
    giveCardBack();
    removeWorld();
}

/** From now on it is no news that the client exits. */
export function endGame() {
    if (client) client.ending = true;
}

/** Ends the client from outside, as a crash would. */
export async function killGame() {
    endGame();
    kill(client);
    await until('the game to be gone', () => client.gone, 15);
}

/** Deletes the world that was made, once the game is gone. */
export function removeWorld() {
    if (world) rmSync(path.join(game, 'saves', world), { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
}

/** Makes a world and joins it: flat, or with a seed one of hills and rivers. */
export async function newWorld(seed) {
    world = `test-${Date.now()}`;
    const began = Date.now();
    await driver('world', { name: world, seed });
    await until('the world', async () => (await status()).x !== undefined, 60);
    took.world = (Date.now() - began) / 1000;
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
/** In words, how evenly the game ran since this was last asked. One that lags is no fair test of the bot. */
export async function pace() {
    const { frames, ticks, server, drawn } = await driver('pace');
    const says = ({ half, p95, p99, most }) => `half in ${half} ms, 95% in ${p95}, 99% in ${p99}, all in ${most}`;
    return `ticks 50 ms apart: ${says(ticks)}; frames: ${says(frames)}; work of the world in a tick: ${says(server)}${windowless && drawn ? `; ${drawn} pictures were drawn, which cost time` : ''}`;
}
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
// A look takes a few milliseconds of each tick, so an answer that takes 7 s on a quiet PC took over 15 on a busy machine
export const bot = (on, limit = 30) => until(`control to be the ${on ? 'bot' : 'owner'}'s`, async () => { const now = await status(); return now.bot === on && now; }, limit);

/** Puts the player where every topic begins, facing south. */
export const home = async () => {
    await server('tp @a 0.5 -60 0.5 0 0');
    await sleep(300);
};
