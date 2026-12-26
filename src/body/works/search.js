// The way over natural ground with digging in it: each way costs its seconds, and what is quickest wins. It is worked out from
// the goal, as GroundWay does it, and adds to that what the calm walk does not price: gaps, water, and the jobs, which join
// two floors that are there already. Costs are in blocks of way, as in GroundWay.

import { AROUND, GroundWay, Heap } from '../calm/ground_way.js';
import { AIR, Blocks, UNKNOWN } from '../calm/physics.js';
import { STUFF, carries, falls, isFirm, isFree, mayBreak, nameOf, objection } from './may_dig.js';
import { PRICES, diggingTicks } from './prices.js';

const { pace } = PRICES;
const SWIM = 5.1 * pace, IN_AND_OUT = 5 * pace; // for a block, and for getting in or out
const LEAP = 3 * pace; // on top of the blocks, for a jump over a gap
const WIDEST_GAP = 3;
const LEVEL_UNSEEN = 10 * pace; // for each level still to climb where nobody has looked
export const THICKEST = 3; // blocks of a wall that is opened
export const HIGHEST = 4; // blocks up in one cut
export const MOST_CUT = 4; // blocks dug for it
export const REACH = 4.2; // from the eye to a block
const EYE = 1.62;
const LOOKED = 24; // blocks around a place that was looked at in vain in which looking further on gets dearer
const LIKELY = 2; // blocks from ground that was seen, within which unseen ground with free air over it goes on as high
const BEHIND = 12; // blocks behind an unseen place in which a wall is looked for
const SHUT = 100; // blocks of way that such a place costs more, so that it is tried last
const SIDES = AROUND.slice(0, 4);
const NEAR = Array.from({ length: (2 * LIKELY + 1) ** 2 }, (_, i) => [i % (2 * LIKELY + 1) - LIKELY, Math.floor(i / (2 * LIKELY + 1)) - LIKELY]);

/** How high a floor is in whole blocks, or null if a job cannot begin or end on it: only a little snow may lie there. */
const levelOf = ({ y }) => y - Math.floor(y) < 0.3 ? Math.floor(y) : null;

/** From the eye of who stands there to the nearest part of a block. */
export function awayFrom([x, y, z], cell) {
    const eye = [x + 0.5, y + EYE, z + 0.5];
    return Math.hypot(...eye.map((v, i) => Math.max(cell[i] - v, 0, v - cell[i] - 1)));
}

/** What is known of a piece of world, by what each cell is for the body and what it is for digging. */
export function knownBlocks({ width, height, length }, cells, stuff) {
    const blocks = new Blocks(width, height, length);
    Object.assign(blocks, { cells, stuff, outside: UNKNOWN });
    blocks.stuffAt = (x, y, z) => x < 0 || y < 0 || z < 0 || x >= width || y >= height || z >= length ? STUFF.UNSEEN : stuff[(y * length + z) * width + x];
    return blocks;
}

/**
 * Gives the floors first that lie on short ways to the body, which is 3 to 5 times as quick. Since GroundWay takes short cuts
 * between floors it has gone over, a way can come out a block longer than from the whole table. A job has to win by far more.
 */
class HeapTowards extends Heap {
    constructor(at) {
        super();
        this.rest = (node) => Math.hypot(node.x - at.x, node.z - at.z);
    }

    push(cost, node) {
        super.push(cost + this.rest(node), node);
    }

    pop() {
        const [cost, node] = super.pop(), { left } = node.next;
        return [cost > left + this.rest(node) + 1e-9 ? Infinity : left, node];
    }
}

export const keyOf = ({ stand, exit }) => `${stand} ${exit}`;

export class WorksWay extends GroundWay {
    /**
     * @param {Blocks} blocks - from knownBlocks
     * @param {Object} settings - those of the calm walk, and with them
     *   table: what each block takes (priceTable), jobs: whether to dig at all, looked: where it went to look in vain, as [{x, z, times}],
     *   struck: jobs that are not to be thought of again, by keyOf, keep: the one it is on its way to, which costs no habit again, idle: works out nothing until again() is called
     */
    constructor(blocks, goal, settings) {
        super(blocks, goal, { looked: [], struck: new Set(), keep: null, jobs: true, idle: false, ...settings });
    }

