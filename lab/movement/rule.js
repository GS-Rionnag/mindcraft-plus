// The learner's tapes turned into a rule that plays on courses it has not seen.
//
// What comes from the tapes: how long to wait from one jump to the next, by how high the ceiling is (readBeats). What is
// tuned on the practice courses: the numbers in SETTINGS. What a person wrote: the shape of the rule below.
//
// The rule knows where the player was 5 ticks ago (the reaction delay) and reckons on from there with the speed it had. It
// keeps the beat of its jumps by itself and does not wait to feel the landing, for by the time one feels it, it is over.

import { FLOOR } from './courses.js';
import { LIMITS } from './limits.js';
import { AIR, KEYS } from './physics.js';
import { Fingers, Wrist } from './tape.js';
import { Way } from './way.js';

const RUN = KEYS.forward | KEYS.sprint;
const NO_CEILING = 9;
const FAR = 99;
const PASSED = 0.3; // blocks from a corner at which it is behind

/** What can be tuned, with the lowest and highest value that is tried. */
export const SETTINGS = {
    lead: [0, 8], // looks for the way from where it will be after this many ticks
    room: [0, 0.3], // blocks it stays away from corners, more than it has to
    corner: [0, 3], // with a corner nearer than this many jumps it does not begin one
    askew: [2, 90], // degrees the way may turn at a corner, or the view be off, before that counts
    edge: [-0.3, 0.3], // jumps when after the next tick less than this is left to the edge of a hole
    spare: [0, 1.2], // blocks of ground it wants before and behind the place where a jump will land
    slowest: [0, 0.3], // blocks a tick it wants to go before it begins to jump
};

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const towards = (from, to) => Math.atan2(-(to.x - from.x), to.z - from.z) * 180 / Math.PI;

/** How high it is between floor and ceiling around a place, in whole blocks. */
export function headroom(blocks, x, z) {
    for (let up = 1; FLOOR + up < blocks.height; up++) if (blocks.get(Math.floor(x), FLOOR + up, Math.floor(z)) !== AIR) return up;
    return NO_CEILING;
}

/** How far it is along a direction to a hole, and to the ground behind it. */
function hole(blocks, { x, z }, yaw) {
    const angle = yaw * Math.PI / 180, dx = -Math.sin(angle), dz = Math.cos(angle);
    let edge = FAR, end = FAR;
    for (let s = 0; s < 14; s += 0.05) {
        const [cx, cz] = [Math.floor(x + dx * s), Math.floor(z + dz * s)];
        if (blocks.get(cx, FLOOR, cz) !== AIR) break; // a wall
        const ground = blocks.get(cx, FLOOR - 1, cz) !== AIR;
        if (edge === FAR && !ground) edge = s;
        if (edge !== FAR && ground) {
            end = s;
            break;
        }
    }
    return { edge, end };
}

/** The rhythm for a height. One that was never met is like the nearest that was. */
function beatFor(beats, high) {
    const met = Object.keys(beats);
    return beats[high] ?? (met.length ? beats[met.reduce((a, b) => Math.abs(b - high) < Math.abs(a - high) ? b : a)] : undefined);
}

export class Rule {
    /**
     * @param {Object} course
     * @param {Object} settings - a value for each of SETTINGS
     * @param {Object<number, number>} beats - ticks from jump to jump, by headroom. Without any it jumps only over holes
     * @param {boolean} [held] - keeps the jump key down instead of tapping it
     */
    constructor(course, settings, beats, { held = false, delay = LIMITS.reaction_ticks, limits = LIMITS, later = 0, press = {} } = {}) {
        this.course = course;
        this.settings = settings;
        this.beats = beats;
        this.held = held;
        this.way = new Way(course, settings.room);
        this.free = new Way(course);
        this.fingers = new Fingers(limits);
        this.lengths = press; // ticks it holds the jump key, by headroom. As short as can be if it is not there
        this.length = this.shortest = limits.min_press_ticks;
        this.later = later; // ticks from what the hands are told to what they do
        this.wrist = new Wrist(course.start.yaw);
        this.delay = delay;
        this.seen = [];
        this.looked = [];
        this.due = 0; // the tick from which it can jump again
        this.press = -FAR; // the tick it last began to press jump
        this.now = { keys: 0, mouse: 0 };
    }

