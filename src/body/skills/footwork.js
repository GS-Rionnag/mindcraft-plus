import { lineOver } from './ground.js';

// Steps while the eyes are on something else, as in a fight. The keys give eight directions around the view, and the best of
// them that is known to be safe is taken. What was not seen is not stepped on, so one does not back off over an edge.

/** By eighths of a turn to the right. */
export const KEYS = [['forward'], ['forward', 'right'], ['right'], ['back', 'right'], ['back'], ['back', 'left'], ['left'], ['forward', 'left']];
const LOOK = 1.6; // blocks a step is judged ahead
const RISE = 0.7; // blocks before a step up at which to jump

const unit = ({ x, z }) => { const length = Math.hypot(x, z); return length < 1e-6 ? { x: 0, z: 0 } : { x: x / length, z: z / length }; };

/** A direction along a yaw. */
export const along = (yaw) => ({ x: -Math.sin(yaw * Math.PI / 180), z: Math.cos(yaw * Math.PI / 180) });

const isWater = (block) => !!block?.liquid && block.top === undefined && block.name !== 'lava';

/**
 * How the world is for one who stands or floats in water: the uppermost water is as air, and what is below it bears. On land, and for one on
 * land, water stays what it is, which is not walked into, unless it is to wade.
 * @returns {{world: {get}, state: Object, deep: boolean}} state with y where the feet are for that. deep: there is no ground to stand on.
 */
export function inWater(world, state, wade = false) {
    const seen = {
        get(bx, by, bz) {
            const block = world.get(bx, by, bz);
            // what is under the water by the feet is seldom seen. If it is deep, one swims
            if (!block && isWater(world.get(bx, by + 1, bz))) return { name: 'water', bottom: 0, top: 1 };
            if (!isWater(block)) return block;
            const over = world.get(bx, by + 1, bz);
            return over && { name: block.name, ...isWater(over) && { bottom: 0, top: 1 } };
        },
    };
    if (!state.in_water) return { world: wade ? seen : world, state, deep: false };
    const x = Math.floor(state.x), z = Math.floor(state.z);
    const feet = Math.floor(state.y + 0.01);
    let top = feet;
    while (isWater(world.get(x, top + 1, z))) top++;
    // the head bobs, and the feet may be over the water for a moment
    if (!isWater(world.get(x, top, z)) && isWater(world.get(x, top - 1, z))) top--;
    if (!isWater(world.get(x, top, z))) return { world: wade ? seen : world, state, deep: false }; // only its side is wet
    const deep = isWater(world.get(x, top - 1, z));
    return { world: seen, state: { ...state, y: deep || state.y < top ? top : state.y }, deep };
}

/** Whether something stands in water that is one block deep. */
export function inShallows(world, { x, y, z }) {
    const [bx, by, bz] = [x, y + 0.01, z].map(Math.floor);
    const below = world.get(bx, by - 1, bz);
    return isWater(world.get(bx, by, bz)) && !!below && !isWater(below);
}

/** What a body meets on a straight line, as lineOver has it, also through water for one who is in it or is to wade. */
export function lineTo(memory, now, to, spare, wade) {
    const { world, state } = inWater(memory, now, wade);
    return lineOver(world, state, to, spare);
}

/**
 * The keys for a step.
 * @param {{get}} world - what was seen.
 * @param {Object} state - the player's.
 * @param {{x, z}} wish - where to, as a direction. Its length does not matter.
 * @param {string[]} [last] - the keys held now, which are kept when another step is hardly better.
 * @returns {{keys: string[], fits: number, jump: boolean} | null} jump is also to keep the head out of deep water. fits is 1 for exactly there, and 0 across. Null when no step leads
 *   even roughly there.
 */
export function step(memory, now, wish, { last = [], least = 0.3, look = LOOK, wade = false } = {}) {
    const { world, state, deep } = inWater(memory, now, wade);
    const to = unit(wish);
    if (!to.x && !to.z) return null;
    let best = null;
    KEYS.forEach((keys, i) => {
        const way = along(state.yaw + i * 45);
        const fits = way.x * to.x + way.z * to.z;
        if (fits < least) return;
        const worth = fits + (keys.every(key => last.includes(key)) && last.filter(key => /forward|back|left|right/.test(key)).length === keys.length ? 0.1 : 0);
        if (best && worth <= best.worth) return;
        const line = lineOver(world, state, { x: state.x + way.x * look, z: state.z + way.z * look }, 0.05);
        if (line.problem) return;
        best = { keys, fits, worth, jump: deep || line.rises[0] < RISE };
    });
    return best;
}

/**
 * Which way to run: the heading of sixteen that leads away from all of these the furthest over safe ground.
 * @param {{x, z}[]} from
 * @returns {{yaw, room, ends} | null} room is how many blocks of it are known to be free, and ends says that something was seen there to stop it.
 */
export function wayOut(memory, now, from, heading, far = 6) {
    const { world, state } = inWater(memory, now);
    let best = null;
    for (let i = 0; i < 16; i++) {
        const yaw = i * 22.5 - 180;
        const way = along(yaw);
        const line = lineOver(world, state, { x: state.x + way.x * far, z: state.z + way.z * far }, 0.05);
        const room = Math.max(0, line.length);
        if (room < 1.5) continue;
        const end = { x: state.x + way.x * room, z: state.z + way.z * room };
        // the nearest of them counts, on the way and at its end
        const nearest = Math.min(...from.map(at => Math.min(Math.hypot(end.x - at.x, end.z - at.z), Math.hypot(state.x + way.x * 1.5 - at.x, state.z + way.z * 1.5 - at.z) * 1.6)));
        const turn = heading === undefined ? 0 : Math.abs(((yaw - heading + 540) % 360 + 360) % 360 - 180);
        const worth = nearest + room * 0.3 - turn * 0.012;
        if (!best || worth > best.worth) best = { yaw, room, worth, ends: !!line.problem && !line.unseen };
    }
    return best;
}