    plan(from, most) {
        if (this.settings.idle) this.freshen();
        else super.plan(from, most);
    }

    /** Brings the floors up to date with what is known, and no more. */
    freshen() {
        for (const i of this.stale) this.columns[i] = this._column(i % this.blocks.width, Math.floor(i / this.blocks.width));
        this.stale.clear();
    }

    /** The floor a body is on, whether or not a way leads on from there. */
    standsOn({ x, y, z }) {
        let best = null;
        for (const [dx, dz] of [[0, 0], [0.3, 0.3], [0.3, -0.3], [-0.3, 0.3], [-0.3, -0.3]]) {
            for (const floor of this._at(Math.floor(x + dx), Math.floor(z + dz))?.floors ?? []) if (floor.y <= y + 0.6 && (!best || floor.y > best.y + 0.01)) best = floor;
            if (best && y - best.y < 1.3) break;
        }
        return best;
    }

    _column(x, z) {
        const { blocks } = this, column = super._column(x, z);
        column.seen = column.floors;
        column.water = [];
        column.tops = []; // of what nobody has seen but the air over it, as a bank is seen from its foot
        for (let y = 0; y < blocks.height - 2; y++) {
            if (blocks.get(x, y + 1, z) !== AIR || blocks.get(x, y + 2, z) !== AIR) continue;
            if (blocks.stuffAt(x, y, z) === STUFF.WATER) column.water.push({ x: x + 0.5, y: y + 0.9, z: z + 0.5, water: true });
            else if (blocks.get(x, y, z) === UNKNOWN) column.tops.push({ x: x + 0.5, y: y + 1, z: z + 0.5, top: true, room: blocks.get(x, y + 3, z) === AIR });
        }
        return column;
    }

    /** Whether a wall that was seen is right behind an unseen place, towards the goal: from its other side, or over what hides its foot. */
    _shut(at) {
        const { goal, blocks: { stuffAt } } = this, far = Math.hypot(goal.x - at.x, goal.z - at.z);
        let y = Math.floor(at.y);
        for (let s = 0.4; s < Math.min(far, BEHIND); s += 0.4) {
            const x = Math.floor(at.x + (goal.x - at.x) * s / far), z = Math.floor(at.z + (goal.z - at.z) * s / far), floor = this._step(x, z, y);
            if (floor) y = Math.floor(floor.y + 0.01);
            else if (isFirm(stuffAt(x, y + 1, z)) && (isFirm(stuffAt(x, y, z)) || isFirm(stuffAt(x, y + 2, z)))) return true;
        }
        return false;
    }

    _unseen(at) {
        const { goal, settings } = this;
        let doubt = settings.doubt;
        // it went to see the end of something, and that goes on
        for (const { x, z, times } of settings.looked) if (Math.hypot(at.x - x, at.z - z) < LOOKED) doubt *= 1.5 ** times;
        return (Math.hypot(goal.x - at.x, goal.z - at.z) + LEVEL_UNSEEN * Math.max(0, goal.y - at.y)) * doubt + 1 + (this._shut(at) ? SHUT : 0);
    }

    /**
     * The foot of a wall that it only came by is often unseen, and to look there seemed a way through it, for behind
     * what was not seen all is taken as open.
     */
    _likely() {
        for (const [i, column] of this.columns.entries()) {
            if (!column.tops.length) continue;
            const x = i % this.blocks.width, z = Math.floor(i / this.blocks.width);
            const likely = column.tops.filter(({ y }) => NEAR.some(([dx, dz]) => this._at(x + dx, z + dz)?.seen.some(floor => floor.y === y)));
            column.floors = [...column.seen, ...likely.map(({ top: _, ...floor }) => ({ ...floor, left: Infinity, likely: true }))];
        }
    }

