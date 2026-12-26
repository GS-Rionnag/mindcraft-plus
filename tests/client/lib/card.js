// Who may use the graphics card of the machine without a screen. Somebody else needs it for other work, so a game takes it only for
// people who may want to watch it.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import process from 'node:process';
import { promisify } from 'node:util';
import { showsBot } from './wall.js';

export const CARD = '/usr/share/glvnd/egl_vendor.d/10_nvidia.json';
const FIRST_PORT = 27301; // far from those of the games
export const MOST_WATCHED = 4; // a game has about 200 MB of the card, and all of ours together may have 1.5 GB
const FOR_SERIES = 2; // of these. A series runs for hours, and nobody could watch anything else
const GAME_MB = 250;
const FREE_MB = 2048; // stays free for whoever else needs the card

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
        return Number((await promisify(execFile)('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader,nounits'], { timeout: 5000 })).stdout.split('\n')[0]) || 0;
    } catch {
        return 0;
    }
}

/** Whether the game that is about to start gets the card, so that it can be watched as a video. It keeps it until giveCardBack. */
export async function mayTakeCard({ first = FIRST_PORT, room = free, wanted = showsBot() && process.env.TEST_WALL !== '0' && existsSync(CARD) } = {}) {
    if (ticket) return true;
    if (!wanted) return false;
    const most = process.env.CLIENT_TEST_SERIES ? FOR_SERIES : MOST_WATCHED;
    for (let i = 0; i < most && !ticket; i++) ticket = await take(first + i);
    if (ticket && await room() < FREE_MB + GAME_MB) giveCardBack();
    return !!ticket;
}

/** For when the game is gone. */
export function giveCardBack() {
    ticket?.close();
    ticket = null;
}
