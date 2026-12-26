// Who may use the graphics card of the machine without a screen. Somebody else needs it for other work, so a game has it only while
// somebody watches it as a video. At any other time the processor draws what is left to draw.

import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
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

/** A ticket is a port held open, not a file: two can never have the same one, and it is free again the moment this process ends, however that happens. */
const take = (port) => new Promise(resolve => {
    const server = createServer(socket => socket.destroy());
    server.on('error', () => resolve(null));
    server.listen(port, '127.0.0.1', () => resolve(server.unref()));
});

/** Free memory of the card in MB, 0 if nobody can tell. */
async function free() {
    try {
        return Number((await run('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader,nounits'], { timeout: 5000 })).stdout.split('\n')[0]) || 0;
    } catch {
        return 0;
    }
}

/** Whether this computer has a card for that. */
export const hasCard = () => existsSync(CARD);

/** Whether the game gets the card now, for somebody who watches it. It keeps it until giveCardBack. */
export async function takeCard({ first = FIRST_PORT, room = free } = {}) {
    if (ticket) return true; // it has not left it yet
    for (let i = 0; i < MOST_WATCHED && !ticket; i++) {
        const got = await take(first + i);
        if (ticket) got?.close(); // asked for twice at once
        else ticket = got;
    }
    // for all places at once: a game takes its memory only after this, and several may be opened together
    if (ticket && await room() < FREE_MB + MOST_WATCHED * GAME_MB + ENCODER_MB) giveCardBack();
    return !!ticket;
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
    try {
        const unit = readFileSync('/proc/self/cgroup', 'utf8').match(/\/(mindcrafttests\w*-run-[\w-]+\.scope)$/m)[1];
        await run('systemctl', ['--user', 'set-property', '--runtime', unit, `CPUWeight=${on ? 10000 : 100}`], { timeout: 5000, env: { ...process.env, XDG_RUNTIME_DIR: `/run/user/${process.getuid()}` } });
    } catch { /* there are no groups here */ }
}

/** For when the game has left it, or is gone. */
export function giveCardBack() {
    ticket?.close();
    ticket = null;
}
