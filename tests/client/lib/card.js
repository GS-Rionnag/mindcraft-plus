// Who may use the graphics card of the machine without a screen. Somebody else needs it for other work, so a game has it only while
// somebody watches it as a video, or while it is filmed. At any other time the processor draws what is left to draw.

import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { promisify } from 'node:util';
import { sleep } from './checks.js';
import { waitsFor } from './wall.js';

const run = promisify(execFile);

export const CARD = '/usr/share/glvnd/egl_vendor.d/10_nvidia.json';
const FIRST_PORT = 27301; // far from those of the games
const PLACES = 5; // at once. A game has about 230 MB of the card, and all of ours together may have 1.5 GB
const GAME_MB = 250;
const ENCODER_MB = 300;
export const MOST_FILMS = 4; // of the places: one more test can always be watched
const WAIT_S = 900;
const FREE_MB = 2048; // stays free for whoever else needs the card
const ENCODER_PORT = 27320; // one of ours at a time

let ticket = null;
let for_film = false;
let asks = null;
let went_first = false;

/** A ticket is a port held open, not a file: two can never have the same one, and it is free again the moment this process ends, however that happens. */
const take = (port) => new Promise(resolve => {
    const server = createServer(socket => socket.destroy());
    server.on('error', () => resolve(null));
    server.listen(port, '127.0.0.1', () => resolve(server.unref()));
});

/**
 * Waits until fewer than MOST_FILMS films are made on this computer. A filmed game has the card from its start to its end, and takes the
 * places from the other end, so that the first is the last one they take.
 */
export async function roomForFilm({ first = FIRST_PORT, most = MOST_FILMS, wait = WAIT_S } = {}) {
    if (ticket) return;
    const over = waitsFor('room on the graphics card');
    try {
        for (const end = Date.now() + wait * 1000; ;) {
            for (let i = 0; i < most && !ticket; i++) ticket = await take(first + PLACES - 1 - i);
            if (ticket) return void (for_film = true);
            if (Date.now() > end) throw new Error(`No film can be made now: ${most} others are being made, and the graphics card is not to have more.`);
            await sleep(1000);
        }
    } finally {
        over();
    }
}

/** Free memory of the card in MB, null if nobody can tell. */
async function free() {
    try {
        return Number((await run('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader,nounits'], { timeout: 5000 })).stdout.split('\n')[0]) || null;
    } catch {
        return null;
    }
}

/** Whether this computer has a card for that. */
export const hasCard = () => existsSync(CARD);

/** Whether the game gets the card now, for somebody who watches it. It keeps it until giveCardBack. Two who ask at once get the same answer. */
export function takeCard({ first = FIRST_PORT, room = free } = {}) {
    asks ??= ask(first, room).finally(() => { asks = null; });
    return asks;
}

async function ask(first, room) {
    let got = ticket; // it may not have left it yet
    for (let i = 0; i < PLACES && !got; i++) got = await take(first + i);
    if (!got) return false;
    // for all places at once: a game takes its memory only after this, and several may be opened together
    if ((await room() ?? 0) < FREE_MB + (ticket ? 1 : PLACES) * GAME_MB + ENCODER_MB) {
        if (!ticket) got.close();
        return false;
    }
    ticket = got;
    return true;
}

/** Calls once when others need the card while it is used. Returns how to end that. */
export function whenNeeded(call, { every = 4000, room = free } = {}) {
    let timer = setTimeout(async function look() {
        const now = await room();
        if (!timer) return;
        if (now !== null && now < FREE_MB) call(); // it does not end because nobody could tell
        else timer = setTimeout(look, every).unref();
    }, every).unref();
    return () => {
        clearTimeout(timer);
        timer = null;
    };
}

/** Whether the card's own encoder is free. Returns how to give it back, or null: then the processor makes the video. */
export async function takeEncoder(port = ENCODER_PORT) {
    const got = await take(port);
    return got && (() => got.close());
}

/**
 * The test somebody watches goes before all others: on a full machine a game does not get to draw 60 pictures a second otherwise.
 * tests/remote/there.mjs gives each run a group of the system, and in this one all of it counts more. Elsewhere this does nothing.
 */
export async function goFirst(on) {
    const group = ownGroup();
    if (!group) return;
    went_first = on;
    try {
        await run(...weighs(group, on), { timeout: 5000, env: for_systemd() });
    } catch { /* then it runs like all others */ }
}

const MANY = 10000, ALL = 100;
const for_systemd = () => ({ ...process.env, XDG_RUNTIME_DIR: `/run/user/${process.getuid()}` });
const weighs = (group, on) => ['systemctl', ['--user', 'set-property', '--runtime', path.basename(group), `CPUWeight=${on ? MANY : ALL}`]];

/** The group of this run, or null: elsewhere there are none. */
export function ownGroup() {
    try {
        return readFileSync('/proc/self/cgroup', 'utf8').match(/^0::(\/.*\/mindcrafttests\w*-run-[\w-]+\.scope)$/m)?.[1] ?? null;
    } catch {
        return null;
    }
}

// a run goes on with its next test in the same group
process.on('exit', () => {
    if (!went_first) return;
    try {
        execFileSync(...weighs(ownGroup(), false), { timeout: 3000, stdio: 'ignore', env: for_systemd() });
    } catch { /* the next test sees to it */ }
});

/** For a test that begins: the one before it may have been killed while somebody watched it. */
export async function likeOthers() {
    const group = ownGroup();
    try {
        if (group && Number(readFileSync(`/sys/fs/cgroup${group}/cpu.weight`, 'utf8')) !== ALL) await goFirst(false);
    } catch { /* it has no weight */ }
}

let leaving = null;

/**
 * Gives the card and the weight back once nobody watches and the game is off the card. It looks until then: somebody may ask for the video
 * meanwhile and not get it, and no other would give them back.
 * @param {function} watched, opens - whether there is a video, and whether somebody is just asking for one
 * @param {function} still - whether the game is on the card
 */
export function leave({ watched, opens, still, every = 1000 }) {
    leaving ??= setTimeout(async () => {
        const on_card = await still();
        leaving = null;
        if (watched()) return; // its end comes here again
        // a film needs the card until the game ends
        if (for_film && !opens()) return void await goFirst(false);
        if (on_card || opens()) return leave({ watched, opens, still, every });
        giveCardBack();
        await goFirst(false);
    }, every).unref();
}

/** For when the game has left it, or is gone. */
export function giveCardBack() {
    ticket?.close();
    ticket = null;
    for_film = false;
}
