// The way over natural ground, by what is known of it. Where nobody has looked yet there may be a way or not: it is counted
// as a straight line that costs a little more. It has the same methods as Way, so the planner can use either.

import { kindOf } from './kinds.js';
import { AIR, LEAVES, NOT_FOR_FEET, TOPS, UNKNOWN } from './physics.js';

const UP = 1.05, DOWN = 3.05; // blocks one can jump up, and drop without being hurt
const BEYOND = 25; // blocks of way beyond the body that are worked out too
const HALF = 0.3;
const BEHIND = 12; // blocks of unseen ground behind an unseen place up to which a wall is looked for. Over ground that was seen it looks on
const WIDE = 2; // blocks to both sides that it has to reach, since a trunk is no wall
export const AROUND = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];

export const GROUND = {
    doubt: 1.8, // what a block of way through the unknown costs against one that is known
    climb: 0.6, // blocks of way that a step up costs on top
    hurt: 12, // and for each half heart that a drop costs: the way one goes in the time that the planner gives for it
    drop: 4, // and a step down that one cannot jump up again, since the way on may turn out to be none
    crown: 4, // and each block of way over leaves, as CROWN there
    // the same on top if nobody has seen how it goes on from down there: it may be a trap. As ONE_WAY of the bot's own planner
    // (src/body/path/plan.js). With this many blocks of way seen from its foot on it costs nothing on top
    blind: 15,
    onward: 12,
    sure: 8, // blocks towards the goal that were seen, with nothing in the way beyond them, make it go straight on. 0: never
    shut: 100, // blocks of way that a place nobody has seen costs more if a wall that was seen is right behind it, so that it is tried last
    deep: 300, // and for a drop of more than 3 blocks, which is worse than any way round
    deepest: DOWN, // blocks down that are a way at all. Where only a deeper drop leads on, the walker has to see to it
};

/** What it costs to come down so far onto a floor, in blocks of way. */
export function downCost(settings, down, ahead) {
    if (down <= UP) return 0;
    return settings.drop + settings.blind * Math.max(0, 1 - ahead / settings.onward) + (down > DOWN ? settings.deep + (down - DOWN) * settings.hurt : 0);
}

/** Blocks that were seen, as the bot's memory gets them. `low` is where the box begins in the world. */
export function learnInto(blocks, way, types, cells, low = { x: 0, y: 0, z: 0 }) {
    const kinds = types.map(kindOf);
    for (let i = 0; i < cells.length; i += 4) {
        const [x, y, z] = [cells[i + 1] - low.x, cells[i + 2] - low.y, cells[i + 3] - low.z];
        if (x < 0 || y < 0 || z < 0 || x >= blocks.width || y >= blocks.height || z >= blocks.length || blocks.get(x, y, z) === kinds[cells[i]]) continue;
        blocks.set(x, y, z, kinds[cells[i]]);
        way.changed(x, z);
    }
}

/** The smallest first. */
export class Heap {
    constructor() { this.items = []; }
    push(cost, node) {
        const { items } = this;
        let i = items.push([cost, node]) - 1;
        while (i > 0) {
            const up = (i - 1) >> 1;
            if (items[up][0] <= items[i][0]) break;
            [items[up], items[i]] = [items[i], items[up]];
            i = up;
        }
    }
    pop() {
        const { items } = this, first = items[0], last = items.pop();
        if (items.length) {
            items[0] = last;
            for (let i = 0; ;) {
                let least = i;
                for (const down of [2 * i + 1, 2 * i + 2]) if (down < items.length && items[down][0] < items[least][0]) least = down;
                if (least === i) break;
                [items[least], items[i]] = [items[i], items[least]];
                i = least;
            }
        }
        return first;
    }
}

export class GroundWay {
    /** @param {Blocks} blocks - what is known  @param {{x, y, z}} goal */
    constructor(blocks, goal, settings = GROUND) {
        Object.assign(this, { blocks, goal, settings });
        this.end = { ...goal, left: 0, to: null, last: true };
        this.straights = new Map(); // from which places the goal is straight on
        this.useless = new Set(); // blocks that looking did not show
        this.columns = new Array(blocks.width * blocks.length);
        this.stale = new Set(this.columns.keys());
        this.job = null; // the working out that is not done yet
        this.plan();
    }

