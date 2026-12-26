// Room for a film on the graphics card of the machine without a screen, which somebody else needs for other work.

import { createServer } from 'node:net';
import { sleep } from './checks.js';
import { waitsFor } from './wall.js';

const FIRST_PORT = 27301; // far from those of the games
export const MOST_FILMS = 7; // a filmed game has about 185 MB of the card, and all together may have 1.5 GB
const WAIT_S = 900;

let ticket = null;

const take = (port) => new Promise(resolve => {
    const server = createServer(socket => socket.destroy());
    server.on('error', () => resolve(null));
    server.listen(port, '127.0.0.1', () => resolve(server.unref()));
});

/**
 * Waits until fewer than MOST_FILMS films are made on this computer. A ticket is a port held open, not a file: two can never have the
 * same one, and it is free again the moment this process ends, however that happens.
 */
export async function roomForFilm({ first = FIRST_PORT, most = MOST_FILMS, wait = WAIT_S } = {}) {
    if (ticket) return;
    const over = waitsFor('room on the graphics card');
    try {
        for (const end = Date.now() + wait * 1000; ;) {
            for (let i = 0; i < most && !ticket; i++) ticket = await take(first + i);
            if (ticket) return;
            if (Date.now() > end) throw new Error(`No film can be made now: ${most} others are being made, and the graphics card is not to have more.`);
            await sleep(1000);
        }
    } finally {
        over();
    }
}

/** For when the game that is filmed is gone. */
export function giveRoomBack() {
    ticket?.close();
    ticket = null;
}
