// Where a body can walk in a straight line on a course, and how far the goal still is.

import { FLOOR } from './courses.js';

const BODY = 0.3;
const CORNER = 0.02; // how far from a wall the way round a corner goes

export class Way {
    /** @param {number} room - how much more room than its own width a body is given beside walls */
    constructor(course, room = 0) {
        const { blocks, goal } = course;
        this.goal = goal;
        this.course = course;
        this.half = BODY + room - 1e-6;
        const walls = new Uint8Array(blocks.width * blocks.length);
        for (let x = 0; x < blocks.width; x++) for (let z = 0; z < blocks.length; z++) walls[x * blocks.length + z] = blocks.get(x, FLOOR, z) !== 0 || blocks.get(x, FLOOR + 1, z) !== 0;
        this.wall = (x, z) => x >= 0 && z >= 0 && x < blocks.width && z < blocks.length ? walls[x * blocks.length + z] !== 0 : blocks.get(x, FLOOR, z) !== 0 || blocks.get(x, FLOOR + 1, z) !== 0;
        this.after = new Map();
        const points = [];
        const off = BODY + room + CORNER;
        // the corners one walks round: a wall block with nothing beside it on two sides
        for (let x = 0; x < blocks.width; x++) for (let z = 0; z < blocks.length; z++) {
            if (!this.wall(x, z)) continue;
            for (const [a, b] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
                if (this.wall(x + a, z) || this.wall(x, z + b) || this.wall(x + a, z + b)) continue;
                points.push({ x: a < 0 ? x - off : x + 1 + off, z: b < 0 ? z - off : z + 1 + off, left: Infinity });
            }
        }
        this.points = points;
        const open = new Set(points);
        for (const point of points) if (this.clear(point, this._goalFrom(point))) point.left = this._toGoal(point);
        while (open.size) {
            let next = null;
            for (const point of open) if (!next || point.left < next.left) next = point;
            open.delete(next);
            for (const point of open) {
                const left = next.left + Math.hypot(point.x - next.x, point.z - next.z);
                if (left < point.left && this.clear(point, next)) point.left = left;
            }
        }
    }

    _goalFrom({ x, z }) {
        const { x1, x2, z1, z2 } = this.goal;
        const inside = Math.min(0.15, (x2 - x1) / 2);
        return { x: Math.min(x2 - inside, Math.max(x1 + inside, x)), z: Math.min(z2 - inside, Math.max(z1 + inside, z)) };
    }

    _toGoal(from) {
        const at = this._goalFrom(from);
        return Math.hypot(at.x - from.x, at.z - from.z);
    }

    /** Whether a body goes from one place to the other in a straight line without meeting a wall. */
    clear(from, to) {
        const { half } = this;
        const dx = to.x - from.x, dz = to.z - from.z;
        const x1 = Math.floor(Math.min(from.x, to.x) - half), x2 = Math.floor(Math.max(from.x, to.x) + half);
        const z1 = Math.floor(Math.min(from.z, to.z) - half), z2 = Math.floor(Math.max(from.z, to.z) + half);
        for (let x = x1; x <= x2; x++) for (let z = z1, end = z2; z <= end; z++) {
            if (z === z1 && Math.abs(dx) > 1e-9) {
                // only the part of the line that is near this row of blocks
                const a = (x - half - from.x) / dx, b = (x + 1 + half - from.x) / dx;
                const za = from.z + dz * Math.max(0, Math.min(a, b)), zb = from.z + dz * Math.min(1, Math.max(a, b));
                z = Math.max(z1, Math.floor(Math.min(za, zb) - half - 1e-6));
                end = Math.min(z2, Math.floor(Math.max(za, zb) + half + 1e-6));
                if (z > end) break;
            }
            if (!this.wall(x, z)) continue;
            let first = 0, last = 1;
            for (const [at, step, low, high] of [[from.x, dx, x - half, x + 1 + half], [from.z, dz, z - half, z + 1 + half]]) {
                if (Math.abs(step) < 1e-9) {
                    if (at <= low || at >= high) last = -1;
                } else {
                    const a = (low - at) / step, b = (high - at) / step;
                    first = Math.max(first, Math.min(a, b));
                    last = Math.min(last, Math.max(a, b));
                }
            }
            if (first < last) return false;
        }
        return true;
    }

    /**
     * The place to head for: the goal if one can walk straight to it, else the corner that makes the shortest way.
     * Corners nearer than `past` count as passed.
     */
    next(from, past = 0) {
        const goal = this._goalFrom(from);
        if (this.clear(from, goal)) return { ...goal, left: this._toGoal(from), last: true };
        let best = null, least = Infinity;
        for (const point of this.points) {
            const away = Math.hypot(point.x - from.x, point.z - from.z), left = point.left + away;
            if (left < least && away >= past && this.clear(from, point)) {
                best = point;
                least = left;
            }
        }
        return best ? { x: best.x, z: best.z, left: least } : { ...goal, left: 2 * this._toGoal(from) };
    }

    /** The place to head for after a corner, or null if the corner is the goal. */
    following(corner) {
        if (corner.last) return null;
        const key = corner.x * 4096 + corner.z;
        if (!this.after.has(key)) {
            const next = this.next(corner, 0.3);
            this.after.set(key, Math.hypot(next.x - corner.x, next.z - corner.z) > 0.3 ? next : null);
        }
        return this.after.get(key);
    }

    /** Blocks to walk from here to the goal. */
    left(from) {
        return this.next(from).left;
    }
}
