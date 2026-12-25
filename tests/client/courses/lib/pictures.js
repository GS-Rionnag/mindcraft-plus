// Small pictures of what the player sees, taken all through a run. Only those around something worth looking at are kept.

import { sleep } from '../../lib/checks.js';
import { driver } from '../../lib/game.js';

const WIDTH = 320;
const A_SECOND = 2;
const NOW_AND_THEN = 3000; // ms between two that are kept in any case, for what turns out later to matter

/** Takes pictures until stop() is called. A game that cannot take any gives none. */
export function takePictures() {
    const pictures = []; // {at, jpeg}, at by our clock
    let last = 0;
    let taking = true;
    const done = (async () => {
        while (taking) {
            const { jpeg, n } = await driver('view', { width: WIDTH, fps: A_SECOND });
            // the same picture comes until there is another
            if (jpeg && n !== last) pictures.push({ at: Date.now(), jpeg });
            last = n ?? last;
            await sleep(jpeg ? 1000 / A_SECOND / 2 : 50);
        }
    })().catch(() => {});
    return { pictures, stop: () => { taking = false; return done; } };
}

/** The picture nearest to a time, or undefined. */
export const nearest = (pictures, ms) => pictures.reduce((best, one) => !best || Math.abs(one.ms - ms) < Math.abs(best.ms - ms) ? one : best, undefined);

/** Those nearest to the times wanted, and one now and then. @param {Array<{ms, jpeg}>} pictures - ms from the start of the run. */
export function keepFor(pictures, wanted, end) {
    const times = [...wanted];
    for (let ms = 0; ms <= end; ms += NOW_AND_THEN) times.push(ms);
    const kept = new Set(times.map(ms => nearest(pictures, ms)));
    return pictures.filter(picture => kept.has(picture));
}
