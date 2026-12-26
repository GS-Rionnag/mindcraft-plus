// Who may use the graphics card of the machine without a screen. Somebody else needs it for other work, so a game has it only while
// somebody watches it as a video. At any other time the processor draws what is left to draw.

import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export const CARD = '/usr/share/glvnd/egl_vendor.d/10_nvidia.json';
const FIRST_PORT = 27301; // far from those of the games
const MOST_WATCHED = 5; // at once. A game has about 230 MB of the card, and all of ours together may have 1.5 GB
const GAME_MB = 250;
const ENCODER_MB = 300;
const FREE_MB = 2048; // stays free for whoever else needs the card
const ENCODER_PORT = 27320; // one of ours at a time

let ticket = null;
let asks = null;
let went_first = false;
let checks = null; // another game of the same run sets the weight back when it begins or is no longer watched

/** A ticket is a port held open, not a file: two can never have the same one, and it is free again the moment this process ends, however that happens. */
const take = (port) => new Promise(resolve => {
    const server = createServer(socket => socket.destroy());
    server.on('error', () => resolve(null));
    server.listen(port, '127.0.0.1', () => resolve(server.unref()));
});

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
    for (let i = 0; i < MOST_WATCHED && !got; i++) got = await take(first + i);
    if (!got) return false;
    // for all places at once: a game takes its memory only after this, and several may be opened together
    if ((await room() ?? 0) < FREE_MB + (ticket ? 1 : MOST_WATCHED) * GAME_MB + ENCODER_MB) {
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
    clearInterval(checks);
    if (on) checks = setInterval(async () => { if (weightOf(group) !== MANY) await weigh(group, true); }, CHECKS_MS).unref();
    await weigh(group, on);
}

async function weigh(group, on) {
    try {
        await run(...weighs(group, on), { timeout: 5000, env: for_systemd() });
    } catch { /* then it runs like all others */ }
}

const MANY = 10000, ALL = 100;
const CHECKS_MS = 4000;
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

function weightOf(group) {
    try {
        return Number(readFileSync(`/sys/fs/cgroup${group}/cpu.weight`, 'utf8'));
    } catch {
        return null;
    }
}

/** For a test that begins: the one before it may have been killed while somebody watched it. */
export async function likeOthers() {
    const group = ownGroup();
    if (group && weightOf(group) === MANY) await goFirst(false);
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
        if (on_card || opens()) return leave({ watched, opens, still, every });
        giveCardBack();
        await goFirst(false);
    }, every).unref();
}

/** For when the game has left it, or is gone. */
export function giveCardBack() {
    ticket?.close();
    ticket = null;
}
