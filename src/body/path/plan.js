import { AIR, DIRECTIONS, classify, floorOf, opposite } from './blocks.js';

// A* over the blocks that were seen. A place to be is the block the feet are in. What was not seen stops the search
// there, and is remembered as a frontier: somewhere to go and look when no known way leads to the goal.

const HEIGHT = 1.8;
const STEP_UP = 0.6; // walked up without a jump
const JUMP_UP = 1.2;
const SAFE_FALL = 3; // more costs health
const JUMP_HEIGHT = 1.25; // which counts towards the fall after a jump
const WATER_FALL = 6;
const EPS = 0.001;

/** Blocks swum with the head under water before air is needed. A breath lasts 15 seconds, twice this at an easy pace. */
const BREATH = 20;
const MAX_NODES = 20000;
/** A known way is taken when it costs no more than this much of what the way through the unknown might. */
const DETOUR = 2;
const DETOUR_MORE = 20;
/** The way through what was not seen is seldom the straightest. Without this, every hole in what was seen nearby is as good as getting on. */
const UNSEEN = 2;
const STAY = 6; // how much better another frontier must be than the one being explored, and how near counts as the same

// What a jump can cross, by the distance from the middle of one block to the middle of the other. See
// tests/unit/path_physics.test.js, which works these out from the game's movement. run needs a block behind to run from.
const STRAIGHT_JUMPS = [
    { distance: 2, rise: 1.1, cost: 4 },
    { distance: 3, rise: 0.5, cost: 8 },
    { distance: 3, rise: 1.05, cost: 10, run: true },
    { distance: 4, rise: 0.5, cost: 16, run: true },
    { distance: 5, rise: -1, cost: 20, run: true },
];
export const JUMPS = { STRAIGHT_JUMPS, SLANTED: [{ at: [2, 1], rise: 1.05, cost: 6 }, { at: [2, 2], rise: 0.5, cost: 8 }, { at: [3, 1], rise: 0, cost: 10 }] };
const LOWEST_LANDING = -(SAFE_FALL - JUMP_HEIGHT);

/** The columns a body passes over between two blocks, without those two. */
function columnsBetween(dx, dz) {
    const columns = new Map();
    for (let t = 0; t <= 1; t += 0.02) {
        for (const a of [-0.3, 0.3]) for (const b of [-0.3, 0.3]) {
            const x = Math.floor(0.5 + dx * t + a), z = Math.floor(0.5 + dz * t + b);
            if ((x || z) && (x !== dx || z !== dz)) columns.set(`${x},${z}`, [x, z]);
        }
    }
    return [...columns.values()];
}

const SLANTED_JUMPS = JUMPS.SLANTED.flatMap(({ at: [long, side], rise, cost }) => {
    const ways = [[long, side], [long, -side], [-long, side], [-long, -side]];
    if (long !== side) ways.push([side, long], [side, -long], [-side, long], [-side, -long]);
    return ways.map(([dx, dz]) => ({ dx, dz, rise, cost, length: Math.hypot(dx, dz), over: columnsBetween(dx, dz) }));
});

// a place is one number, counted from the start, which is much quicker to look up than text
const REACH = 512;
const REACH_Y = 256;
const DX = 2048 * 512, DZ = 512;

