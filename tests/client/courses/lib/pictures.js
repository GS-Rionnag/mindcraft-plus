// Small pictures of what the player sees, taken all through a run. Only those around something worth looking at are kept.

import { sleep } from '../../lib/checks.js';
import { driver } from '../../lib/game.js';

const WIDTH = 320;
const A_SECOND = 2;
const NOW_AND_THEN = 60; // ticks between two that are kept in any case, for what turns out later to matter

/** Takes pictures until stop() is called. */
export function takePictures() {
    const pictures = []; // {tick, jpeg}. tick is the world's
    let last = 0;
    let taking = true;
    const done = (async () => {
        while (taking) {
            const { jpeg, n, tick } = await driver('view', { width: WIDTH, fps: A_SECOND });
            // the same one comes until there is another
            if (jpeg && n !== last) pictures.push({ tick, jpeg });
            last = n ?? last;
            await sleep(100);
        }
    })().catch(() => {}); // the game is gone, which the run finds out itself
    return { pictures, stop: () => { taking = false; return done; } };
}

/** The picture nearest to a tick, or undefined. */
export const nearest = (pictures, tick) => pictures.reduce((best, one) => !best || Math.abs(one.tick - tick) < Math.abs(best.tick - tick) ? one : best, undefined);

/** Those nearest to the ticks wanted, and one now and then from the first tick to the last. */
export function keepFor(pictures, wanted, from, to) {
    const ticks = [...wanted];
    for (let tick = from; tick <= to; tick += NOW_AND_THEN) ticks.push(tick);
    const kept = new Set(ticks.map(tick => nearest(pictures, tick)));
    return pictures.filter(picture => kept.has(picture));
}
