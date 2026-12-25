import { lineOver } from './ground.js';

// Steps while the eyes are on something else, as in a fight. The keys give eight directions around the view, and the best of
// them that is known to be safe is taken. What was not seen is not stepped on, so one does not back off over an edge.

const KEYS = [['forward'], ['forward', 'right'], ['right'], ['back', 'right'], ['back'], ['back', 'left'], ['left'], ['forward', 'left']];
const LOOK = 1.6; // blocks a step is judged ahead
const RISE = 0.7; // blocks before a step up at which to jump

const unit = ({ x, z }) => { const length = Math.hypot(x, z); return length < 1e-6 ? { x: 0, z: 0 } : { x: x / length, z: z / length }; };

/** A direction along a yaw. */
export const along = (yaw) => ({ x: -Math.sin(yaw * Math.PI / 180), z: Math.cos(yaw * Math.PI / 180) });

/**
 * The keys for a step.
 * @param {{get}} world - what was seen.
 * @param {Object} state - the player's.
 * @param {{x, z}} wish - where to, as a direction. Its length does not matter.
 * @param {string[]} [last] - the keys held now, which are kept when another step is hardly better.
 * @returns {{keys: string[], fits: number, jump: boolean} | null} fits is 1 for exactly there, and 0 across. Null when no step leads
 *   even roughly there.
 */
export function step(world, state, wish, { last = [], least = 0.3, look = LOOK } = {}) {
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
        best = { keys, fits, worth, jump: line.rises[0] < RISE };
    });
    return best;
}

/**
 * Which way to run: the heading of sixteen that leads away from all of these the furthest over safe ground.
 * @param {{x, z}[]} from
 * @returns {{yaw, room} | null} room is how many blocks of it are known to be free.
 */
export function wayOut(world, state, from, heading, far = 6) {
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
        if (!best || worth > best.worth) best = { yaw, room, worth };
    }
    return best;
}
