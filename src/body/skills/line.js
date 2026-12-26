// Where to look to dig several blocks one behind the other without moving the mouse. A person holds the button and puts the
// crosshair where it goes through two or three blocks: when the first is gone, it is on the next.

const REACH = 4.3; // the game allows 4.5 from the eye to the side of a block
const ACROSS = [0, 0.2, -0.2, 0.42, -0.42]; // of the middle of a side
const SPARE = 1.2; // degrees that the view may be off, for a hand is never exact
const LEAN_SPARE = 2;
const WORTH = 30; // degrees one turns to have one block more in the same line
const CRACKED = 25; // degrees one turns not to lose the crack in the block one is on
const MOST = 10; // blocks looked at, the nearest
const LEANS = [0.95, 0.85, 0.75, 0.6, 0.45, 0.3, 0.15];

const key = (at) => at.join();
const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const isAir = (block) => block.name === 'air' || block.name === 'cave_air';

/** How far apart two views are, in degrees that the crosshair moves. */
export function apart(a, b) {
    return Math.hypot(wrap(a.yaw - b.yaw) * Math.cos((a.pitch + b.pitch) / 2 * Math.PI / 180), a.pitch - b.pitch);
}

/**
 * Goes along a view from block to block, and calls each(at) until that returns true or it is out of reach.
 * @param {{x, eye, z}} state - of the player.
 */
function along({ x, eye, z }, { yaw, pitch }, each) {
    const [turn, tilt] = [yaw * Math.PI / 180, pitch * Math.PI / 180];
    const way = [-Math.sin(turn) * Math.cos(tilt), -Math.sin(tilt), Math.cos(turn) * Math.cos(tilt)];
    const from = [x, eye, z];
    const at = from.map(Math.floor);
    const next = way.map((v, i) => v === 0 ? Infinity : ((v > 0 ? at[i] + 1 : at[i]) - from[i]) / v);
    for (;;) {
        const axis = next.indexOf(Math.min(...next));
        if (next[axis] > REACH) return;
        at[axis] += Math.sign(way[axis]);
        next[axis] += Math.abs(1 / way[axis]);
        if (each(at)) return;
    }
}

/**
 * The blocks to dig that a view goes through one behind the other, by key: up to the first that is to stay or was never seen.
 * @param {Set<string>} wanted
 * @param {Set<string>} gone - places that are empty by now, whatever the memory says.
 */
function through(state, view, wanted, gone, memory) {
    const found = [];
    along(state, view, at => {
        const id = key(at);
        if (wanted.has(id)) {
            found.push(id);
            return false;
        }
        if (gone.has(id)) return false;
        const block = memory.get(...at);
        return !block || !isAir(block) && !(block.liquid && block.top === undefined);
    });
    return found;
}

/** As through, for a view that may be a little off to any side: all of them have to meet the same first. */
function surely(state, view, wanted, gone, memory, spare = SPARE) {
    let found = through(state, view, wanted, gone, memory);
    const across = spare / Math.max(0.2, Math.cos(view.pitch * Math.PI / 180));
    for (const [yaw, pitch] of [[across, 0], [-across, 0], [0, spare], [0, -spare]]) {
        if (!found.length) return found;
        const other = through(state, { yaw: view.yaw + yaw, pitch: view.pitch + pitch }, wanted, gone, memory);
        if (other[0] !== found[0]) return [];
        const same = found.findIndex((id, i) => other[i] !== id);
        if (same >= 0) found = found.slice(0, same);
    }
    return found;
}

/** The view that has a point under the crosshair. */
function viewOf({ x, eye, z }, [px, py, pz]) {
    const [dx, dy, dz] = [px - x, py - eye, pz - z];
    return { yaw: Math.atan2(-dx, dz) * 180 / Math.PI, pitch: -Math.atan2(dy, Math.hypot(dx, dz)) * 180 / Math.PI };
}

/**
 * The view to dig from where the player stands: as many blocks in one line as possible, for as little turning as possible.
 * @param {{x, eye, z, yaw, pitch, target}} state - of the player.
 * @param {Array<{at: number[]}>} blocks - to dig.
 * @param {Set<string>} [gone] - places that are empty by now, as x,y,z.
 * @returns {{yaw, pitch, at, count} | null} at: the first block that breaks. null when none is in a clear line and in reach.
 */
export function bestView(state, blocks, memory, gone = new Set()) {
    const wanted = new Set(blocks.map(({ at }) => key(at)));
    const eye = [state.x, state.eye, state.z];
    const on = state.target?.block && key(state.target.block);
    let best = null;
    const tryView = (view) => {
        const turn = apart(state, view);
        // no line is longer than all of them
        if (best && turn - WORTH * Math.min(4, wanted.size) - CRACKED >= best.cost) return;
        const found = surely(state, view, wanted, gone, memory);
        const cost = turn - WORTH * found.length - (found[0] === on ? CRACKED : 0);
        if (found.length && (!best || cost < best.cost)) best = { ...view, cost, at: found[0].split(',').map(Number), count: found.length };
    };
    tryView({ yaw: state.yaw, pitch: state.pitch });
    const away = ({ at }) => Math.hypot(...at.map((v, i) => v + 0.5 - eye[i]));
    for (const { at } of blocks.toSorted((a, b) => away(a) - away(b)).slice(0, MOST)) {
        for (const axis of [0, 1, 2]) {
            const side = eye[axis] > at[axis] + 1 ? 1 : eye[axis] < at[axis] ? 0 : null;
            if (side === null) continue;
            for (const a of ACROSS) for (const b of ACROSS) {
                const point = at.map(v => v + 0.5);
                point[axis] = at[axis] + side;
                point[(axis + 1) % 3] += a;
                point[(axis + 2) % 3] += b;
                tryView(viewOf(state, point));
            }
        }
    }
    return best;
}

/** As far as the view can go towards the next one with the crosshair still on a block, or null when it cannot move. */
export function leanTo(state, at, to, memory, gone) {
    const only = new Set([key(at)]);
    const turn = wrap(to.yaw - state.yaw);
    for (const part of LEANS) {
        const view = { yaw: state.yaw + turn * part, pitch: state.pitch + (to.pitch - state.pitch) * part };
        if (surely(state, view, only, gone, memory, LEAN_SPARE).length) return view;
    }
    return null;
}
