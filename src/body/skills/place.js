import { flatDistance, yawTo } from './look.js';
import { lineOver } from './ground.js';
import { travelUntil } from './follow.js';
import { groundAt } from './track.js';

// Staying at a place, and getting away from one.

const DIRECTIONS = 16;
const TRIES = 5; // directions
const APART = 40; // degrees between two that are tried
const TURNING = 2; // blocks that turning right round is worth
const PAST = 1.5; // blocks further than asked for, to come to a stand beyond it
const SEARCH = 30; // blocks walked without getting nearer, on top of twice the distance

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const at = ({ x, y, z }) => `(${[x, y, z].map(n => n.toFixed(1)).join(', ')})`;

/** Task: stay. Params: seconds, strict. There is nothing yet that strict would switch off. */
export async function stay(ctx, { seconds = -1 }) {
    const start = await ctx.nextState();
    const ends = seconds < 0 ? Infinity : Date.now() + seconds * 1000;
    let state = start;
    for (let held = null; Date.now() < ends; state = await ctx.nextState()) {
        // on the bottom of deep water one has to come up for air
        const keys = state.in_water && (!state.on_ground || state.air < 300) ? ['jump'] : [];
        if (keys.join() === held) continue;
        held = keys.join();
        await ctx.body.hold(keys);
    }
    await ctx.body.hold([]);
    const moved = flatDistance(state, start);
    ctx.log(`You stayed for ${seconds} seconds and are at ${at(state)}.${moved > 1 ? ` Something moved you ${moved.toFixed(0)} blocks meanwhile.` : ''}`);
}

/** Task: go some way off. Params: distance. */
export async function moveAway(ctx, { distance }) {
    const { memory } = ctx.body;
    const world = { get: (x, y, z) => memory.get(x, y, z) };
    const start = await ctx.nextState();
    let state = start;
    const away = () => flatDistance(state, start);
    const there = (now) => {
        state = now;
        return away() >= distance && now.on_ground && !now.in_water;
    };
    const tried = [];
    let reason = null;
    while (tried.length < TRIES && !there(state)) {
        const yaw = freeDirection(world, state, start, distance, tried);
        if (yaw === null) break;
        tried.push(yaw);
        const to = { x: start.x - Math.sin(yaw * Math.PI / 180) * (distance + PAST), z: start.z + Math.cos(yaw * Math.PI / 180) * (distance + PAST) };
        const goal = () => ({ ...to, y: groundAt(world, to.x, state.y, to.z) ?? state.y, radius: 1 });
        const result = await travelUntil(ctx, goal, there, { search: SEARCH + 2 * distance });
        reason = result.reason ?? reason;
        state = await ctx.nextState();
    }
    for (let i = 0; i < 5; i++) state = await ctx.nextState(); // comes to a stand
    const text = `${away().toFixed(1)} blocks away from where you were, at ${at(state)}`;
    // it slides on a little after letting go, and never back
    if (away() >= distance - 0.1) ctx.log(`You are ${text}.`);
    else ctx.fail(`You could not get ${distance} blocks away${reason ? `: ${reason}` : ''}. You are ${text}.`);
}

/** The direction from the start in which it gets furthest by what was seen, and does not have to turn much. */
function freeDirection(world, state, start, distance, tried) {
    let best = null;
    for (let i = 0; i < DIRECTIONS; i++) {
        const yaw = wrap(state.yaw + i * 360 / DIRECTIONS);
        if (tried.some(other => Math.abs(wrap(yaw - other)) < APART)) continue;
        const to = { x: start.x - Math.sin(yaw * Math.PI / 180) * distance, z: start.z + Math.cos(yaw * Math.PI / 180) * distance };
        const line = lineOver(world, state, to);
        // what was not seen may be open or not
        const free = line.length + (line.unseen ? (flatDistance(state, to) - line.length) / 2 : 0);
        const score = Math.min(free, distance) - Math.abs(wrap(yawTo(state, to) - state.yaw)) / 180 * TURNING;
        if (!best || score > best.score) best = { yaw, score };
    }
    return best?.yaw ?? null;
}