    /** Something in this column became known or changed. */
    changed(x, z) {
        const { width, length } = this.blocks;
        this.straights.clear();
        if (x >= 0 && z >= 0 && x < width && z < length) this.stale.add(z * width + x);
    }

    /** Where one can stand in a column, and whether something about it is not known. */
    _column(x, z) {
        const { blocks } = this, floors = [];
        let unknown = false;
        for (let y = 0; y < blocks.height - 2; y++) {
            const kind = blocks.get(x, y, z);
            if (kind === AIR || kind === NOT_FOR_FEET) continue;
            const over = blocks.get(x, y + 1, z), above = blocks.get(x, y + 2, z);
            if (kind === UNKNOWN) {
                // something may be there to stand on, next to what is known to be free
                if (over === AIR || above === AIR) unknown = true;
                continue;
            }
            if (over === UNKNOWN || over === AIR && above === UNKNOWN) unknown = true;
            if (over !== AIR || above !== AIR || TOPS[kind] > 1) continue;
            floors.push({ x: x + 0.5, y: y + TOPS[kind], z: z + 0.5, left: Infinity, to: null, room: blocks.get(x, y + 3, z) === AIR, crown: kind === LEAVES });
        }
        let all = true;
        for (let y = 0; y < blocks.height && all; y++) all = blocks.get(x, y, z) === UNKNOWN;
        return { floors, unknown: unknown || all };
    }

    _at(x, z) {
        const { width, length } = this.blocks;
        return x < 0 || z < 0 || x >= width || z >= length ? null : this.columns[z * width + x];
    }

    /** The floor one comes to in a column from a height, or null. */
    _step(x, z, y, down = DOWN) {
        const column = this._at(x, z);
        if (!column) return null;
        let best = null;
        for (const floor of column.floors) if (floor.y - y <= UP && y - floor.y <= down && (!best || floor.y > best.y)) best = floor;
        return best;
    }

    /**
     * Works out the way anew after more became known, a part of it at each call, so that no tick takes long. Until it is
     * done the way from before holds.
     * @param {Object} [from] - where the body is. Far beyond it nothing has to be worked out
     * @param {number} [most] - floors to go over at this call
     */
    plan(from = null, most = Infinity) {
        if (!this.job) {
            if (!this.stale.size) return;
            const { columns, blocks: { width } } = this;
            for (const i of this.stale) {
                const before = columns[i], column = columns[i] = this._column(i % width, Math.floor(i / width));
                for (const floor of column.floors) {
                    const old = before?.floors.find(({ y }) => y === floor.y);
                    if (old) Object.assign(floor, { left: old.left, to: old.to, climbs: old.climbs, ahead: old.ahead });
                }
            }
            this.stale.clear();
            this.straights.clear();
            this.job = this._begin();
        }
        if (this._goOn(this.job, from, most)) this.job = null;
    }

    /** Where it is caught, with nothing left to look at, it asks again what it had given up. */
    askAgain() {
        if (!this.useless.size) return;
        this.useless.clear();
        this.stale.add(0);
    }

    /** From the goal, and from every place where one would have to go and look. `next` is what comes out of it. */
    _begin() {
        const { goal, columns, blocks: { width } } = this, heap = new Heap();
        for (let i = 0; i < columns.length; i++) {
            const x = i % width, z = Math.floor(i / width);
            for (const floor of columns[i].floors) {
                const next = floor.next = { left: Infinity, to: null, climbs: 0, ahead: Infinity, done: false }; // ahead: blocks of way that were seen from here on
                const far = Math.hypot(goal.x - floor.x, goal.z - floor.z);
                if (goal.radius > 0.8 ? Math.hypot(far, floor.y - goal.y) < goal.radius - 0.2 : far < 0.8 && Math.abs(floor.y - goal.y) < 1.1) Object.assign(next, { left: far, to: this.end });
                else {
                    const edge = this._edge(x, z, floor);
                    if (!edge) continue;
                    const to = { x: edge.x + 0.5, y: edge.y + 0.5, z: edge.z + 0.5, to: null, unknown: true };
                    to.left = this._unseen(to);
                    Object.assign(next, { left: to.left + 1 + (floor.crown ? this.settings.crown : 0), to, ahead: 0 });
                }
                heap.push(next.left, floor);
            }
        }
        return heap;
    }

