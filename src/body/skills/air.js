import { HURTS } from './ground.js';

// Where a swimmer finds air, and land, judged by what was seen. What was not seen is no air: it can only be looked at.

/** States for one block of swimming, with some for turning. */
export const SWIM_STATES = 12;
const RISE = 0.6; // of a block to the side: straight up and down is quicker
const MAX_LAND_CELLS = 5000;
const NEXT = [];
for (const dx of [-1, 0, 1]) for (const dy of [1, 0, -1]) for (const dz of [-1, 0, 1]) if (dx || dy || dz) NEXT.push({ dx, dy, dz, length: Math.hypot(dx, dz) || RISE });

const free = (block) => !!block && block.top === undefined && !HURTS.has(block.name);
const wet = (block) => free(block) && !!block.liquid;
const airy = (block) => free(block) && !block.liquid;

/** How long a way through places next to each other is, in blocks swum to the side. */
export function swimLength(cells) {
    let length = 0;
    for (let i = 1; i < cells.length; i++) length += Math.hypot(cells[i][0] - cells[i - 1][0], cells[i][2] - cells[i - 1][2]) || RISE * Math.abs(cells[i][1] - cells[i - 1][1]);
    return length;
}

/** Straight up from the block of the feet: {length, cells, unseen}, up to air or else to what was not seen. Null under a roof. */
export function wayUp(world, [x, y, z], most = 64) {
    const cells = [];
    for (let at = y; at - y <= most; at++) {
        if (at > y) cells.push([x, at, z]);
        const head = world.get(x, at + 1, z);
        if (!head || airy(head)) return { length: cells.length * RISE, cells, unseen: !head };
        if (!free(head)) return null;
    }
    return null;
}

const LOW_AIR = 200; // of 300 states

/** Whether the head of somebody with the feet there is in water, or may be. */
export function isUnderWater(world, { x, y, z }) {
    const up = wayUp(world, [x, y, z].map(Math.floor));
    return !up || up.unseen || up.cells.length > 0;
}

/** Whether somebody who only keeps afloat there drowns: under a roof, or without getting up to the air for some other reason. */
export function isDrowning(world, state) {
    if (!state.in_water) return false;
    const up = wayUp(world, [state.x, state.y, state.z].map(Math.floor));
    return !up || (up.unseen || up.cells.length > 0) && state.air < LOW_AIR;
}

const SOLID = 1, WATER = 2, AIR = 3, UNSEEN = 4;

/**
 * Looks for the shortest way under water to where the head is in the air. In wide water that is a lot to look through, so
 * it goes on for a few milliseconds at a time.
 */
export class AirSearch {
    /** @param {number[]} from - the block of the feet. @param {number} most - blocks to the side, see swimLength. */
    constructor(world, from, most) {
        this.world = world;
        this.from = from;
        this.most = most;
        this.kinds = new Map();
        this.best = new Map([[this._key(...from), 0]]);
        this.queue = [[{ at: from, length: 0, before: null }]]; // by length in tenths of a block, which spares a heap
        this.tenth = 0;
        this.next = 0;
        this.done = false;
        this.way = null; // {length, cells} to air, without the first place
        this.unseen = null; // the same to the nearest place that was not seen, rather one further up, since air is there
        this.cut = false; // whether there was more to look through further away
    }

    _key(x, y, z) {
        return ((x - this.from[0] + 512) * 1024 + z - this.from[2] + 512) * 1024 + y - this.from[1] + 512;
    }

    _kind(x, y, z) {
        const key = this._key(x, y, z);
        let kind = this.kinds.get(key);
        if (kind === undefined) {
            const block = this.world.get(x, y, z);
            kind = !block || airy(block) && this._floods(x, y, z) ? UNSEEN : !free(block) ? SOLID : block.liquid ? WATER : AIR;
            this.kinds.set(key, kind);
        }
        return kind;
    }