    /** @param {{x: number, z: number}} state - where the player is. Used only after the reaction delay */
    act(t, { x, z }) {
        const { settings, beats, course, seen, wrist } = this;
        seen.push({ x, z });
        this.looked.push(wrist.yaw);
        const last = Math.max(0, seen.length - 1 - this.delay), before = Math.max(0, last - 3);
        const old = seen[last], older = seen[before], ticks = Math.max(1, last - before);
        const vx = (old.x - older.x) / ticks, vz = (old.z - older.z) / ticks;
        const speed = Math.hypot(vx, vz);
        // where it must be by now: it goes on as fast as before, half the way it went and half the way it has looked since
        let here = { x: old.x, z: old.z };
        for (const yaw of this.looked.slice(last + 1)) {
            const angle = yaw * Math.PI / 180;
            const next = { x: here.x + vx / 2 - Math.sin(angle) * speed / 2, z: here.z + vz / 2 + Math.cos(angle) * speed / 2 };
            if (!this.free.clear(here, next)) break;
            here = next;
        }

        const ahead = { x: here.x + vx * settings.lead, z: here.z + vz * settings.lead };
        const to = this._heading(this.free.clear(here, ahead) ? ahead : here, here);
        this.now.mouse = wrist.tick(wrist.yaw + wrap(to.yaw - wrist.yaw));

        let jump = false;
        if (t >= this.due) {
            const { edge, end } = hole(course.blocks, here, wrist.yaw);
            const high = headroom(course.blocks, here.x, here.z), beat = beatFor(beats, high);
            const flight = beat ?? 12;
            const lands = Math.max(speed, 0.28) * flight;
            if (edge - speed * (1 + this.later) <= settings.edge && edge < FAR) jump = true;
            else if (beat && speed >= settings.slowest) {
                const straight = Math.abs(wrap(to.yaw - wrist.yaw)) < settings.askew && (to.corner > settings.corner * lands || to.bend < settings.askew);
                const ground = lands < edge - settings.spare || lands > end + settings.spare;
                jump = straight && ground;
            }
            if (jump) {
                this.press = t;
                this.length = beatFor(this.lengths, high) ?? this.shortest;
                this.due = t + flight;
            }
        }
        // the shortest press there is leaves the most time to let go before the next
        const down = this.held ? jump || t < this.due : t < this.press + this.length;
        this.now.keys = this.fingers.tick(down ? RUN | KEYS.jump : RUN);
        return this.now;
    }

    /** Where to look, how far the next corner is and how sharply the way bends there. */
    _heading(ahead, here) {
        const { way } = this;
        let to = way.next(ahead);
        if (Math.hypot(to.x - ahead.x, to.z - ahead.z) < PASSED) to = way.next({ x: to.x, z: to.z }, PASSED);
        const yaw = towards(here, to), corner = Math.hypot(to.x - here.x, to.z - here.z);
        const after = way.next({ x: to.x, z: to.z }, PASSED);
        const more = Math.hypot(after.x - to.x, after.z - to.z) > 0.3;
        return { yaw, corner: more ? corner : FAR, bend: more ? Math.abs(wrap(towards(to, after) - yaw)) : 0 };
    }
}

/**
 * The time from one jump to the next in tapes, by headroom. Only jumps made in the first tick on the ground count: the
 * others say something about the course and not about the ceiling.
 * @param {Array<{headroom: number, wait: number, grounded: number}>} jumps
 */
export function readBeats(jumps) {
    const beats = {}, shown = {};
    for (const { headroom: high, wait, grounded } of jumps) if (grounded <= 1) (shown[high] ??= []).push(wait);
    for (const [high, waits] of Object.entries(shown)) {
        waits.sort((a, b) => a - b);
        // one that is seen a few times only is chance
        if (waits.length >= 20) beats[high] = waits[Math.floor(waits.length / 2)];
    }
    return { beats, shown };
}