    /** What the way costs from a place that nobody has seen. */
    _unseen(at) {
        const { goal, settings } = this;
        return Math.hypot(goal.x - at.x, goal.z - at.z) * settings.doubt + 1 + (settings.shut && this._shut(at) ? settings.shut : 0);
    }

    /**
     * Whether a wall that was seen is right behind an unseen place, towards the goal. All that was not seen counted as open, so it
     * went along the foot of a ridge from niche to niche. The wall can be far off: what lay unseen behind its back, over a meadow it
     * knew, seemed a way through a ridge on the other side of that meadow.
     */
    _shut(at) {
        const { goal } = this, far = Math.hypot(goal.x - at.x, goal.z - at.z), dx = (goal.x - at.x) / far, dz = (goal.z - at.z) / far;
        if (!far) return false;
        // at a slant a line at the side can begin on the other side of the wall, which then is between
        const between = (side) => side && this._wallOn(at.x, at.y, at.z, -dz * Math.sign(side), dx * Math.sign(side), WIDE);
        return [0, -WIDE, WIDE].every(side => between(side) || this._wallOn(at.x - dz * side, at.y, at.z + dx * side, dx, dz, far));
    }

    _wallOn(x, y, z, dx, dz, far) {
        for (let s = 0, dark = 0; s < far && dark < BEHIND; s += 0.4) {
            const cx = Math.floor(x + dx * s), cz = Math.floor(z + dz * s), floor = this._step(cx, cz, y);
            if (floor) ({ y } = floor);
            else if (this._isWall(cx, y, cz)) return true;
            else dark += 0.4;
        }
        return false;
    }

    /** Whether what was seen of a column leaves no room for a body that comes at this height, however high it goes on. */
    _isWall(x, y, z) {
        const { blocks } = this, feet = Math.floor(y + 0.01), firm = (at) => blocks.get(x, at, z) !== UNKNOWN && TOPS[blocks.get(x, at, z)] >= 1;
        return firm(feet + 1) && (firm(feet) || firm(feet + 2));
    }

    /** @returns {boolean} whether it is done, and holds from now on */
    _goOn(heap, from, most) {
        const { settings, columns } = this, own = from && this.floorUnder(from);
        for (let n = 0; heap.items.length; n++) {
            if (n >= most) return false;
            const [cost, floor_here] = heap.pop(), here = floor_here.next;
            if (own?.next?.done && cost > own.next.left + BEYOND) break;
            if (here.done || cost > here.left) continue;
            here.done = true;
            this._around(heap, floor_here, here, settings);
        }
        for (const { floors } of columns) for (const floor of floors) {
            const { left, to, climbs, ahead } = floor.next;
            Object.assign(floor, { left, to, climbs, ahead });
        }
        return true;
    }

    _around(heap, floor_here, here, settings) {
        const { x: at_x, y: at_y, z: at_z } = floor_here;
        const x = Math.floor(at_x), z = Math.floor(at_z);
        for (const [dx, dz, far] of AROUND) {
            const column = this._at(x + dx, z + dz);
            if (!column) continue;
            for (const floor of column.floors) {
                const up = at_y - floor.y, { next } = floor;
                if (up > UP || up < -settings.deepest || up > 0.6 && !floor.room || next.done) continue;
                if (dx && dz && !(this._passes(x + dx, z, floor.y, at_y) && this._passes(x, z + dz, floor.y, at_y))) continue;
                // straight on to where this one goes, if one can walk there in a line
                const beyond = here.to, climb = Math.max(0, up) * settings.climb + downCost(settings, -up, here.ahead) + (floor.crown ? settings.crown : 0);
                let left = here.left + far + climb, to = null;
                if (beyond && !beyond.unknown) {
                    const straight = (beyond.next ?? beyond).left + Math.hypot(beyond.x - floor.x, beyond.z - floor.z) + here.climbs + climb;
                    if (straight < left + 0.3 && this.line(floor, beyond)) [left, to] = [Math.min(left, straight), beyond];
                }
                if (left < next.left) {
                    Object.assign(next, { left, to: to ?? floor_here, climbs: to ? here.climbs + climb : climb, ahead: here.ahead + far });
                    heap.push(left, floor);
                }
            }
        }
    }

