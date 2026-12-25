import { HURTS } from './ground.js';

// Running along a low tunnel, for the tricks: the view points down the tunnel and stays there, a drift is put right by the
// feet, and a corner is one turn. Only what was seen counts. Everything is in blocks, and in the direction of the lane.

const HALF_WIDTH = 0.3; // of the player
const WIDEST = 3; // blocks. In a wider room there is no lane to keep to
const FAR = 24; // cells of the way looked at
const ROOM = 0.12; // kept from a wall on a straight,
const FROM_HOLE = 0.35; // and from what is no wall: a hole, or a floor that hurts
const DRIFTED = 0.06; // more than this off is put right,
const RIGHT = 0.03; // until it is so near, with the slide that is still to come
const SLIDE = 1.2; // ticks of its sideways speed that a body still slides on the ground
const LONGEST = 25; // states of one turn. After that something is not as it thought
const STOPS = 2.5; // and of its speed until it stands, about

/** How it takes a corner. Found by tests/unit/train_corners.js; distances are to the edge of the inner wall. */
export const CORNER = {
    tap: 1.1, // no tap begins nearer than this
    turn: 1.1, // the view starts to turn
    side: 0, // the key to the side goes down,
    side_until: 50, // and up again when the view has fewer degrees than this left to turn
    resume: 35, // degrees between where it moves and the new way at which tapping goes on
    prepare: 2.7, // from here on it moves over to one side:
    wide: 0.73, // 0 to the wall inside, 1 to the wall outside
};

const DIRECTIONS = [[0, 1], [0, -1], [1, 0], [-1, 0]];
const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
export const yawOf = ([x, z]) => Math.atan2(-x, z) * 180 / Math.PI;

/** Whether one can stand in a cell with the roof as low as a card wants it. undefined when what was seen of it does not say. */
function low(world, [x, y, z], roof) {
    const floor = world.get(x, y - 1, z), over = world.get(x, y + roof, z);
    let sure = !!floor && !!over;
    if (floor && (floor.top !== 1 || HURTS.has(floor.name) || floor.open !== undefined) || over && over.bottom !== 0) return false;
    for (let up = 0; up < roof; up++) {
        const block = world.get(x, y + up, z);
        if (!block) sure = false;
        else if (block.top !== undefined || block.liquid || block.climbable || HURTS.has(block.name)) return false;
    }
    return sure || undefined;
}

/** The cells to both sides of one, across a direction, up to a wall or a hole that was seen: [first, last] along the side axis, and for each whether what ends it there is no wall. */
function band(world, cell, axis, roof) {
    const at = (side) => axis === 'x' ? [side, cell[1], cell[2]] : [cell[0], cell[1], side];
    const own = axis === 'x' ? cell[0] : cell[2];
    let first = own, last = own;
    while (last - own < WIDEST && low(world, at(last + 1), roof) !== false) last++;
    while (own - first < WIDEST && low(world, at(first - 1), roof) !== false) first--;
    const wall = (cell) => [0, 1].some(up => world.get(cell[0], cell[1] + up, cell[2])?.top === 1);
    return [first, last, !wall(at(first - 1)), !wall(at(last + 1))];
}

/** The key that moves it up or down along an axis across its lane, by where the view points. */
function sideKey(across, toward, { yaw }) {
    const view = yaw * Math.PI / 180;
    const right = across === 'x' ? -Math.cos(view) : -Math.sin(view);
    return right * toward > 0 ? 'right' : 'left';
}

/** Whether the feet may go there: onto a floor that was seen, or against a wall that was. */
function safe(world, [x, y, z]) {
    if ([0, 1].some(up => world.get(x, y + up, z)?.top === 1)) return true;
    const floor = world.get(x, y - 1, z);
    return floor?.top === 1 && !HURTS.has(floor.name) && [0, 1].every(up => !HURTS.has(world.get(x, y + up, z)?.name));
}

/** Where a tunnel that ends at a wall goes on to one side, by the air seen there, though its floor is still hidden. */
function opening(world, { axis, sign, sides, direction }, [x, y, z], roof) {
    const cell = (forth, side) => axis === 'x' ? [x + forth * sign, y, side] : [side, y, z + forth * sign];
    const wall = (at) => [0, 1].some(up => world.get(at[0], at[1] + up, at[2])?.top === 1);
    const air = (at) => [0, 1].some(up => world.get(at[0], at[1] + up, at[2])?.top === undefined && world.get(at[0], at[1] + up, at[2])) && !wall(at);
    const own = axis === 'x' ? z : x;
    let end = 0;
    while (end < 2 && !wall(cell(end + 1, own))) end++;
    if (end === 2) return null;
    const open = [[sides[0] - 1, -1], [sides[1] + 1, 1]].filter(([side]) => air(cell(end, side)));
    if (open.length !== 1) return null; // to both sides, or none: the walker looks first
    const [[side, outside]] = open;
    let first = end;
    while (end - first < WIDEST && !wall(cell(first - 1, side)) && world.get(...cell(first - 1, side))) first--;
    const along = direction[0] ? x * sign : z * sign;
    // cells count from their lower corner, whichever way it goes
    return { direction: axis === 'x' ? [0, outside] : [outside, 0], edge: along + first + (sign > 0 ? 0 : -1), outside };
}