/** One search. The world is asked for each block at most once. */
class Search {
    constructor(world, from, goal, options) {
        this.world = world;
        this.goal = goal;
        this.options = options;
        this.origin = [Math.floor(from.x), Math.floor(from.y + EPS), Math.floor(from.z)];
        this.cells = new Map();
        this.places = new Map();
        this.ignored = new Set((options.ignore ?? []).map(p => this.key(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z))));
        this.index = new Map();
        this.nodes = [];
        this.heap = [];
        this.frontier = null;
        this.expanded = 0;
    }

    key(x, y, z) {
        return (x - this.origin[0] + REACH) * DX + (z - this.origin[2] + REACH) * DZ + (y - this.origin[1] + REACH_Y);
    }

    /** The block, classified, or null when it was never seen. */
    cell(x, y, z) {
        const key = this.key(x, y, z);
        let cell = this.cells.get(key);
        if (cell !== undefined) return cell;
        if (Math.abs(x - this.origin[0]) >= REACH - 8 || Math.abs(z - this.origin[2]) >= REACH - 8 || Math.abs(y - this.origin[1]) >= REACH_Y - 8) return null;
        const block = this.world.get(x, y, z);
        cell = block ? classify(block) : null;
        if (cell?.trapdoor) {
            // over a ladder that faces the same way it is climbed like one
            const below = this.cell(x, y - 1, z);
            if (below?.climb && cell.facing >= 0 && below.facing === cell.facing)
                cell = { ...AIR, climb: true, facing: cell.facing, panel: opposite(cell.facing) };
        }
        this.cells.set(key, cell);
        return cell;
    }

    /** Whether a body fits in a column between two heights: true, false, or {unknown} with the block that decides it. */
    clear(x, z, low, high) {
        let unknown = null;
        for (let y = Math.floor(low + EPS); y < high - EPS; y++) {
            const cell = this.cell(x, y, z);
            if (cell === null) unknown ??= { unknown: [x, y, z] };
            else if (cell.hurts || cell.solid && y + cell.top > low + EPS && y + cell.bottom < high - EPS) return false;
        }
        return unknown ?? true;
    }

    /**
     * What it is to have the feet in this block: {x, y, z, height, stand, swim, climb, door, ...}, {unknown} when that
     * depends on a block that was not seen, or null when it is not possible.
     */
    place(x, y, z) {
        const key = this.key(x, y, z);
        let place = this.places.get(key);
        if (place === undefined) {
            place = this.findPlace(x, y, z);
            if (place && !place.unknown) place.key = key;
            this.places.set(key, place);
        }
        return place;
    }

    findPlace(x, y, z) {
        const own = this.cell(x, y, z);
        if (own === null) return { unknown: [x, y, z] };
        if (own.hurts) return null;
        if (own.door) return this.doorPlace(x, y, z, own);
        if (own.solid) {
            // standing on something low inside the block
            if (own.top >= 1 - EPS || !own.footing) return null;
            return this.standing(x, y, z, y + own.top, own, this.clear(x, z, y + own.top, y + own.top + HEIGHT));
        }
        const above = this.clear(x, z, y, y + HEIGHT);
        if (above === false) return null;
        if (own.climb || own.water) {
            if (above.unknown) return above;
            const head = this.cell(x, y + 1, z);
            const below = this.cell(x, y - 1, z);
            if (below?.hurts && below.solid) return null; // magma burns through water too
            return {
                x, y, z, height: y, stand: false, swim: !own.climb, climb: own.climb, door: false, narrow: 0, floor: AIR,
                under: head.water, cost: this.surroundings(x, y, z, false),
            };
        }
        const floor = this.cell(x, y - 1, z);
        if (floor === null) return above.unknown ? above : { unknown: [x, y - 1, z] };
        if (!floor.footing || floor.hurts || floor.top < 1 - EPS) return null;
        return this.standing(x, y, z, y - 1 + floor.top, floor, floor.top > 1 ? this.clear(x, z, y - 1 + floor.top, y - 1 + floor.top + HEIGHT) : above);
    }

    standing(x, y, z, height, floor, clear) {
        if (clear !== true) return clear || null;
        if (this.cell(x, Math.floor(height + HEIGHT - EPS), z)?.water) return null;
        return {
            x, y, z, height, stand: true, swim: false, climb: false, door: false, narrow: floor.narrow, floor, under: false,
            cost: (floor.narrow ? 2 : 0) + this.surroundings(x, y, z, true),
        };
    }

    doorPlace(x, y, z, own) {
        if (own.upper) return null;
        const over = this.cell(x, y + 1, z);
        if (over === null) return { unknown: [x, y + 1, z] };
        if (own.gate ? !over.free : !over.door || over.gate) return null;
        const floor = this.cell(x, y - 1, z);
        if (floor === null) return { unknown: [x, y - 1, z] };
        if (floor.door || floor.hurts || !floor.footing || floor.narrow || Math.abs(floor.top - 1) > EPS) return null;
        const axis = own.facing >= 0 ? own.facing % 2 : this.doorway(x, y, z);
        if (axis === null) return null;
        return { x, y, z, height: y, stand: true, swim: false, climb: false, door: true, shut: own.shut, axis, narrow: 0, floor, under: false, cost: 1.5 };
    }

    /** Which way a door is passed when that was not told: 0 along x, 1 along z, by the walls beside it. */
    doorway(x, y, z) {
        const wall = (dx, dz) => {
            const cell = this.cell(x + dx, y, z + dz);
            return cell !== null && !cell.free;
        };
        const along_x = wall(0, 1) && wall(0, -1);
        const along_z = wall(1, 0) && wall(-1, 0);
        return along_x === along_z ? null : along_x ? 0 : 1;
    }

    /** What it costs extra to be next to danger, or at an edge. */
    surroundings(x, y, z, edges) {
        let cost = 0;
        for (const [dx, dz] of DIRECTIONS) {
            const beside = this.cell(x + dx, y, z + dz);
            if (beside === null) continue;
            if (beside.hurts) cost += 3;
            else if (beside.free) {
                const low = this.cell(x + dx, y - 1, z + dz);
                if (low?.hurts) cost += 3;
                else if (edges && low?.free && !low.water) cost += 0.2;
            }
        }
        return Math.min(cost, 6);
    }

    // ---- the search ----

    /** The least it can still cost. */
    left(x, y, z) {
        const dx = Math.abs(x + 0.5 - this.goal.x), dz = Math.abs(z + 0.5 - this.goal.z);
        const flat = Math.max(dx, dz) + 0.41 * Math.min(dx, dz);
        return Math.max(0, flat + 0.4 * Math.abs(y - this.goal.y) - 1.1 * this.goal.radius);
    }

    distance(place) {
        return Math.hypot(place.x + 0.5 - this.goal.x, place.height - this.goal.y, place.z + 0.5 - this.goal.z);
    }

    reached(place) {
        const { goal } = this;
        if (place.x === Math.floor(goal.x) && place.y === Math.floor(goal.y + EPS) && place.z === Math.floor(goal.z)) return true;
        // not a place to stay
        return !place.door && !place.climb && !place.under && this.distance(place) <= goal.radius;
    }

    /** A way to a place. via is the block run through before a long jump. */
    offer(parent, place, type, cost, via = null) {
        const g = (parent?.g ?? 0) + cost + place.cost;
        const breath = place.under ? (parent?.breath ?? 0) + 1 : 0;
        if (breath > (this.options.breath ?? BREATH)) return;
        const known = this.index.get(place.key);
        for (let other = known; other; other = other.other) if (other.g <= g + EPS && other.breath <= breath) return;
        // under water a longer way with more breath left can be the only one that goes on, so both are kept
        const node = { place, g, parent, type, via, breath, left: known ? known.left : this.left(place.x, place.y, place.z), closed: false, other: place.under ? known : null };
        if (known && !place.under) known.closed = true;
        this.index.set(place.key, node);
        this.push(g + node.left, node);
    }

    /** Somewhere the way might go on, if only it had been seen. */
    unseen(node, [x, y, z], more = 0) {
        if (this.ignored.has(this.key(x, y, z))) return;
        if (node.breath > (this.options.breath ?? BREATH) / 2) return; // it must be able to come back
        const { place } = node;
        const { previous } = this.options;
        let score = node.g + Math.hypot(x - place.x, z - place.z) + this.left(x, y, z) * UNSEEN + more;
        if (previous && Math.hypot(x + 0.5 - previous.x, y + 0.5 - previous.y, z + 0.5 - previous.z) <= STAY) score -= STAY;
        if (!this.frontier || score < this.frontier.score - EPS) this.frontier = { score, node, at: [x, y, z] };
    }

    push(f, node) {
        const { heap } = this;
        const item = { f, node };
        let i = heap.length;
        while (i > 0) {
            const up = (i - 1) >> 1;
            if (heap[up].f <= f) break;
            heap[i] = heap[up];
            i = up;
        }
        heap[i] = item;
    }

    pop() {
        const { heap } = this;
        const first = heap[0];
        const last = heap.pop();
        if (heap.length) {
            let i = 0;
            for (;;) {
                let child = 2 * i + 1;
                if (child >= heap.length) break;
                if (child + 1 < heap.length && heap[child + 1].f < heap[child].f) child++;
                if (heap[child].f >= last.f) break;
                heap[i] = heap[child];
                i = child;
            }
            heap[i] = last;
        }
        return first;
    }

    /** @returns {{node?: Object, limited?: boolean}} the node at the goal, if there is a known way. */
    run(start) {
        this.offer(null, start, null, 0);
        const max = this.options.max_nodes ?? MAX_NODES;
        while (this.heap.length) {
            const { f, node } = this.pop();
            if (node.closed) continue;
            if (this.frontier && f > this.frontier.score * DETOUR + DETOUR_MORE) return {};
            node.closed = true;
            if (!this.nearest || node.left < this.nearest.left) this.nearest = node;
            if (this.reached(node.place)) return { node };
            if (++this.expanded > max) return { limited: true };
            this.expand(node);
        }
        return {};
    }

    // ---- moves ----

    expand(node) {
        const { place } = node;
        const level = []; // per direction: can one walk or step on that way, so that there is no need to jump
        for (let d = 0; d < 4; d++) {
            if (place.door && place.axis !== d % 2) continue;
            level[d] = this.beside(node, d);
        }
        if (place.swim || place.climb) this.upAndDown(node);
        else if (this.cell(place.x, place.y + 1, place.z)?.climb && !place.door) this.climbUp(node); // a ladder that starts over the ground
        if (place.door || place.climb) return;
        for (let d = 0; d < 4; d++) this.diagonal(node, d);
        if (!place.stand || place.floor.slippery || place.floor.holds_back) return;
        for (let d = 0; d < 4; d++) {
            if (level[d] === false) this.jumps(node, place, d, false);
            else if (level[d]?.stand) this.runningJumps(node, level[d], d);
        }
        for (const jump of SLANTED_JUMPS) {
            const { dx, dz } = jump;
            const along_x = dx > 0 ? 0 : 2, along_z = dz > 0 ? 1 : 3;
            if (Math.abs(dx) >= Math.abs(dz) && level[along_x] !== false || Math.abs(dz) >= Math.abs(dx) && level[along_z] !== false) continue;
            const { x, y, z } = place;
            if (this.place(x + Math.sign(dx), y, z + Math.sign(dz))?.stand) continue;
            this.jump(node, place, dx, dz, jump, jump.over, null);
        }
    }

    /**
     * The four ways on. Returns the place one gets to without falling, false when there is none, or null when there is no
     * telling or a wall.
     */
    beside(node, d) {
        const { place } = node;
        const { x, y, z, height } = place;
        const [dx, dz] = DIRECTIONS[d];
        const nx = x + dx, nz = z + dz;
        const next = this.place(nx, y, nz);
        if (next?.unknown) {
            this.unseen(node, next.unknown);
            return null;
        }
        if (next) return this.across(node, next, d) ? next : null;
        const cell = this.cell(nx, y, nz);
        if (cell.hurts) return false;
        if (cell.solid) {
            const up = this.place(nx, y + 1, nz);
            if (!up) return null;
            if (up.unknown) {
                if (!cell.door && cell.top <= 1.5) this.unseen(node, up.unknown, 2);
                return null;
            }
            return this.across(node, up, d) ? up : null;
        }
        if (place.climb) return null;
        // nothing to stand on: what is further down
        const room = this.clear(nx, nz, height, height + HEIGHT);
        if (room !== true) {
            if (room) this.unseen(node, room.unknown);
            return null;
        }
        if (this.panelBetween(place, nx, nz, y, d)) return null;
        for (let low = y - 1; low >= y - WATER_FALL - 1; low--) {
            const below = this.place(nx, low, nz);
            if (below?.unknown) {
                this.unseen(node, below.unknown, 8);
                break;
            }
            if (below) return this.down(node, below) ? below : false;
            if (!this.cell(nx, low, nz).free) break;
        }
        return false;
    }

    /** A door, ladder or trapdoor panel that is in the way of going from one block to the next at this height. */
    panelBetween(place, nx, nz, y, d) {
        for (const at of [y, y + 1]) {
            if (this.cell(place.x, at, place.z)?.panel === d || this.cell(nx, at, nz)?.panel === opposite(d)) return true;
        }
        return false;
    }

    /** To the next block, at most a jump higher. */
    across(node, to, d) {
        const { place } = node;
        // in water or on a ladder the feet can be anywhere in the block
        const height = place.stand ? place.height : Math.max(place.height, Math.min(to.height, place.y + 1));
        const rise = to.height - height;
        if (rise > (place.stand ? JUMP_UP : 0.1) || rise > STEP_UP && place.floor.holds_back) return false;
        if (to.door && (to.axis !== d % 2 || Math.abs(rise) > STEP_UP)) return false;
        if (to.height > place.height && !this.headroom(node, to.height)) return false;
        if (rise < 0 && !to.door && this.clear(to.x, to.z, to.height, height + HEIGHT) !== true) return false;
        if (this.panelBetween(place, to.x, to.z, place.y, d) || to.y !== place.y && this.panelBetween(place, to.x, to.z, to.y, d)) return false;
        if (place.swim && to.y > place.y && this.cell(place.x, place.y + 1, place.z).water) return false; // up to the surface first
        if (rise < -STEP_UP) return this.down(node, to);
        if (to.door && to.shut) {
            if (!place.stand) return false; // hands and feet are busy
            this.offer(node, to, 'door', 1);
        } else if (to.climb) this.offer(node, to, 'climb', rise > STEP_UP ? 3 : 2);
        else if (place.climb) this.offer(node, to, to.swim ? 'swim' : 'climb', 2);
        else if (to.swim || place.swim) this.offer(node, to, 'swim', 2);
        else if (rise > STEP_UP && !(to.floor.stairs && to.floor.facing === d && !place.narrow)) this.offer(node, to, 'step', 2);
        else this.offer(node, to, 'walk', 1 + Math.max(0, rise) * 0.5);
        return true;
    }

    /** Whether there is room over the head to rise to a height. A jump can bump into what is over that, which is harmless. */
    headroom(node, height) {
        const { place } = node;
        const room = this.clear(place.x, place.z, place.height + HEIGHT, height + HEIGHT);
        // what is over the head is seldom looked at. It is learned by looking up, so it is a frontier like any other
        if (room?.unknown) this.unseen(node, room.unknown, 2);
        return room === true;
    }

    /** Off an edge, the block beside being free. */
    down(node, to) {
        const { place } = node;
        const height = place.swim ? place.y + 0.9 : place.height;
        if (to.door) return false;
        if (to.climb) {
            if (to.y < place.y - 1) return false;
            this.offer(node, to, 'climb', 3);
            return true;
        }
        const fall = height - (to.swim ? to.y + 0.9 : to.height);
        if (to.swim) {
            if (fall > WATER_FALL || fall > SAFE_FALL && !this.cell(to.x, to.y - 1, to.z)?.water) return false;
            this.offer(node, to, fall > STEP_UP ? 'drop' : 'swim', 2 + Math.max(0, fall) * 0.5);
            return fall <= STEP_UP;
        }
        if (fall > SAFE_FALL + EPS || to.narrow && fall > 1.01) return false;
        if (fall <= STEP_UP) this.offer(node, to, place.swim ? 'swim' : 'walk', 1);
        else this.offer(node, to, 'drop', 1.5 + fall * 0.5 + (to.floor.crop ? 10 : 0));
        return fall <= STEP_UP;
    }

    upAndDown(node) {
        const { x, y, z, climb } = node.place;
        this.climbUp(node);
        for (let low = y - 1; low >= y - SAFE_FALL - 1; low--) {
            const below = this.place(x, low, z);
            if (below?.unknown) {
                this.unseen(node, below.unknown, climb ? 0 : 4);
                return;
            }
            if (below) {
                if (below.door) return;
                if (below.climb) {
                    if (low === y - 1) this.offer(node, below, 'climb', 2);
                } else if (below.swim) {
                    if (low === y - 1 || climb) this.offer(node, below, low === y - 1 ? 'swim' : 'drop', 2);
                } else if (climb && y - below.height <= SAFE_FALL && !below.narrow) this.offer(node, below, 'drop', 1 + (y - below.height) * 0.5);
                return;
            }
            if (!climb || !this.cell(x, low, z).free) return;
        }
    }

    /** Up a ladder, or up in water. */
    climbUp(node) {
        const { x, y, z, climb, stand, floor } = node.place;
        const above = this.place(x, y + 1, z);
        if (above?.unknown) this.unseen(node, above.unknown, 1);
        else if (above?.climb && !(stand && floor.holds_back)) this.offer(node, above, 'climb', 2);
        else if (above?.swim) this.offer(node, above, 'swim', climb ? 3 : 2);
    }

    /** Between this direction and the next one. */
    diagonal(node, d) {
        const { place } = node;
        const [ax, az] = DIRECTIONS[d], [bx, bz] = DIRECTIONS[(d + 1) % 4];
        const { x, y, z } = place;
        const nx = x + ax + bx, nz = z + az + bz;
        if (place.swim) {
            const to = this.place(nx, y, nz);
            if (to?.swim && this.place(x + ax, y, z + az)?.swim && this.place(x + bx, y, z + bz)?.swim) this.offer(node, to, 'swim', 2.83);
            return;
        }
        if (place.narrow) return;
        let to = this.place(nx, y, nz);
        if (!to) {
            const cell = this.cell(nx, y, nz);
            to = this.place(nx, cell?.free ? y - 1 : y + 1, nz);
        }
        if (!to?.stand || to.door || to.narrow || Math.abs(to.height - place.height) > STEP_UP) return;
        const low = Math.min(place.height, to.height), high = Math.max(place.height, to.height);
        if (high > place.height && this.clear(x, z, place.height + HEIGHT, high + HEIGHT) !== true) return;
        if (this.clear(nx, nz, high, high + HEIGHT) !== true) return;
        let cost = 1.42;
        for (const [cx, cz] of [[x + ax, z + az], [x + bx, z + bz]]) {
            if (this.clear(cx, cz, high + 0.1, high + HEIGHT) !== true) return;
            for (let at = Math.floor(high + EPS); at < high + HEIGHT; at++) if (this.cell(cx, at, cz)?.panel >= 0) return;
            // the feet pass right over the corner of this block
            const corner = this.cell(cx, y, cz);
            const under = this.cell(cx, y - 1, cz);
            if (corner === null || corner.hurts || under === null || under.hurts) return;
            const beside = corner.free ? under : corner;
            if (!beside.solid || Math.abs((corner.free ? y - 1 : y) + beside.top - low) > STEP_UP) cost += 1.5;
        }
        this.offer(node, to, 'walk', cost);
    }

    // ---- jumps ----

    /** Jumps that need a run: from this block through the next one and off its far edge. */
    runningJumps(node, edge, d) {
        const { place } = node;
        if (edge.door || edge.narrow || place.narrow || edge.floor.slippery || edge.floor.holds_back || Math.abs(edge.height - place.height) > 0.1) return;
        const [dx, dz] = DIRECTIONS[d];
        const x = edge.x + dx, z = edge.z + dz;
        const next = this.place(x, edge.y, z);
        if (next) return; // walked on, or not known
        const cell = this.cell(x, edge.y, z);
        if (cell.solid && !cell.hurts) return;
        this.jumps(node, edge, d, true);
    }

    jumps(node, place, d, run) {
        const [dx, dz] = DIRECTIONS[d];
        const over = [];
        for (let i = 0; i < STRAIGHT_JUMPS.length; i++) {
            const jump = STRAIGHT_JUMPS[i];
            const { distance } = jump;
            while (over.length < distance - 1) over.push([dx * (over.length + 1), dz * (over.length + 1)]);
            if (!!jump.run !== run) continue;
            const result = this.jump(node, place, dx * distance, dz * distance, { ...jump, length: distance }, over, run ? place : null);
            if (result === null) return;
        }
    }

    /** @returns {boolean | null} whether it was offered, or null when nothing further that way can be either. */
    jump(node, place, dx, dz, { rise: most, cost, length }, over, via) {
        const { x, y, z, height } = place;
        // over the middle of a jump the body is this high
        const top = height + (length > 2.3 ? JUMP_HEIGHT + HEIGHT : 3);
        const over_head = this.clear(x, z, height + HEIGHT, top);
        if (over_head !== true) {
            if (over_head.unknown) this.unseen(node, over_head.unknown, 6);
            return null;
        }
        for (const [ox, oz] of over) {
            const room = this.clear(x + ox, z + oz, height, top);
            if (room === true) continue;
            if (room.unknown) this.unseen(node, room.unknown, 10);
            return null;
        }
        const tx = x + dx, tz = z + dz;
        for (let ty = y + 1; ty >= y - 2; ty--) {
            const to = this.place(tx, ty, tz);
            if (to === null) {
                if (ty <= y && !this.cell(tx, ty, tz)?.free) return false;
                continue;
            }
            if (to.unknown) {
                if (ty <= y) this.unseen(node, to.unknown, 10);
                return false;
            }
            if (!to.stand || to.door) return false;
            const rise = to.height - height;
            if (rise > most + EPS || rise < LOWEST_LANDING || to.floor.slippery) return false;
            if ((to.narrow || place.narrow) && (length > 2 || (to.narrow || 1) < 0.1 || (place.narrow || 1) < 0.1)) return false;
            if (to.narrow && rise > 0.5) return false;
            if (this.clear(tx, tz, to.height, top) !== true) return false;
            if (rise < 0 && over.some(([ox, oz]) => this.clear(x + ox, z + oz, to.height, height) !== true)) return false;
            this.offer(node, to, 'jump', (via ? 1 : 0) + length + cost + (to.floor.crop ? 10 : 0), via);
            return true;
        }
        return false;
    }
}

