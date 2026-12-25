// The learner. It changes tapes at random and keeps the ones that arrive sooner. It knows the keys and the mouse, and is
// told only the score (play.js). Every key is treated alike, so nothing here says what any of them is good for.

import { KEYS } from './physics.js';
import { LIMITS } from './limits.js';
import { legal } from './tape.js';
import { playTape } from './play.js';
import { Way } from './way.js';

export function random(seed) {
    let a = seed >>> 0;
    const next = () => {
        a = a + 0x6D2B79F5 | 0;
        let t = Math.imul(a ^ a >>> 15, 1 | a);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
    next.copy = () => random(a); // the same numbers from here on
    return next;
}

const POPULATION = 40;
const ALL = Object.values(KEYS);

/** Ticks a tape for this course has: enough to walk there, without sprinting, at two thirds of walking speed. */
export function tapeLength(way, course) {
    return Math.ceil(way.left(course.start) / 0.14) + 20;
}

/**
 * @param {Object} options
 * @param {number} options.tries - how many tapes it may play
 * @param {number} [options.allowed] - bits of the keys it may use
 * @param {number} [options.widest] - degrees it may turn the view by in one change
 * @param {{keys: Uint8Array, yaw: Float32Array}} [options.advice] - a tape to begin from instead of random ones
 */
export function learn(course, { seed, tries, allowed = 127, limits = LIMITS, advice = null, widest = 90 }) {
    const chance = random(seed);
    const way = new Way(course);
    const length = tapeLength(way, course);
    const keys_allowed = ALL.filter(bit => bit & allowed);
    const pick = (list) => list[Math.floor(chance() * list.length)];
    // as many short pieces as long ones
    const piece = (longest) => Math.max(1, Math.round(Math.exp(chance() * Math.log(longest))));

    let done = 0, best = null, first = null;
    const curve = [];
    const score = (wish) => {
        done++;
        wish.tape = legal(wish.keys, wish.yaw, course.start.yaw, length, limits);
        wish.result = playTape(course, way, wish.tape);
        if (!first) first = wish;
        if (!best || wish.result.score < best.result.score) {
            best = wish;
            curve.push([done, best.result.score, best.result.arrived]);
        }
        return wish;
    };

    const change = (wish) => {
        const keys = wish.keys.slice(), yaw = wish.yaw.slice();
        const used = Math.min(length, Math.ceil(wish.result?.ticks ?? length) + 1); // what is after the goal does nothing
        const times = 1 + Math.floor(chance() * 3);
        for (let i = 0; i < times; i++) {
            const from = Math.floor(chance() * used);
            const what = chance();
            if (what < 0.55) { // hold or let go of a key for a while
                const bit = pick(keys_allowed), down = chance() < 0.5;
                const to = Math.min(length, from + piece(length));
                for (let t = from; t < to; t++) keys[t] = down ? keys[t] | bit : keys[t] & ~bit;
            } else if (what < 0.8) { // look elsewhere, for a while or from then on
                const to = chance() < 0.5 ? length : Math.min(length, from + piece(length));
                const by = (chance() < 0.5 ? -1 : 1) * 0.15 * Math.exp(chance() * Math.log(widest / 0.15));
                for (let t = from; t < to; t++) yaw[t] += by;
            } else if (what < 0.9) { // do the rest later
                const by = piece(20);
                keys.copyWithin(from + by, from);
                yaw.copyWithin(from + by, from);
            } else { // or sooner
                const by = piece(20);
                keys.copyWithin(from, from + by);
                yaw.copyWithin(from, from + by);
            }
        }
        return { keys, yaw };
    };

    const mix = (a, b) => {
        const at = Math.floor(chance() * length);
        const keys = a.keys.slice(), yaw = a.yaw.slice();
        keys.set(b.keys.subarray(at), at);
        yaw.set(b.yaw.subarray(at), at);
        return { keys, yaw, result: a.result };
    };

    const group = [];
    for (let i = 0; i < POPULATION; i++) {
        let wish = advice ? { keys: advice.keys.slice(0, length), yaw: advice.yaw.slice(0, length) }
            : { keys: new Uint8Array(length), yaw: new Float32Array(length).fill(course.start.yaw) };
        // hands on the keyboard at random. Advice is tried as it is once
        for (let n = 0; n < (advice ? Math.min(i, 3) : 12); n++) wish = change(wish);
        group.push(score(wish));
    }
    while (done < tries) {
        const parent = () => {
            const [a, b] = [pick(group), pick(group)];
            return a.result.score < b.result.score ? a : b;
        };
        const child = score(change(chance() < 0.2 ? mix(parent(), parent()) : parent()));
        // takes the place of one that is no better, but not of the best
        const other = Math.floor(chance() * POPULATION);
        if (group[other] !== best && child.result.score <= group[other].result.score || chance() < 0.0005 && group[other] !== best) group[other] = child;
    }
    return { best, first, curve, tries: done, length };
}
