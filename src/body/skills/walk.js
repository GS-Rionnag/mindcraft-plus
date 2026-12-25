import { distance, find, seenAgo } from './look.js';
import { travel } from './travel.js';

const REACH_BLOCK = 1.5; // from the middle of a solid block to that of any beside it
const AHEAD = 24; // blocks. Those nearer are sent without asking, also with see-all
const REGION = 48; // how far ahead to ask for what is there. The rest comes on the way
const ASIDE = 10; // for ways around
const MEMORY_MS = 3000; // seen longer ago than this it may well have moved

/** Task: go to something in sight, or seen before. Params: target, closeness, range. */
export async function goTo(ctx, { target, closeness = 3, range = 64 }) {
    const found = await find(ctx, target, range, true);
    if (!found) return;
    const before = await ctx.nextState();
    const reason = await travelTo(ctx, found, closeness);
    let state = await ctx.nextState();
    for (let i = 0; i < 10; i++) { // comes to a stand
        const next = await ctx.nextState();
        const moved = distance(state, next);
        state = next;
        if (moved < 0.01) break;
    }
    const left = distance(groundOf(ctx, found), state).toFixed(1);
    const here = `(${[state.x, state.y, state.z].map(n => n.toFixed(1)).join(', ')})`;
    const name = found.known && found.name !== 'air' ? found.name : `(${found.block.join(', ')})`;
    if (reason) {
        const stayed = distance(before, state) < 1;
        ctx.fail(`You could not get to ${name}: ${reason}. You are ${stayed ? 'still' : 'now'} at ${here}, ${left} blocks from it.`);
        return;
    }
    ctx.log(`You walked to ${name} and are at ${here}, ${left} blocks from it.`);
    // what one remembers can be gone
    const { memory } = ctx.body;
    if (found.entity && Date.now() - (memory.entity(found.entity.id)?.seen_at ?? 0) > MEMORY_MS)
        ctx.log(`That is where you last saw it, ${seenAgo(found.entity.seen_at ?? 0)}. It is not in view now.`);
    if (found.remembered && found.block) {
        const now = memory.get(...found.block);
        if (now && now.name !== found.name) ctx.log(`It is no longer there: at (${found.block.join(', ')}) is ${now.name} now.`);
    }
}

/** Where a target is, for the feet: an entity where it was last seen, a block by the middle of its lower side. */
function groundOf({ body }, { block, entity, point }) {
    if (entity) {
        const { x, y, z } = body.memory.entity(entity.id) ?? entity;
        return { x, y, z };
    }
    return block ? { x: block[0] + 0.5, y: block[1], z: block[2] + 0.5 } : point;
}

/** With see-all: has the blocks between here and a goal in the memory before a way is planned through them. */
async function learnAhead(ctx, goal, near) {
    const state = await ctx.nextState();
    const away = distance(goal, state);
    if (away < near) return;
    const share = Math.min(1, REGION / away);
    const ends = ['x', 'y', 'z'].map(axis => [state[axis], state[axis] + (goal[axis] - state[axis]) * share].sort((a, b) => a - b));
    await ctx.body.learnRegion(ends.map(([low]) => Math.floor(low) - ASIDE), ends.map(([, high]) => Math.floor(high) + ASIDE));
    ctx.check();
}

/**
 * Goes to a target by what was seen on the way.
 * @param {{name, point, block, entity}} target - as find in look.js gives it. An entity is followed when it moves.
 * @param {number} near - how close to get, in blocks. As close as one can stand when that is less.
 * @param {number} [search] - how many blocks a way may be searched for, on top of twice the way there. For what is not worth a long search.
 * @returns {Promise<string | null>} why it did not get there, in words, or null when it did.
 */
export async function travelTo(ctx, target, near, search) {
    // far down is not sent without asking, and without a search all of the way has to be known
    if (ctx.body.sees_all) await learnAhead(ctx, groundOf(ctx, target), search === undefined ? AHEAD : 6);
    return travel(ctx, () => {
        const solid = target.block && ctx.body.memory.get(...target.block)?.top !== undefined;
        return { ...groundOf(ctx, target), radius: Math.max(near, solid ? REACH_BLOCK : 0.5) };
    }, search);
}