const at = ({ x, y, z }) => `(${x}, ${y}, ${z})`;
const middleOf = ([x, y, z]) => ({ x: x + 0.5, y: y + 0.5, z: z + 0.5 });

/** The place the player is in, standing on the edge of a block or not. */
function startPlace(search, from) {
    const [x, y, z] = search.origin;
    const height = from.y;
    // its own blocks may well be out of view, but it fits there and stands on something
    const inside = height - y > 0.01;
    const assume = (ay, cell) => {
        if (search.cell(x, ay, z) === null) search.cells.set(search.key(x, ay, z), cell);
    };
    const below = search.cell(x, y - 1, z);
    const on_high = below?.solid && Math.abs(y - 1 + below.top - height) < 0.05;
    assume(y, inside && !on_high ? floorOf(height - y) : AIR);
    assume(y + 1, AIR);
    if (inside) assume(Math.floor(height + HEIGHT - EPS), AIR);
    if (!inside) assume(y - 1, floorOf(1));

    const own = search.place(x, y, z);
    if (own && !own.unknown) return own;
    const near = [];
    for (const ox of [-0.3, 0.3]) for (const oz of [-0.3, 0.3]) {
        const nx = Math.floor(from.x + ox), nz = Math.floor(from.z + oz);
        for (const ny of [y, y - 1]) {
            const place = search.place(nx, ny, nz);
            if (place?.stand && !place.door && Math.abs(place.height - height) < 0.1) near.push(place);
        }
    }
    const off = (place) => Math.hypot(place.x + 0.5 - from.x, place.z + 0.5 - from.z);
    if (near.length) return near.sort((a, b) => off(a) - off(b))[0];
    // in something that hurts or holds: any way out is a good one
    const cell = search.cell(x, y, z);
    if (!cell.hurts) return null;
    const place = {
        x, y, z, key: search.key(x, y, z), height, stand: true, swim: false, climb: false, door: false, narrow: 0,
        floor: { ...floorOf(1), holds_back: true }, under: false, cost: 0,
    };
    search.places.set(place.key, place);
    return place;
}

