import { flatDistance, yawTo } from './look.js';
import { lineOver } from './ground.js';
import { travelUntil } from './follow.js';
import { bodiesNear, groundAt } from './track.js';
import { isDrowning } from './air.js';
import { attacks } from './foes.js';
import { travel } from './travel.js';

// Staying at a place, and getting away from one.

const DIRECTIONS = 16;
const TRIES = 5; // directions
const APART = 40; // degrees between two that are tried
const TURNING = 2; // blocks that turning right round is worth
const PAST = 1.5; // blocks further than asked for, to come to a stand beyond it
const ROOM = 3.5; // blocks to keep from others on the way. A creeper goes off within 3
const NOBODY = new Set();
const NEAR = 24; // blocks from one of those, within which it rather turns its back on it: it walks here meanwhile
const WIDE = 4.5; // blocks of water. A bank further off than that is no longer just across
const BEYOND = 3; // blocks of ground there have to be behind it
const DEEP = 4; // blocks. It goes down less than that by itself
const SEARCH = 30; // blocks walked without getting nearer, on top of twice the distance

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const at = ({ x, y, z }) => `(${[x, y, z].map(n => n.toFixed(1)).join(', ')})`;

/** Task: stay. Params: seconds, strict. There is nothing yet that strict would switch off. */
export async function stay(ctx, { seconds = -1 }) {
    const start = await ctx.nextState();
    const ends = seconds < 0 ? Infinity : Date.now() + seconds * 1000;
    let state = start;
    for (let held = null; Date.now() < ends; state = await ctx.nextState()) {
        if (isDrowning(ctx.body.memory, state)) { // to stay under a roof there would be to die
            const { x, y, z } = state;
            await travel(ctx, () => ({ x, y, z, radius: 1 }));
            held = null;
            continue;
        }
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
        const yaw = freeDirection(world, bodiesNear(memory), state, start, distance, tried);
        if (yaw === null) break;
        tried.push(yaw);
        const to = [0, 1, 2, 3].map(more => pointAt(start, yaw, distance + PAST + more)).find(point => !isWater(world, point, state.y)) ?? pointAt(start, yaw, distance + PAST);
        const goal = () => ({ ...to, y: groundAt(world, to.x, state.y, to.z) ?? state.y, radius: 1 });
        // What is behind it, it sees only now. To look for a way down there would be to stand at the edge with a zombie at its back, and
        // out of a lake it swam back to that zombie, since it is there only on dry ground
        const watch = (now) => there(now) ? 'there' : tried.length < TRIES && now.on_ground && !now.in_water && wayTo(world, now, to).shut ? 'edge' : null;
        const result = await travelUntil(ctx, goal, watch, { search: SEARCH + 2 * distance });
        reason = result.reason ?? reason;
        state = await ctx.nextState();
    }
    for (let i = 0; i < 5; i++) state = await ctx.nextState(); // comes to a stand
    const text = `${away().toFixed(1)} blocks away from where you were, at ${at(state)}`;
    // it slides on a little after letting go, and never back
    if (away() >= distance - 0.1) ctx.log(`You are ${text}.`);
    else ctx.fail(`You could not get ${distance} blocks away${reason ? `: ${reason}` : ''}. You are ${text}.`);
}

const pointAt = ({ x, z }, yaw, away) => ({ x: x - Math.sin(yaw * Math.PI / 180) * away, z: z + Math.cos(yaw * Math.PI / 180) * away });

/** Whether water was seen at a point, at the height of the feet or below. */
const isWater = ({ get }, { x, z }, y) => [0, -1].some(up => get(Math.floor(x), Math.floor(y + 0.01) + up, Math.floor(z))?.liquid);

/**
 * How far a straight way leads by what was seen: {length, unseen, shut}. shut is whether it ends where one does not get away to: at a
 * deep drop or at water. It leads on over a ditch or a brook, but only when it is sure that one gets out on the other side and
 * can go on from there. Taken for a shore, every channel in a field turned it round, until the zombie was there.
 */
function wayTo(world, from, to) {
    let start = { x: from.x, y: from.y, z: from.z }, length = 0;
    for (;;) {
        const line = lineOver(world, start, to);
        const shut = { length: length + line.length, shut: true };
        if (!/^water/.test(line.problem ?? '')) {
            // round lava on this side it finds its way
            const burns = length > 0 && /^lava/.test(line.problem ?? '');
            return { length: shut.length, unseen: line.unseen, shut: burns || isDeep(world, line) };
        }
        const bank = bankOver(world, start, to, line);
        if (!bank) return shut;
        const whole = flatDistance(start, to), over = flatDistance(start, bank);
        const beyond = (over + BEYOND) / whole;
        const on = lineOver(world, bank, { x: start.x + (to.x - start.x) * beyond, z: start.z + (to.z - start.z) * beyond });
        // a strip between that and something worse is no place to go to
        if (on.problem && !on.unseen && !on.problem.startsWith('water')) return shut;
        if (over >= whole) return { length: length + whole, shut: false };
        length += over;
        start = bank;
    }
}

