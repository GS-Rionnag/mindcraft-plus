import { HURTS, column } from './ground.js';
import { flatDistance, yawTo } from './look.js';

// Walking with the eyes somewhere else: which keys keep to a line whatever the view, and where that can be done.

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const KEYS = [[0, ['forward']], [45, ['forward', 'right']], [90, ['right']], [135, ['back', 'right']], [180, ['back']], [-135, ['back', 'left']], [-90, ['left']], [-45, ['forward', 'left']]];
const AHEAD = 0.7; // blocks along the line to the point it heads for. Further on, it strays more
const STAY = 4; // degrees another choice has to be better by
const MOMENT = 6; // ticks W stays down although the way is across the view
const LEAST = 3; // ticks a key stays as it is, or A and D flicker

/** The point of the line between two points that is nearest to a third. */
export function onLine(from, to, { x, y, z }) {
    const length = flatDistance(from, to) || 1;
    const way = { x: (to.x - from.x) / length, z: (to.z - from.z) / length };
    const gone = (x - from.x) * way.x + (z - from.z) * way.z;
    return { x: from.x + way.x * gone, y, z: from.z + way.z * gone };
}

/** Which keys walk along a line while the view is anywhere. */
export class Steer {
    constructor() {
        this.reset();
    }

    reset() {
        this.choice = null;
        this.since = LEAST;
        this.across = 0;
    }

    keys(state, from, to) {
        const near = onLine(from, to, state);
        const left = flatDistance(near, to);
        const part = left > AHEAD ? AHEAD / left : 1;
        const point = { x: near.x + (to.x - near.x) * part, z: near.z + (to.z - near.z) * part };
        const off = wrap(yawTo(state, point) - state.yaw);
        const cost = (choice) => Math.abs(wrap(off - choice[0])) - (choice === this.choice ? STAY : 0);
        // W stays down while that gets it on at all, and through a moment in which it does not, as the end of a hit is
        this.across = Math.abs(off) < 80 ? 0 : this.across + 1;
        const choices = this.across <= MOMENT && Math.abs(off) < 125 ? KEYS.filter(([, keys]) => keys.includes('forward')) : KEYS;
        const best = choices.reduce((a, b) => cost(b) < cost(a) ? b : a, choices.includes(this.choice) ? this.choice : KEYS[0]);
        this.since++;
        if (best !== this.choice && (!this.choice || this.since >= LEAST)) {
            this.choice = best;
            this.since = 0;
        }
        return [...this.choice[1]];
    }
}

export const TURN_BACK_MS = 500; // until the view is on the way again
const GLANCE_BACK_MS = 250; // after a glance, in which the way stays on the screen
const LANE = 9.5; // blocks judged, over a second and a half at a sprint
const LEVEL = 0.1;
const DOWN = 1.05; // blocks. A step down of one is run over without a look at it
const EVEN = [-LEVEL, LEVEL], SLOPE = [-DOWN, LEVEL];
const ASIDE = 0.8; // blocks the planned way may be beside a straight line and still count as straight
const SPRINT = 0.281; // blocks a tick

/** Whether a block one can only bump into is at the feet: no drop, and nothing that hurts, at the height of the head either. */
function isWall(world, x, y, z) {
    const [feet, head] = [world.get(x, y, z), world.get(x, y + 1, z)];
    return feet?.top >= 1 && feet.bottom === 0 && !feet.climbable && feet.open === undefined && !HURTS.has(feet.name) && !!head && !HURTS.has(head.name) && !head.liquid;
}

/**
 * Whether the way ahead can be walked without looking: straight, and with one more block on both sides of the body seen,
 * level and harmless, or a wall. Without the view one strays by less than a block, which on a narrow bridge is a fall.
 * @param {{x, z}} [past] - where it heads for first, when it passes something at a distance. From there on it is much the same way.
 * @returns {{spare: number, glance: number, way: number, why: string}} as in the eyes of Limbs. Less the time to turn back.
 */