/**
 * The straight piece of tunnel that a way begins with, going one way.
 * @param {number[][]} cells - the way, from the block the body is in.
 * @param {boolean} hidden - the way ends there only because the rest was not seen yet.
 * @returns {{direction, axis, across, sign, sides, open, length, corner?}} sides: the first and last free cell across, open: whether
 *   there is no wall beyond them, length: how
 *   many cells it goes on, corner: {direction, edge} of the piece after it. edge is where the wall inside the corner ends.
 */
function piece(world, cells, direction, roof, hidden) {
    const axis = direction[0] ? 'x' : 'z', across = axis === 'x' ? 'z' : 'x', sign = direction[0] || direction[1];
    const along = (cell) => (axis === 'x' ? cell[0] : cell[2]) * sign, side = (cell) => axis === 'x' ? cell[2] : cell[0];
    let sides = null, open = [false, false], furthest = along(cells[0]), last_cell = cells[0], whole = true;
    for (const cell of cells) {
        whole = false;
        if (along(cell) < furthest) break; // it goes back
        if (sides && (side(cell) < sides[0] || side(cell) > sides[1])) {
            const outside = side(cell) > sides[1] ? 1 : -1;
            if (!low(world, cell, roof)) break;
            const [first, last] = band(world, cell, axis, roof);
            if (last - first >= WIDEST) break;
            return { direction, axis, across, sign, sides, open, length: furthest - along(cells[0]),
                corner: { direction: axis === 'x' ? [0, outside] : [outside, 0], edge: sign > 0 ? first : -(last + 1), outside } };
        }
        if (!low(world, cell, roof)) break;
        const [first, last, ...holes] = band(world, cell, across, roof);
        // where a tunnel branches off to the side it is wide for a moment
        const now = sides ? [Math.max(sides[0], first), Math.min(sides[1], last)] : [first, last];
        open = [first, last].map((end, i) => end === now[i] && holes[i] || !!sides && now[i] === sides[i] && open[i]);
        sides = now;
        furthest = along(cell);
        last_cell = cell;
        whole = true;
    }
    if (!sides) return null;
    const found = { direction, axis, across, sign, sides, open, length: furthest - along(cells[0]) };
    const corner = hidden && whole && opening(world, found, last_cell, roof);
    return corner ? { ...found, corner } : found;
}

export class Tunnel {
    constructor(roof, corner = CORNER) {
        this.roof = roof;
        this.numbers = corner;
        this.lane = null;
        this.side = null; // the key that puts a drift right
        this.turning = false;
        this.turned = 0;
    }

    leave() {
        this.lane = null;
        this.turning = false;
        this.turned = 0; // for how many states now
        this.side = null;
    }

    /**
     * What to do in a low tunnel.
     * @param {Object} walker - state, velocity, world
     * @param {number[][]} way - the cells still to go
     * @param {boolean} hidden - the way ends where nothing more was seen
     * @returns {{yaw, keys, tap, corner} | null} null when it is not in one, or it is over soon: then the walker does as always
     */
    steer({ state, velocity, world }, way, hidden = false) {
        const own = [Math.floor(state.x), Math.floor(state.y + 0.01), Math.floor(state.z)];
        const cells = [own, ...way].slice(0, FAR);
        let lane = null, shortest = hidden && this.lane ? 1 : 2;
        const now = this.lane?.direction;
        if (now) lane = piece(world, cells, now, this.roof, hidden);
        if (this.turning && this.next) {
            // round the corner when it is in the new piece and going that way
            const next = piece(world, cells, this.next, this.roof, hidden);
            const speed = Math.hypot(velocity.x, velocity.z);
            const goes = speed > 0.05 ? (velocity.x * this.next[0] + velocity.z * this.next[1]) / speed : 0;
            const past = (this.lane.axis === 'x' ? state.x : state.z) * this.lane.sign - this.edge;
            if (next && next.length > 0 && (past > HALF_WIDTH && goes > 0.5 || !lane?.corner)) {
                lane = next;
                shortest = 1;
                this.turning = false;
                this.side = null;
            }
        }
        // the way as planned by now does not go round there, or it has not come round: the walker sorts it out
        const last = cells.at(-1), round = this.turning && (last[0] - own[0]) * this.next[0] + (last[2] - own[2]) * this.next[1];
        this.turned = this.turning ? this.turned + 1 : 0;
        if (this.turning && (this.turned > LONGEST || !lane?.corner && way.length > 1 && round <= 0)) {
            this.leave();
            return null;
        }
        // a turn that began is finished: in the corner itself the tunnel looks as wide as a room
        if (this.turning) return this._round(state, velocity, world);
        if (hidden && !way.length && this.lane && !this.turning) {
            // it is at the end of what is planned: no stop while there is floor it has seen, for the rest shows any moment
            const on = this._go(yawOf(this.lane.direction), ['forward', 'sprint'], state, velocity, world);
            if (on.keys.length || Math.hypot(velocity.x, velocity.z) > 0.05) return on;
        }
        if (!lane || !lane.corner && lane.length < shortest) {
            lane = DIRECTIONS.map(direction => piece(world, cells, direction, this.roof, hidden)).filter(found => found && found.length >= (found.corner ? 1 : 2))
                .sort((a, b) => b.length - a.length)[0];
            this.turning = false;
        }
        if (!lane || lane.sides[1] - lane.sides[0] >= WIDEST) {
            this.leave();
            return null;
        }
        this.lane = lane;
        const run = this._along(lane, state, velocity, world);
        // the rest of the way is not planned yet: on, as far as the floor was seen
        return hidden && !lane.corner && lane.length ? { ...this._go(run.yaw, run.keys, state, velocity, world), tap: run.tap } : run;
    }