    /** The block next to this floor that is not known, so that one would have to go and look, or null. */
    _edge(x, z, floor) {
        const { blocks, goal, settings } = this, y = Math.floor(floor.y);
        // the world goes on there
        if (blocks.outside === UNKNOWN && (x === 0 || z === 0 || x === blocks.width - 1 || z === blocks.length - 1) && !this.useless.has(this.key(x, y, z))) return { x, y, z };
        let sides = AROUND.slice(0, 4);
        // the one towards the goal, or with nothing known around it, it wants to see what is behind it
        if (settings.nearest) sides = sides.sort((a, b) => Math.hypot(goal.x - floor.x - a[0], goal.z - floor.z - a[1]) - Math.hypot(goal.x - floor.x - b[0], goal.z - floor.z - b[1]));
        for (const [dx, dz] of sides) {
            const column = this._at(x + dx, z + dz);
            if (!column?.unknown || column.floors.some(other => Math.abs(other.y - floor.y) <= UP)) continue;
            for (const at of [y + 1, y, y - 1]) {
                const kind = blocks.get(x + dx, at, z + dz);
                // at the height of the head a block that is known ends the question
                if (at === y + 1 && kind !== AIR && kind !== UNKNOWN) break;
                if (kind === UNKNOWN && !this.useless.has(this.key(x + dx, at, z + dz))) return { x: x + dx, y: at, z: z + dz };
            }
        }
        return null;
    }

    key(x, y, z) {
        return (y * this.blocks.length + z) * this.blocks.width + x;
    }

    /** What it would have to go and look at on its way from here, or null if the way is known or it is far off. */
    question(from, within = 12) {
        let to = this.floorUnder(from);
        if (this.straight(from, to) >= 0) return null;
        for (let i = 0; to && i < 200; i++) {
            if (Math.hypot(to.x - from.x, to.z - from.z) > within) return null;
            if (to.unknown) return to;
            to = to.to;
        }
        return null;
    }

    /** It looked there from near by, and saw nothing: that is no reason to go there again. */
    ignore(question) {
        const [x, y, z] = [question.x, question.y, question.z].map(Math.floor);
        this.useless.add(this.key(x, y, z));
        this.changed(x, z);
    }

    /** Whether a shoulder can pass over a column between two heights. */
    _passes(x, z, y1, y2) {
        const high = Math.floor(Math.max(y1, y2) + 0.01), { blocks } = this;
        return blocks.get(x, high, z) === AIR && blocks.get(x, high + 1, z) === AIR;
    }

    /** Whether one can walk in a straight line from a place to another, over ground that is known. */
    line(from, to, longest = Infinity) {
        const dx = to.x - from.x, dz = to.z - from.z, far = Math.hypot(dx, dz);
        const steps = Math.ceil(Math.min(far, longest) / 0.4);
        const sx = far ? -dz / far * HALF : 0, sz = far ? dx / far * HALF : 0;
        // a drop is a step of its own, not something on the way to a far place
        const down = far < 1.6 ? this.settings.deepest : UP;
        let { y } = from, last_x = Math.floor(from.x), last_z = Math.floor(from.z);
        for (let i = 1; i <= steps; i++) {
            const s = i * 0.4 / far, x = from.x + dx * Math.min(1, s), z = from.z + dz * Math.min(1, s);
            const cx = Math.floor(x), cz = Math.floor(z);
            if (cx !== last_x || cz !== last_z) {
                const floor = this._step(cx, cz, y, down);
                if (!floor) return false;
                y = floor.y;
                last_x = cx;
                last_z = cz;
            }
            for (const side of [-1, 1]) {
                const ax = Math.floor(x + sx * side), az = Math.floor(z + sz * side);
                if ((ax !== cx || az !== cz) && !this._passes(ax, az, y, y) && !this._step(ax, az, y)) return false;
            }
        }
        return true;
    }