function movesTo(node) {
    const moves = [];
    for (let at = node; at.parent; at = at.parent) {
        const { x, y, z } = at.place;
        moves.push({ type: at.type, to: [x, y, z] });
        if (at.via) moves.push({ type: 'walk', to: [at.via.x, at.via.y, at.via.z] });
    }
    return moves.reverse();
}

/**
 * Plans a way through the blocks that were seen. It never leads through or onto a block that was not.
 *
 * Every move goes from the middle of one block to the middle of the next. `to` is the block the feet end in: over a full
 * block that is the block above it, on a slab, chest or path it is that block itself, on a fence the one above it.
 * - walk: to one of the eight blocks around, up or down no more than 0.6, or up stairs from their low side. No jump.
 * - step: one block on and up to 1.2 higher, by jumping.
 * - drop: one block on, or straight down from a ladder, falling up to 3, or up to 6 into water.
 * - jump: over a gap, 2 to 5 blocks on, not always straight. When it needs a run, the walk before it is that run.
 * - swim: any move that begins or ends in water, also up, down, and out onto a bank.
 * - climb: on, up, down and off ladders and vines. From the top one gets off to the side.
 * - door: open the wooden door or gate at `to` and go into it. The next move goes on through.
 *
 * found: moves lead to the goal. partial: they lead to the best place to learn more, by looking at `look`; no moves means
 * looking from here. Then plan again, with `previous: look`. If looking there taught nothing, add it to `ignore`, which
 * makes sure that exploring ends. none: no way, and nothing left to explore.
 *
 * @param {{get: (x: number, y: number, z: number) => Object | undefined}} world - undefined is never seen, not air.
 * @param {{x, y, z}} from - where the feet are.
 * @param {{x, y, z, radius}} goal - a point, reached when the feet are within radius of it or in its block.
 * @param {Object} [options]
 * @param {{x, y, z}} [options.previous] - `look` of the plan before, to not swing between two places alike.
 * @param {{x, y, z}[]} [options.ignore] - points where looking taught nothing.
 * @param {number} [options.breath] - blocks to swim under water at most, 20 with full air.
 * @param {number} [options.max_nodes] - places to consider at most.
 * @returns {{status: 'found' | 'partial' | 'none', moves: {type: string, to: number[]}[], reason?: string, look?: {x, y, z}}}
 */