    _begin() {
        this.entries = 0;
        if (!this.from) this._likely();
        const all = super._begin(), heap = this.from ? new HeapTowards(this.from) : all;
        if (heap !== all) for (const [cost, node] of all.items) heap.push(cost, node);
        for (const [i, { water, tops }] of this.columns.entries()) {
            for (const node of water) node.next = { left: Infinity, to: null, climbs: 0, ahead: Infinity, done: false };
            if (!this.settings.jobs) continue;
            const x = i % this.blocks.width, z = Math.floor(i / this.blocks.width);
            for (const node of tops) {
                if (this.columns[i].floors.some(({ y, likely }) => likely && y === node.y)) continue;
                node.next = { left: Infinity, to: null, climbs: 0, ahead: 0, done: false };
                if (!SIDES.some(([dx, dz]) => mayBreak(this.blocks.stuffAt(x + dx, node.y - 1, z + dz)))) continue;
                const to = { x: node.x, y: node.y, z: node.z, to: null, unknown: true };
                to.left = this._unseen(to);
                Object.assign(node.next, { left: to.left + 1, to });
                heap.push(node.next.left, node);
            }
        }
        return heap;
    }

    _around(heap, floor_here, here, settings) {
        this.entries++;
        if (floor_here === this.own) { // that is all it wanted to know
            heap.items.length = 0;
            return;
        }
        const { water, top } = floor_here, x = Math.floor(floor_here.x), z = Math.floor(floor_here.z);
        if (!water && !top) super._around(heap, floor_here, here, settings);
        if (!top) this._swims(heap, floor_here, here, x, z);
        if (!water && !top) this._gaps(heap, floor_here, here, x, z);
        if (!water && settings.jobs) this._jobs(heap, floor_here, here, x, z);
    }

    _offer(heap, node, left, to, ahead) {
        if (node.next.done || left >= node.next.left) return;
        Object.assign(node.next, { left, to, climbs: 0, ahead });
        heap.push(left, node);
    }

    /** Out of the water onto here, or from anywhere into the water here. */
    _swims(heap, floor_here, here, x, z) {
        const { y: at_y, water } = floor_here;
        for (const [dx, dz, far] of AROUND) {
            const column = this._at(x + dx, z + dz);
            if (!column) continue;
            const from = (node) => {
                const wet = water && node.water, down = node.y - at_y;
                if (wet ? Math.abs(down) > 0.1 : water ? down < 0 || down > 3.1 : down < -0.2 || down > 1) return;
                if (dx && dz && !(this._passes(x + dx, z, node.y, at_y) && this._passes(x, z + dz, node.y, at_y))) return;
                this._offer(heap, node, here.left + far * (wet ? SWIM : 1) + (wet ? 0 : IN_AND_OUT), floor_here, here.ahead + far);
            };
            column.water.forEach(from);
            if (water) column.floors.forEach(from);
        }
    }

    _gaps(heap, floor_here, here, x, z) {
        for (const [dx, dz] of SIDES) for (let far = 2; far <= WIDEST_GAP + 1; far++) {
            const feet = Math.floor(floor_here.y + 0.01), cx = x + dx * (far - 1), cz = z + dz * (far - 1);
            if (this.blocks.get(cx, feet, cz) !== AIR || this.blocks.get(cx, feet + 1, cz) !== AIR || this.blocks.get(cx, feet + 2, cz) !== AIR) break;
            for (const floor of this._at(x + dx * far, z + dz * far)?.floors ?? [])
                if (floor.room && Math.abs(floor.y - floor_here.y) < 0.2) this._offer(heap, floor, here.left + far + LEAP, floor_here, here.ahead + far);
        }
    }

    /** The jobs that end here. */
    _jobs(heap, floor_here, here, x, z) {
        const level = levelOf(floor_here);
        if (level === null) return;
        for (const [dx, dz] of SIDES) {
            for (let far = 2; far <= THICKEST + 1 && !floor_here.top; far++) this._job(heap, floor_here, here, 'open', [x, level, z], [dx, dz], far, 0);
            // the last step goes up onto it, so no snow may be there
            if (floor_here.y === level) for (let high = 2; high <= HIGHEST; high++) this._job(heap, floor_here, here, 'cut', [x, level, z], [dx, dz], high, high);
        }
    }

