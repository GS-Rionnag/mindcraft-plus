import { distance, find, seenAgo } from './look.js';
import { NO_WAY, travel } from './travel.js';

const REACH_BLOCK = 1.5; // from the middle of a solid block to that of any beside it
const AHEAD = 24; // blocks. Those nearer are sent without asking, also with see-all
const REGION = 48; // how far ahead to ask for what is there. The rest comes on the way
const ASIDE = 10; // for ways around
const FAR_ASIDE = 24; // when there is none in that, as to a cave whose mouth is off to the side
const SEARCH_BY_TYPE = 60; // blocks walked on top of twice the way there, for a way that is known but goes far around
const MEMORY_MS = 3000; // seen longer ago than this it may well have moved

/** Task: go to something in sight, or seen before. Params: target, closeness, range. */
export async function goTo(ctx, { target, closeness = 3, range = 64 }) {
    const found = await find(ctx, target, range, true);
    if (!found) return;
    const before = await ctx.nextState();
    const reason = await travelTo(ctx, found, closeness, target.block_loc ? undefined : BY_TYPE);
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
async function learnAhead(ctx, goal, near, aside = ASIDE) {
    const state = await ctx.nextState();
    const away = distance(goal, state);
    if (away < near) return;
    const share = Math.min(1, REGION / away);
    const ends = ['x', 'y', 'z'].map(axis => [state[axis], state[axis] + (goal[axis] - state[axis]) * share].sort((a, b) => a - b));
    const sides = [aside, ASIDE, aside]; // far up and down is seldom of use, and would double what is asked for
    await ctx.body.learnRegion(ends.map(([low], i) => Math.floor(low) - sides[i]), ends.map(([, high], i) => Math.floor(high) + sides[i]), () => ctx.check());
    ctx.check();
}

/**
 * As search in travelTo, for the nearest of a type and not a place somebody named. See-all knows of many that are closed in,
 * and without this it ran about for 200 blocks before it gave one up. In sight it changes nothing.
 */
export const BY_TYPE = 'by type';

/**
 * Goes to a target by what was seen on the way.
 * @param {{name, point, block, entity}} target - as find in look.js gives it. An entity is followed when it moves.
 * @param {number} near - how close to get, in blocks. As close as one can stand when that is less.
 * @param {number | BY_TYPE} [search] - how many blocks to walk without getting nearer before it gives up. For what is not worth a long search.
 * @returns {Promise<string | null>} why it did not get there, in words, or null when it did.
 */
export async function travelTo(ctx, target, near, search) {
    if (search === BY_TYPE) {
        if (!ctx.body.sees_all) return travelTo(ctx, target, near);
        const limit = SEARCH_BY_TYPE + 2 * distance(groundOf(ctx, target), await ctx.nextState());
        const reason = await travelTo(ctx, target, near, limit);
        if (reason !== NO_WAY) return reason;
        await learnAhead(ctx, groundOf(ctx, target), 0, FAR_ASIDE);
        return travelTo(ctx, target, near, limit);
    }
    // far down is not sent without asking, and without a search all of the way has to be known
    if (ctx.body.sees_all) await learnAhead(ctx, groundOf(ctx, target), search === undefined ? AHEAD : 6);
    return travel(ctx, () => {
        const solid = target.block && ctx.body.memory.get(...target.block)?.top !== undefined;
        return { ...groundOf(ctx, target), radius: Math.max(near, solid ? REACH_BLOCK : 0.5) };
    }, search);
}