export function planPath(world, from, goal, options = {}) {
    const search = new Search(world, from, { ...goal, radius: goal.radius ?? 0 }, options);
    const start = startPlace(search, from);
    if (!start) return { status: 'none', moves: [], reason: 'you are not standing on anything you have seen' };
    const { node, limited } = search.run(start);
    const moves = (end) => {
        const list = movesTo(end);
        const [x, y, z] = search.origin;
        // it stood on the edge of the block beside
        if (start.x !== x || start.z !== z || start.y !== y) list.unshift({ type: 'walk', to: [start.x, start.y, start.z] });
        return list;
    };
    if (node) return { status: 'found', moves: moves(node) };
    const { frontier, nearest } = search;
    if (frontier) {
        const [x, y, z] = frontier.at;
        return { status: 'partial', moves: moves(frontier.node), look: middleOf(frontier.at), reason: `you have not seen what is at ${at({ x, y, z })}, on the way there` };
    }
    const close = `the nearest you can get is ${at(nearest.place)}, ${search.distance(nearest.place).toFixed(1)} blocks from it`;
    if (limited && nearest.parent)
        return { status: 'partial', moves: moves(nearest), look: { x: goal.x, y: goal.y, z: goal.z }, reason: `the way is too long to plan at once, and so far ${close}` };
    return { status: 'none', moves: [], reason: limited ? `no way was found in reasonable time, and ${close}` : `there is no way there that you can walk, jump, swim or climb: ${close}` };
}
