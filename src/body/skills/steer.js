import { column } from './ground.js';
import { flatDistance, yawTo } from './look.js';

// Walking with the eyes somewhere else: which keys keep to a line whatever the view, and where that can be done.

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const KEYS = [[0, ['forward']], [45, ['forward', 'right']], [90, ['right']], [135, ['back', 'right']], [180, ['back']], [-135, ['back', 'left']], [-90, ['left']], [-45, ['forward', 'left']]];
const AHEAD = 0.7; // blocks along the line to the point it heads for. Further on, it strays more
const STAY = 4; // degrees another choice has to be better by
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
    }

    keys(state, from, to) {
        const near = onLine(from, to, state);
        const left = flatDistance(near, to);
        const part = left > AHEAD ? AHEAD / left : 1;
        const point = { x: near.x + (to.x - near.x) * part, z: near.z + (to.z - near.z) * part };
        const off = wrap(yawTo(state, point) - state.yaw);
        const cost = (choice) => Math.abs(wrap(off - choice[0])) - (choice === this.choice ? STAY : 0);
        const best = KEYS.reduce((a, b) => cost(b) < cost(a) ? b : a, this.choice ?? KEYS[0]);
        this.since++;
        if (best !== this.choice && (!this.choice || this.since >= LEAST)) {
            this.choice = best;
            this.since = 0;
        }
        return [...this.choice[1]];
    }
}

export const TURN_BACK_MS = 500; // until the view is on the way again
const LANE = 9; // blocks judged, which is over a second and a half at a sprint
const LEVEL = 0.1;
const ASIDE = 0.8; // blocks the planned way may be beside a straight line and still count as straight
const SPRINT = 0.281; // blocks a tick

/**
 * Whether the way ahead can be walked without looking: straight, and with one more block on both sides of the body seen,
 * level and harmless. Without the view one strays by up to half a block, which on a narrow bridge is a fall.
 * @returns {{spare: number, way: number, why: string}} as in the eyes of Limbs. spare is less the time to turn back.
 */
export function laneAhead(world, state, moves, index, speed) {
    const none = (why) => ({ spare: 0, way: 0, why });
    const points = [];
    for (let i = index; i < moves.length && (!points.length || flatDistance(points.at(-1), state) < LANE); i++) {
        const { type, to: [x, y, z] } = moves[i];
        if (type !== 'walk' || Math.abs(y - state.y) > LEVEL) return none('the way was not level');
        points.push({ x: x + 0.5, z: z + 0.5 });
    }
    const end = points.at(-1);
    const length = end ? flatDistance(end, state) : 0;
    if (length < 1) return none('the way was nearly over');
    if (points.some(point => flatDistance(point, onLine(state, end, { ...point, y: 0 })) > ASIDE)) return none('the way had a bend');
    const judged = new Set();
    for (let d = 0; d <= length; d += 0.5) {
        const x = state.x + (end.x - state.x) * d / length, z = state.z + (end.z - state.z) * d / length;
        for (let cx = Math.floor(x - 0.3) - 1; cx <= Math.floor(x + 0.3) + 1; cx++) {
            for (let cz = Math.floor(z - 0.3) - 1; cz <= Math.floor(z + 0.3) + 1; cz++) {
                const key = `${cx},${cz}`;
                if (judged.has(key)) continue;
                judged.add(key);
                const found = column(world, cx, cz, state.y);
                if (found.unseen && d < 1) continue; // beside its own feet, which are out of view. It came over that
                if (found.unseen) return none('not all of the ground beside the way was seen');
                if (found.problem || Math.abs(found.support - state.y) > LEVEL) return none('the ground beside the way was not level and free');
            }
        }
    }
    return { spare: length / Math.max(speed, SPRINT) * 50 - TURN_BACK_MS, way: yawTo(state, end), why: '' };
}