    /** Air beside or under water is from before the water came: it would flow in there. */
    _floods(x, y, z) {
        return [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]].some(([dx, dy, dz]) => wet(this.world.get(x + dx, y + dy, z + dz)));
    }

    _fits(x, y, z) {
        const feet = this._kind(x, y, z), head = this._kind(x, y + 1, z);
        return (feet === WATER || feet === AIR) && (head === WATER || head === AIR);
    }

    /** @returns {boolean} whether it is done. */
    advance(ms = Infinity) {
        const end = performance.now() + ms;
        for (let count = 1; !this.done; count++) {
            const bucket = this.queue[this.tenth];
            if (!bucket || this.next >= bucket.length) {
                this.queue[this.tenth] = undefined;
                this.next = 0;
                if (++this.tenth >= this.queue.length) this.done = true;
                continue;
            }
            this._visit(bucket[this.next++]);
            if (count % 100 === 0 && performance.now() > end) break;
        }
        return this.done;
    }

    _visit(node) {
        const [x, y, z] = node.at;
        if (node.length > this.best.get(this._key(x, y, z))) return;
        const feet = this._kind(x, y, z), head = this._kind(x, y + 1, z);
        if (node.before && (feet === UNSEEN || head === UNSEEN)) {
            // swimming down costs three times as much as it is long
            const score = node.length + 2 * RISE * Math.max(0, this.from[1] - y);
            if (!this.unseen || score < this.unseen.score) this.unseen = { ...this._wayTo(node), score };
            return;
        }
        if (head === AIR) {
            this.way = this._wayTo(node);
            this.done = true;
            return;
        }
        for (const { dx, dy, dz, length } of NEXT) {
            const nx = x + dx, ny = y + dy, nz = z + dz;
            if (this._kind(nx, ny, nz) === SOLID || this._kind(nx, ny + 1, nz) === SOLID) continue;
            // not through corners
            if (dx && dz && !(this._fits(nx, y, z) && this._fits(x, y, nz) && this._fits(nx, ny, z) && this._fits(x, ny, nz))) continue;
            if (dy && (dx || dz) && !(this._fits(x, ny, z) && this._fits(nx, y, nz))) continue;
            const whole = node.length + length;
            if (whole > this.most) {
                this.cut = true;
                continue;
            }
            const key = this._key(nx, ny, nz);
            if (this.best.get(key) <= whole) continue;
            this.best.set(key, whole);
            (this.queue[Math.max(this.tenth, Math.round(whole * 10))] ??= []).push({ at: [nx, ny, nz], length: whole, before: node });
        }
    }

    _wayTo(node) {
        const cells = [];
        for (let step = node; step.before; step = step.before) cells.unshift(step.at);
        return { length: node.length, cells };
    }
}

/**
 * Whether one goes under where the feet are when all keys are let go: true, false when one stands there with the head out,
 * or undefined when the ground was not seen.
 */
export function isDeep(world, x, y, z) {
    [x, y, z] = [x, y + 0.2, z].map(Math.floor);
    // bobbing up, the feet are over the water
    if (airy(world.get(x, y, z))) y--;
    if (!wet(world.get(x, y, z))) return undefined;
    const under = world.get(x, y - 1, z);
    if (!under) return undefined;
    if (under.top === undefined) return true;
    return !airy(world.get(x, y + 1, z));
}

/** The nearest place on land, or in water so low that one stands with the head out of it, got to with the head in the air. */
export function wayToLand(world, from, most) {
    const stands = (x, y, z) => {
        const floor = world.get(x, y - 1, z);
        return free(world.get(x, y, z)) && airy(world.get(x, y + 1, z)) && floor?.top >= 0.9 && floor.top <= 1 && !HURTS.has(floor.name);
    };
    const swims = (x, y, z) => wet(world.get(x, y, z)) && airy(world.get(x, y + 1, z));
    const best = new Set([from.join()]);
    const queue = [{ at: from, length: 0, before: null }];
    for (let i = 0; i < queue.length && i < MAX_LAND_CELLS; i++) {
        const node = queue[i];
        const [x, y, z] = node.at;
        if (stands(x, y, z)) {
            const cells = [];
            for (let step = node; step.before; step = step.before) cells.unshift(step.at);
            return { length: node.length, cells };
        }
        if (node.length >= most) continue;
        for (const { dx, dy, dz } of NEXT) {
            if (dx && dz || !(dx || dz)) continue;
            const at = [x + dx, y + dy, z + dz];
            if (best.has(at.join()) || !swims(...at) && !stands(...at)) continue;
            // up onto the bank, and down only where the water goes down
            if (dy > 0 && !airy(world.get(x, y + 2, z)) || dy < 0 && !free(world.get(x + dx, y + 1, z + dz))) continue;
            best.add(at.join());
            queue.push({ at, length: node.length + 1, before: node });
        }
    }
    return null;
}