export function laneAhead(world, state, moves, index, speed, past = null) {
    const none = (why) => ({ spare: 0, glance: 0, way: 0, why });
    if (past) return shifted(world, state, past, moves[index], speed);
    const points = [];
    let even = true;
    for (let i = index; i < moves.length && (!points.length || flatDistance(points.at(-1), state) < LANE); i++) {
        const { type, to: [x, y, z] } = moves[i];
        if (type !== 'walk' || Math.abs(y - state.y) > LEVEL) even = false;
        if (!SLOPES.has(type)) break;
        points.push({ x: x + 0.5, z: z + 0.5 });
    }
    const end = points.at(-1);
    const length = end ? flatDistance(end, state) : 0;
    if (length < 1) return none(even ? 'the way was nearly over' : 'the way was not level');
    if (points.some(point => flatDistance(point, onLine(state, end, { ...point, y: 0 })) > ASIDE)) return none('the way had a bend');
    const way = yawTo(state, end);
    const far = Math.min(length, LANE);
    const [blocks, why] = even ? judge(world, state, end, far) : [0, 'the way was not level'];
    return { spare: spareFor(blocks, speed), glance: spareFor(blocks >= far ? blocks : judge(world, state, end, far, SLOPE)[0], speed, GLANCE_BACK_MS), way, why };
}

const SLOPES = new Set(['walk', 'drop']);
const spareFor = (blocks, speed, back = TURN_BACK_MS) => Math.max(0, blocks / Math.max(speed, SPRINT) * 50 - back);

/** The same for a way that goes past something: to the side of it and then on. */
function shifted(world, state, past, move, speed) {
    const [first, on] = [flatDistance(past, state), flatDistance(past, middleOf(move))];
    const beyond = Math.min(on, Math.max(LANE - first, 3)) / (on || 1);
    let [far, why] = judge(world, state, past, first);
    if (far >= first) {
        const more = judge(world, { ...past, y: state.y }, { x: past.x + (move.to[0] + 0.5 - past.x) * beyond, z: past.z + (move.to[2] + 0.5 - past.z) * beyond }, on * beyond);
        [far, why] = [far + more[0], more[1]];
    }
    return { spare: spareFor(far, speed), glance: spareFor(far, speed, GLANCE_BACK_MS), way: yawTo(state, past), why };
}

const middleOf = ({ to: [x, , z] }) => ({ x: x + 0.5, z: z + 0.5 });

/**
 * How far a straight line can be walked without looking, up to far blocks, and what ends it: [blocks, why].
 * @param {number[]} steps - how far the ground may go down and up, from one block to the next and beside the way.
 */
function judge(world, state, end, far, [down, up] = EVEN) {
    const length = flatDistance(end, state) || 1;
    const judged = new Set();
    let floor = state.y;
    for (let d = 0; d <= far; d += 0.5) {
        const x = state.x + (end.x - state.x) * d / length, z = state.z + (end.z - state.z) * d / length;
        if (down < -LEVEL) { // the ground under it goes down with the way
            const { support } = column(world, Math.floor(x), Math.floor(z), floor);
            if (support < floor - LEVEL && support >= floor + down) {
                floor = support;
                judged.clear();
            }
        }
        const [x1, x2, z1, z2] = [x - 0.3, x + 0.3, z - 0.3, z + 0.3].map(Math.floor);
        for (let cx = x1 - 1; cx <= x2 + 1; cx++) {
            for (let cz = z1 - 1; cz <= z2 + 1; cz++) {
                const beside = cx < x1 || cx > x2 || cz < z1 || cz > z2;
                const key = `${cx},${cz},${beside}`;
                if (judged.has(key)) continue;
                judged.add(key);
                if (beside && isWall(world, cx, Math.floor(floor + 0.01), cz)) continue;
                const found = column(world, cx, cz, floor);
                if (found.unseen && d < 1) continue; // beside its own feet, which are out of view. It came over that
                if (found.unseen) return [d - 0.5, 'not all of the ground beside the way was seen'];
                const step = found.support - floor;
                // on a slope a step up beside it only holds it on its line, and what it came down from is behind it
                const behind = (cx + 0.5 - x) * (end.x - state.x) + (cz + 0.5 - z) * (end.z - state.z) < 0;
                if (down < -LEVEL && (beside || behind) && step > 0) continue;
                if (found.problem || step < down || step > up) return [d - 0.5, 'the ground beside the way was not level and free'];
            }
        }
    }
    return [far, 'the way was nearly over'];
}