/** The ground on the other side of the water that a line ends at, or null when none is near that one surely gets up on. */
function bankOver(world, start, to, { length, at: water }) {
    const whole = flatDistance(start, to);
    const way = { x: (to.x - start.x) / whole, z: (to.z - start.z) / whole };
    for (let wide = 0; wide < WIDE; wide += 0.25) {
        const far = Math.max(length, 0) + 0.5 + wide;
        const point = { x: start.x + way.x * far, z: start.z + way.z * far };
        const y = standAt(world, point, start.y);
        // out of the water one gets no higher than onto a block level with it, and over a narrow ditch one jumps
        if (y !== null) return y <= water[1] + 1 || wide < 2 && y <= start.y + 0.1 ? { ...point, y } : null;
    }
    return null;
}

/** Where the feet are on the ground that was seen at a point, about as high as y, or null. Farmland and paths are a little lower than a block. */
function standAt({ get }, { x, z }, y) {
    const [cx, cz] = [x, z].map(Math.floor);
    const open = (level) => { const block = get(cx, level, cz); return block && block.top === undefined && !block.liquid; };
    const under = Math.ceil(y - 0.01) - 1;
    const level = [under + 1, under, under - 1].find(level => get(cx, level, cz)?.top >= 0.8);
    return level !== undefined && open(level + 1) && open(level + 2) ? level + get(cx, level, cz).top : null;
}

/** Whether a line ends at a drop that was seen, and is too deep to go down, as far as is known. It does not lean out to look. */
function isDeep({ get }, { problem, at: end }) {
    if (!problem?.startsWith('a drop')) return false;
    const [x, y, z] = end;
    return Array.from({ length: DEEP - 1 }, (_, i) => get(x, y - i, z)).every(block => block?.top === undefined);
}

/** How much nearer than ROOM a straight way comes to somebody, from 0 to 1. Who is near already only counts if it goes nearer. */
function meets(bodies, from, to) {
    const way = { x: to.x - from.x, z: to.z - from.z };
    const length = Math.hypot(way.x, way.z) || 1;
    return Math.max(0, ...bodies.map(({ x, y, z }) => {
        if (Math.abs(y - from.y) > ROOM) return 0;
        const off = { x: x - from.x, z: z - from.z };
        const along = Math.min(Math.max((off.x * way.x + off.z * way.z) / length, 0), length);
        const room = Math.min(ROOM, Math.hypot(off.x, off.z));
        return room && 1 - Math.min(1, Math.hypot(off.x - way.x / length * along, off.z - way.z / length * along) / room);
    }));
}

/** How much a direction leads towards the hostile creatures near by, from 0 for right away from one next to it to 1. */
function towards(bodies, from, to) {
    const hostile = bodies.filter(body => flatDistance(body, from) < NEAR && attacks(body, flatDistance(body, from), NOBODY));
    if (!hostile.length) return 0;
    const yaw = yawTo(from, to);
    return hostile.reduce((sum, one) => sum + (1 + Math.cos((yawTo(from, one) - yaw) * Math.PI / 180)) / 2 * Math.min(1, 1.5 * (1 - flatDistance(one, from) / NEAR)), 0) / hostile.length;
}

/**
 * The direction from the start in which it gets furthest by what was seen, does not run into anybody, leads away from what is
 * hostile, and does not have to turn much.
 */
function freeDirection(world, bodies, state, start, distance, tried) {
    let best = null;
    for (let i = 0; i < DIRECTIONS; i++) {
        const yaw = wrap(state.yaw + i * 360 / DIRECTIONS);
        if (tried.some(other => Math.abs(wrap(yaw - other)) < APART)) continue;
        const to = pointAt(start, yaw, distance);
        const line = wayTo(world, state, to);
        // it goes on a little further than that, see moveAway
        const shut = wayTo(world, state, pointAt(start, yaw, distance + PAST)).shut ? 1 : 0;
        // what was not seen may be open or not
        const free = line.length + (line.unseen ? (flatDistance(state, to) - line.length) / 2 : 0);
        const score = Math.min(free, distance) - (meets(bodies, state, to) + towards(bodies, state, to) + shut) * Math.max(distance, 4 * TURNING) - Math.abs(wrap(yawTo(state, to) - state.yaw)) / 180 * TURNING;
        if (!best || score > best.score) best = { yaw, score };
    }
    return best?.yaw ?? null;
}
