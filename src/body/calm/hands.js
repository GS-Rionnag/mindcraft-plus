// The hands of whoever plays by the calm planner: they turn wishes into what human hands can do (limits.js), tick by tick,
// and into what such hands really do, which is a little uneven.

import { LIMITS, PERSON, TICK_MS } from './limits.js';
import { normal } from './luck.js';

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

    /** Becomes the same as others. For trying things some hundreds of times a tick, without making new hands each time. */
    become({ limits, down, since, presses, all, now }) {
        Object.assign(this, { limits, down, now });
        this.since.set(since);
        const same = (mine, theirs) => { mine.length = theirs.length; for (let i = 0; i < theirs.length; i++) mine[i] = theirs[i]; };
        for (let key = 0; key < ALL_KEYS; key++) same(this.presses[key], presses[key]);
        same(this.all, all);
        return this;
    }

    tick(wish) {
        const { limits, since, presses, all } = this;
        const now = this.now++;
        if (wish === this.down) return wish;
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

/**
 * What the keys really do when a person means to press them so: each press and release comes a little early or late. It is
 * between the hands of a rule and the game, in the simulator and in the real client alike.
 */
export class Unsteady {
    /** @param {() => number} chance - random numbers from 0 to 1 */
    constructor(chance, person = PERSON) {
        this.chance = chance;
        this.person = person;
        this.meant = this.down = this.now = 0;
        this.coming = []; // [the time in ticks, the key's bit, whether it goes down], in order for each key
        this.last = new Float64Array(ALL_KEYS);
    }

    /** The same hands at this moment, with other luck from now on. */
    copy(chance) {
        const other = Object.create(Unsteady.prototype);
        const { person: { spread_ms, slip } } = this;
        // what the fingers were told and have not done yet can still come early or late: nobody knows that beforehand
        const coming = this.coming.map(([, bit, press, meant]) => [Math.max(this.now - 0.99, meant + normal(chance) * spread_ms / TICK_MS + (chance() < slip ? 1 : 0)), bit, press, meant]);
        return Object.assign(other, this, { chance, coming, last: this.last.slice() });
    }

    /** The very same hands with the same luck, to see what they will do. */
    twin() {
        return Object.assign(Object.create(Unsteady.prototype), this, { chance: this.chance.copy(), coming: this.coming.slice(), last: this.last.slice() });
    }

    /** @param {number} keys - meant to be down `later` ticks from now. @returns {number} what is down in this tick */
    tick(keys) {
        const { chance, person, last } = this;
        for (let key = 0; key < ALL_KEYS && keys !== this.meant; key++) {
            const bit = 1 << key;
            if (((keys ^ this.meant) & bit) === 0) continue;
            // it aims for the middle of the tick before the one in which the game should notice
            const meant = this.now + person.later - 0.5, at = meant + normal(chance) * person.spread_ms / TICK_MS + (chance() < person.slip ? 1 : 0);
            last[key] = Math.max(at, last[key] + 0.01);
            this.coming.push([last[key], bit, (keys & bit) !== 0, meant]);
        }
        this.meant = keys;
        if (this.coming.length) this.coming = this.coming.filter(([at, bit, press]) => {
            if (at > this.now) return true;
            this.down = press ? this.down | bit : this.down & ~bit;
            return false;
        });
        this.now++;
        return this.down;
    }
}

/**
 * What the mouse really does when a person means to move it so. Each movement as a whole begins a little early or late, and
 * in each tick it goes a little too far or not far enough. Told a tick ahead, as the keys are.
 */
export class UnsteadyMouse {
    constructor(chance, person = PERSON) {
        Object.assign(this, { chance, person, meant: 0, one: 0, two: 0, done: 0, rest: 0, late: 0, still: true });
    }

    /** With other luck from now on. When the movement under way began nobody feels, so that is open too. */
    copy(chance) {
        return Object.assign(Object.create(UnsteadyMouse.prototype), this, { chance, late: this.still ? 0 : this._late(chance) });
    }

    twin() {
        return Object.assign(Object.create(UnsteadyMouse.prototype), this, { chance: this.chance.copy() });
    }

    _late(chance) {
        return Math.max(-1, Math.min(1, normal(chance) * this.person.mouse_spread_ms / TICK_MS));
    }

    /** The same for who sees its view in every tick and mends it: only as uneven, and nothing is kept back. */
    now(steps) {
        const really = steps * (1 + normal(this.chance) * this.person.mouse_noise) + this.rest, whole = Math.round(really);
        this.rest = steps ? really - whole : 0;
        return whole;
    }

    /** @param {number} steps - meant for the next tick. @returns {number} whole steps in this one */
    tick(steps) {
        if (this.still && steps) this.late = this._late(this.chance);
        // the way it should have gone by the end of this tick, the last one and the one before
        this.two = this.one;
        this.one = this.meant;
        this.meant += steps;
        const { late, one, two, meant } = this, at = late < 0 ? one - late * (meant - one) : one + late * (two - one);
        this.still = !steps && this.one === this.two;
        const move = (this.still ? one : at) - this.done;
        this.done += move;
        if (!move) return 0;
        const really = move * (1 + normal(this.chance) * this.person.mouse_noise) + this.rest, whole = Math.round(really);
        this.rest = really - whole;
        return whole;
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
        this.by_size = limits.turn_by_size ?? null;
        this.free = { top: this.top, change: this.change };
        this.size = 0; // degrees that the turn under way has to go at most
    }

    /** @returns {number} whole steps to the right for this tick */
    tick(wish) {
        const off = wish - this.yaw;
        if (this.by_size) this._pace(Math.abs(off));
        const { change, top } = this;
        // as fast as still lets it stop in time
        const could = Math.min(top, Math.abs(off), (Math.sqrt(change * change + 8 * change * Math.abs(off)) - change) / 2);
        const want = Math.sign(off) * could;
        this.speed = Math.min(top, Math.max(-top, Math.min(this.speed + change, Math.max(this.speed - change, want))));
        const steps = Math.round(this.speed / this.step);
        this.yaw += steps * this.step;
        return steps;
    }

    /** Goes along a line that is soft itself: no faster than the hand can, but without a start and an end of its own. */
    follow(wish) {
        const { step, free: { top, change } } = this, off = Math.max(-top, Math.min(top, wish - this.yaw));
        this.speed = Math.min(this.speed + change, Math.max(this.speed - change, off));
        this.size = 0;
        const steps = Math.round(this.speed / step);
        this.yaw += steps * step;
        return steps;
    }

    /** A small turn is a slow one. The speed that people reach halfway, and what it takes to be that fast there. */
    _pace(off) {
        const size = Math.max(1, this.speed ? Math.max(this.size, off) : off);
        if (size === this.size) return;
        this.size = size;
        const { peak, power, most, slowest } = this.by_size, fast = Math.min(most, Math.max(slowest, peak * size ** power));
        this.top = fast / SECOND;
        this.change = fast * fast / size / SECOND / SECOND;
    }
}