    /** One job, from a stand so far away and so much lower. The way from the exit to the stand goes along [dx, dz]. */
    _job(heap, floor_here, here, kind, exit, [dx, dz], far, high) {
        const stand = [exit[0] + dx * far, exit[1] - high, exit[2] + dz * far], { blocks: { stuffAt }, settings: { table } } = this;
        const from = this._at(stand[0], stand[2])?.floors.find(floor => levelOf(floor) === stand[1]);
        if (!from || from.next.done || high && !from.room) return;
        const cells = [], each = [], tall = high ? 3 : 2, dug = [];
        let wear = 0, unseen = 0, before = [];
        for (let i = 1; i < far; i++) {
            const [cx, cz] = [stand[0] - dx * i, stand[2] - dz * i], feet = stand[1] + (high ? i : 0);
            const floor = stuffAt(cx, feet - 1, cz);
            // under what stands there the floor cannot be seen. It has to show before a foot goes there
            if (floor !== STUFF.UNSEEN && !carries(stuffAt, [cx, feet - 1, cz])) return;
            const here_ticks = [];
            dug[i] = 0;
            for (let up = tall - 1; up >= 0; up--) {
                const stuff = stuffAt(cx, feet + up, cz);
                if (isFree(stuff)) continue;
                if (stuff === STUFF.UNSEEN ? high || i === 1 || i === far - 1 : !mayBreak(stuff)) return;
                const one = stuff === STUFF.UNSEEN ? null : table[nameOf(stuff)];
                if (stuff !== STUFF.UNSEEN && !one) return;
                const ticks = one ? one.ticks : (before[up] ?? Math.max(0, ...before.filter(v => v !== undefined))), cell = [cx, feet + up, cz];
                if (awayFrom(stand, cell) > REACH) return;
                here_ticks[up] = ticks;
                each.push(ticks);
                if (one) wear += one.wear;
                else unseen += ticks * (PRICES.unseen - 1);
                cells.push(cell);
                dug[i]++;
            }
            before = here_ticks;
            // what comes down into it
            if (dug[i]) for (let up = feet + tall; falls(stuffAt(cx, up, cz)); up++) each.push(table[nameOf(stuffAt(cx, up, cz))].ticks);
        }
        // else it is a shorter job, from another place or to another
        if (!dug[1] || !dug[far - 1] || high && cells.length > MOST_CUT) return;
        const ticks = diggingTicks(each) + PRICES.standing, extra = (this.settings.keep === keyOf({ stand, exit }) ? 0 : PRICES.habit) + wear + unseen * PRICES.unevenness;
        const left = here.left + far + (high * PRICES.climb + ticks + extra) * pace;
        if (left >= from.next.left || !from.likely && !carries(stuffAt, [stand[0], stand[1] - 1, stand[2]]) || !floor_here.top && !floor_here.likely && !carries(stuffAt, [exit[0], exit[1] - 1, exit[2]])) return;
        if (this.settings.struck.has(keyOf({ stand, exit })) || objection(stuffAt, { cells, stand, exit })) return;
        const job = { kind, stand, exit, cells, ticks, extra };
        // unknown keeps the search from looking for a straight way through it
        this._offer(heap, from, left, { x: floor_here.x, y: floor_here.y, z: floor_here.z, left: here.left, to: null, unknown: true, job, node: floor_here }, here.ahead + far);
    }

    /**
     * The quickest way from a place.
     * @returns {{ticks: number, jobs: Array<{kind, stand, exit, cells, ticks}>, look: ?{x, y, z}} | null} look: where it leads into what nobody has seen
     */
    best(from) {
        let node = this.standsOn(from);
        const { left } = node?.next ?? { left: Infinity }, jobs = [];
        if (left === Infinity) return null;
        for (let i = 0; i < 500; i++) {
            const { to } = node.next;
            if (!to || to === this.end) break;
            if (to.unknown && !to.job) return this._answer(left, jobs, { x: to.x, y: to.y, z: to.z });
            if (to.job) jobs.push(to.job);
            node = to.job ? to.node : to;
        }
        return this._answer(left, jobs, null);
    }

    _answer(left, jobs, look) {
        return { ticks: left / pace - jobs.reduce((sum, { extra }) => sum + extra, 0), jobs: jobs.map(({ extra: _, ...job }) => job), look };
    }

    /** Works all of it out anew, by what is known now. */
    again(from, jobs = true, most = Infinity) {
        this.freshen();
        this._likely();
        this.from = from;
        this.own = from && this.standsOn(from);
        Object.assign(this.settings, { jobs, idle: false });
        this.job = null;
        this.stale.add(0);
        this.plan(null, most);
        return !this.job;
    }
}