    /**
     * Whether it can go straight at the goal from here, by what was seen: nothing is in the way, and what is not seen begins some
     * blocks off. The way over the edge of what was seen went now to one side of the line and now to the other, and the view with it.
     * @returns {number} how many blocks of the line are not known, or -1 if it cannot
     */
    straight(from, floor) {
        const { goal, settings: { sure }, straights, blocks: { width } } = this;
        if (!sure || !floor) return -1;
        // some hundred plans in a tick end close to each other, so it is worked out once for each quarter of a block
        const i = Math.floor(from.x * 4), j = Math.floor(from.z * 4), key = (Math.round(floor.y * 16) * 4096 + j) * width * 4 + i;
        let is = straights.get(key);
        if (is === undefined) straights.set(key, is = this._straight((i + 0.5) / 4, floor.y, (j + 0.5) / 4, goal, sure));
        return is;
    }

    _straight(x1, y, z1, goal, sure) {
        const { shut } = this.settings, dx = goal.x - x1, dz = goal.z - z1, far = Math.hypot(dx, dz), sx = far && -dz / far * HALF, sz = far && dx / far * HALF;
        for (let s = 0.4, last_x = Math.floor(x1), last_z = Math.floor(z1); s < far; s += 0.4) {
            const x = x1 + dx * s / far, z = z1 + dz * s / far, cx = Math.floor(x), cz = Math.floor(z);
            for (const [ax, az] of [[cx, cz], [Math.floor(x + sx), Math.floor(z + sz)], [Math.floor(x - sx), Math.floor(z - sz)]]) {
                if (ax === last_x && az === last_z) continue;
                const floor = this._step(ax, az, y, UP);
                if (!floor) {
                    const open = s >= sure && (this._at(ax, az)?.unknown ?? true);
                    // the top of a wall may not have been seen, but that it is one
                    return open && !(shut && (this._isWall(ax, y, az) || this._shut({ x, y, z }))) ? far - s : -1;
                }
                if (floor.crown) return -1;
                if (ax === cx && az === cz) [y, last_x, last_z] = [floor.y, cx, cz];
            }
        }
        return Math.abs(y - goal.y) < 1.1 || far < 0.8 ? 0 : -1;
    }

    /** The floor a body is on or over. */
    floorUnder({ x, y, z }) {
        let best = null;
        for (const [dx, dz] of [[0, 0], [HALF, HALF], [HALF, -HALF], [-HALF, HALF], [-HALF, -HALF]]) {
            const column = this._at(Math.floor(x + dx), Math.floor(z + dz));
            for (const floor of column?.floors ?? []) if (floor.y <= y + 0.6 && floor.left < Infinity && (!best || floor.y > best.y + 0.01)) best = floor;
            if (best && y - best.y < 1.3) break;
        }
        return best;
    }

    /** The place to head for from here, and how far it is to the goal that way. */
    next(from) {
        const { goal } = this, floor = this.floorUnder(from);
        if (!floor) return { ...goal, left: 10 + 2 * Math.hypot(goal.x - from.x, goal.z - from.z), last: true };
        const unknown = this.straight(from, floor);
        if (unknown >= 0) {
            // what is not known costs the same as on any other way. Otherwise it would pay to go down a ledge only to see the goal straight on
            const left = Math.hypot(goal.x - from.x, goal.z - from.z) + (unknown && unknown * (this.settings.doubt - 1) + 2);
            return { x: goal.x, z: goal.z, left, last: true };
        }
        const to = floor.to ?? this.end, far = Math.hypot(to.x - from.x, to.z - from.z);
        if (to.unknown) return { x: to.x, z: to.z, left: to.left + far, last: true };
        // along the line from its middle, one may be at the side of the block where a tree is in the way
        if (!this.line({ x: from.x, y: floor.y, z: from.z }, to, 4)) return { x: floor.x, z: floor.z, left: floor.left + Math.hypot(floor.x - from.x, floor.z - from.z), node: floor };
        return { x: to.x, z: to.z, left: to.left + far + (floor.climbs ?? 0), last: to.last, node: to };
    }

    following({ node }) {
        const to = node?.to;
        return to ? { x: to.x, z: to.z, left: to.left, last: to.last || to.unknown, node: to } : null;
    }

    left(from) {
        return this.next(from).left;
    }
}