    _along(lane, state, velocity, world) {
        const { numbers } = this;
        const { axis, across, sign, sides, open, corner } = lane;
        const at = state[across], slide = velocity[across];
        const free = [sides[0] + HALF_WIDTH, sides[1] + 1 - HALF_WIDTH];
        const left = corner ? corner.edge - state[axis] * sign : Infinity;
        const yaw = yawOf(lane.direction);
        const angle = Math.abs(wrap(Math.atan2(-velocity.x, velocity.z) * 180 / Math.PI - yaw));
        const keys = ['forward', 'sprint'];
        if (corner && left <= numbers.turn) this.turning = true;
        if (corner) {
            this.next = corner.direction;
            this.edge = corner.edge;
        }
        if (this.turning) return this._round(state, velocity, world);
        const middle = (free[0] + free[1]) / 2;
        const known = (side) => low(world, axis === 'x' ? [Math.floor(state.x), Math.floor(state.y + 0.01), side] : [side, Math.floor(state.y + 0.01), Math.floor(state.z)], this.roof);
        const room = open.map(hole => (hole ? FROM_HOLE : ROOM));
        const most = free[1] - free[0];
        // too narrow for both: the wall may be touched, the hole not
        if (room[0] + room[1] > most) for (const i of [0, 1]) room[i] = open[0] === open[1] ? most / 2 : open[i] ? Math.min(FROM_HOLE, most) : Math.max(0, most - FROM_HOLE);
        const [from, to] = [free[0] + room[0], free[1] - room[1]];
        let aim = Math.min(Math.max(at, from), to);
        if (corner && left < numbers.prepare) aim = Math.min(Math.max(middle + corner.outside * (1 - 2 * numbers.wide) * (most / 2 - ROOM), from), to);
        if (Math.floor(aim) !== Math.floor(at) && !known(Math.floor(aim))) aim = at; // it does not step aside to where it saw nothing
        const off = aim - (at + slide * SLIDE);
        if (Math.abs(off) > (this.side ? RIGHT : DRIFTED) && (!this.side || Math.sign(off) === this.side)) this.side = Math.sign(off);
        else this.side = null;
        if (this.side) keys.push(sideKey(across, this.side, state));
        return { yaw, keys, tap: left > numbers.tap && angle < numbers.resume, corner: !!corner };
    }

    /** The turn itself. */
    _round(state, velocity, world) {
        const { numbers, lane, next, edge } = this;
        const to = yawOf(next), left = edge - state[lane.axis] * lane.sign;
        const keys = ['forward', 'sprint'];
        this.side = null;
        if (left <= numbers.side && Math.abs(wrap(to - state.yaw)) > numbers.side_until) keys.push(sideKey(lane.across, next[0] || next[1], state));
        return this._go(to, keys, state, velocity, world);
    }

    /** Whether by now more is known than a way that ended where nothing was seen. */
    more(world, [x, y, z]) {
        return [this.lane?.direction, this.next].some(way => way && low(world, [x + way[0], y, z + way[1]], this.roof));
    }

    /** The nearest floor on the way it has not seen, as a point to look at: a level view does not show what is before the feet. */
    _unseen(state, world) {
        const [dx, dz] = this.turning ? this.next : this.lane.direction;
        const y = Math.floor(state.y + 0.01);
        for (let far = 0; far <= 2; far += 0.5) {
            const [x, z] = [Math.floor(state.x + dx * far), Math.floor(state.z + dz * far)];
            if ([0, 1].some(up => world.get(x, y + up, z)?.top === 1)) return null;
            if (!world.get(x, y - 1, z)) return { x: x + 0.5, y, z: z + 0.5 };
        }
        return null;
    }

    /** On round a corner, but never to where no floor was seen. */
    _go(yaw, keys, state, velocity, world) {
        const view = state.yaw * Math.PI / 180;
        const on = (far) => [Math.floor(state.x + velocity.x * STOPS - Math.sin(view) * far), Math.floor(state.y + 0.01), Math.floor(state.z + velocity.z * STOPS + Math.cos(view) * far)];
        return { yaw, keys: safe(world, on(0)) && safe(world, on(HALF_WIDTH)) ? keys : [], tap: false, corner: true, look: this._unseen(state, world) };
    }
}
