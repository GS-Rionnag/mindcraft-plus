// A tape is what the hands do, tick by tick: the keys that are down and the steps the mouse moves. Wishes become a tape
// only through `legal`, which keeps to what a human hand can do (limits.js).

import { LIMITS, TICK_MS } from './limits.js';

const SECOND = 1000 / TICK_MS;
const ALL_KEYS = 7;

/** Turns wishes for the keys into presses that fingers could make, one tick at a time. */
export class Fingers {
    constructor(limits = LIMITS) {
        this.limits = limits;
        this.reset();
    }

    reset() {
        this.down = 0;
        this.since = new Int32Array(ALL_KEYS).fill(-1000); // the tick each key last went down or up
        this.presses = Array.from({ length: ALL_KEYS }, () => []);
        this.all = [];
        this.now = 0;
    }

    copy() {
        const other = Object.create(Fingers.prototype);
        return Object.assign(other, this, { since: this.since.slice(), presses: this.presses.map(list => list.slice()), all: this.all.slice() });
    }

    tick(wish) {
        const { limits, since, presses, all } = this;
        const now = this.now++;
        const lately = (list) => {
            while (list.length && list[0] <= now - SECOND) list.shift();
            return list.length;
        };
        for (let key = 0; key < ALL_KEYS; key++) {
            const bit = 1 << key;
            const is = this.down & bit, want = wish & bit;
            if (is === want) continue;
            if (is) {
                if (now - since[key] < limits.min_press_ticks) continue;
            } else {
                if (now - since[key] < limits.min_release_ticks) continue;
                if (lately(presses[key]) >= limits.max_presses_per_second || lately(all) >= limits.max_all_presses_per_second) continue;
                presses[key].push(now);
                all.push(now);
            }
            this.down ^= bit;
            since[key] = now;
        }
        return this.down;
    }
}

/** Turns a wish for a direction into mouse steps, with a top speed and a top acceleration, that end where they should. */
export class Wrist {
    constructor(yaw, limits = LIMITS) {
        this.step = limits.degrees_per_step;
        this.top = limits.max_turn_speed / SECOND;
        this.change = limits.max_turn_acceleration / SECOND / SECOND;
        this.yaw = yaw;
        this.speed = 0;
    }

    /** @returns {number} whole steps to the right for this tick */
    tick(wish) {
        const off = wish - this.yaw, { change, top } = this;
        // as fast as still lets it stop in time
        const could = Math.min(top, Math.abs(off), (Math.sqrt(change * change + 8 * change * Math.abs(off)) - change) / 2);
        const want = Math.sign(off) * could;
        this.speed = Math.min(top, Math.max(-top, Math.min(this.speed + change, Math.max(this.speed - change, want))));
        const steps = Math.round(this.speed / this.step);
        this.yaw += steps * this.step;
        return steps;
    }
}

/**
 * @param {Uint8Array} keys - wished for in each tick
 * @param {Float32Array} yaw - direction wished for in each tick
 */
export function legal(keys, yaw, start_yaw, length = keys.length, limits = LIMITS) {
    const fingers = new Fingers(limits), wrist = new Wrist(start_yaw, limits);
    const tape = { keys: new Uint8Array(length), mouse: new Int16Array(length) };
    for (let t = 0; t < length; t++) {
        tape.keys[t] = fingers.tick(keys[t]);
        tape.mouse[t] = wrist.tick(yaw[t]);
    }
    return tape;
}
