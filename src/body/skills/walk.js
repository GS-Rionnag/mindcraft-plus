import { distance, find, seenAgo, tagText } from './look.js';
import { MAX_SEARCH, NO_WAY, travel } from './travel.js';

const REACH_BLOCK = 1.5; // from the middle of a solid block to that of any beside it
const AHEAD = 24; // blocks. Those nearer are sent without asking, also with see-all
const REGION = 48; // how far ahead to ask for what is there. The rest comes on the way
const ASIDE = 10; // for ways around
const FAR_ASIDE = 24; // when there is none in that, as to a cave whose mouth is off to the side
const SEARCH_BY_TYPE = 60; // blocks walked on top of twice the way there, for a way that is known but goes far around
const FULL_AIR = 300; // states, less with the head under water
const NEAR_TAG = 1; // to somebody of whom only the name tag is seen
const MEMORY_MS = 3000; // seen longer ago than this it may well have moved
const IN_WATER = {
    land: ' You were in deep water and swam to land.',
    afloat: ' You are afloat in deep water and see no land near. You are kept afloat until you go on, or the owner takes the controls.',
    'no air': ' You are UNDER WATER WITHOUT AIR and will drown: dig a way up, or ask for help at once.',
};

/** Task: go to something in sight, or seen before. Params: target, closeness, range. */
export async function goTo(ctx, { target, closeness = 3, range = 64 }) {
    const found = await find(ctx, target, range, true);
    if (!found) return;
    const before = ctx.body.state ?? await ctx.nextState(); // no waiting for the next: each wait before the first step is one
    const { reason, water } = await journey(ctx, found, closeness, { search: target.block_loc ? undefined : BY_TYPE });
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
        ctx.fail(`You could not get to ${name}: ${reason}. You are ${stayed ? 'still' : 'now'} at ${here}, ${left} blocks from it.${IN_WATER[water] ?? ''}`);
        return;
    }
    if (water === 'land') ctx.log(`You got to ${name}, and since you cannot stay in deep water you swam on to land. You are at ${here}, ${left} blocks from it.`);
    else ctx.log(`You walked to ${name} and are at ${here}, ${left} blocks from it.${IN_WATER[water] ?? ''}`);
    // what one remembers can be gone
    const { memory } = ctx.body;
    if (found.entity && Date.now() - (memory.entity(found.entity.id)?.seen_at ?? 0) > MEMORY_MS)
        ctx.log(notInView(ctx, found, state));
    if (found.remembered && found.block) {
        const now = memory.get(...found.block);
        if (now && now.name !== found.name) ctx.log(`It is no longer there: at (${found.block.join(', ')}) is ${now.name} now.`);
    }
}

function notInView({ body }, { entity }, state) {
    const last = body.memory.whereabouts(entity.id) ?? entity;
    if (last.room !== undefined && Date.now() - last.seen_at < MEMORY_MS) return `You do not see them, only their name tag: ${tagText(last, state)}.`;
    return `That is where you last saw it, ${seenAgo(last.seen_at ?? 0)}. It is not in view now.`;
}

/** Where a target is, for the feet: an entity where it was last seen, a block by the middle of its lower side. */
function groundOf({ body }, { block, entity, point }) {
    if (entity) {
        const { x, y, z, room } = body.memory.whereabouts(entity.id) ?? entity;
        return { x, y, z, room };
    }
    return block ? { x: block[0] + 0.5, y: block[1], z: block[2] + 0.5 } : point;
}

/** With see-all: has the blocks between here and a goal in the memory before a way is planned through them. */
async function learnAhead(ctx, goal, near, aside = ASIDE) {
    const state = await ctx.nextState();
    const away = distance(goal, state);
    // under water every second counts, and what is near is known
    if (away < near || state.in_water && state.air < FULL_AIR) return;
    if (state.in_water) await ctx.body.hold(['jump']); // the head stays out meanwhile
    const share = Math.min(1, REGION / away);
    const ends = ['x', 'y', 'z'].map(axis => [state[axis], state[axis] + (goal[axis] - state[axis]) * share].sort((a, b) => a - b));
    const sides = [aside, ASIDE, aside]; // far up and down is seldom of use, and would double what is asked for
    await ctx.body.learnRegion(ends.map(([low], i) => Math.floor(low) - sides[i]), ends.map(([, high], i) => Math.floor(high) + sides[i]), () => ctx.check());
    ctx.check();
    if (state.in_water) await ctx.body.hold([]);
}

/**
 * As search in travelTo, for the nearest of a type and not a place somebody named. See-all knows of many that are closed in,
 * and without this it ran about for 200 blocks before it gave one up. In sight it changes nothing.
 */
export const BY_TYPE = 'by type';

/**
 * Goes to a target by what was seen on the way, for a skill that goes on there. It may end in water then.
 * @param {{name, point, block, entity}} target - as find in look.js gives it. An entity is followed when it moves.
 * @param {number} near - how close to get, in blocks. As close as one can stand when that is less.
 * @param {number | BY_TYPE} [search] - how many blocks to walk without getting nearer before it gives up. For what is not worth a long search.
 * @param {Object} [more]
 * @param {number} [more.stray] - how many blocks further from it than now a way of which not all is known may lead.
 * @param {function(): boolean} [more.no_use] - says on the way that there is nothing to go to any more, and it stops where it is.
 * @returns {Promise<string | null>} why it did not get there, in words, or null when it did or there was no use.
 */
export async function travelTo(ctx, target, near, search, { no_use, stray } = {}) {
    return (await journey(ctx, target, near, { stay: true, search, no_use, stray })).reason;
}

/** The same, with more of what came of it: {reason, water}, as travel has it. stay: it may end in deep water. */
async function journey(ctx, target, near, { stay = false, search, no_use, stray }) {
    const { sees_all } = ctx.body;
    if (search === BY_TYPE && sees_all) {
        // following a player who walks on takes longer than getting to what stays where it is
        search = (target.entity?.player ? MAX_SEARCH : SEARCH_BY_TYPE) + 2 * distance(groundOf(ctx, target), await ctx.nextState());
        const first = await journey(ctx, target, near, { stay, search, no_use, stray });
        if (first.reason !== NO_WAY || first.water === 'no air') return first;
        await learnAhead(ctx, groundOf(ctx, target), 0, FAR_ASIDE);
        const second = await journey(ctx, target, near, { stay, search, no_use, stray });
        return { ...second, water: second.water ?? (second.reason ? first.water : undefined) };
    }
    if (search === BY_TYPE) search = undefined;
    // far down is not sent without asking, and without a search all of the way has to be known
    if (sees_all) await learnAhead(ctx, groundOf(ctx, target), search === undefined ? AHEAD : 6);
    const there = goalAt(ctx, target, near);
    const goal = () => {
        if (!no_use?.()) return there();
        const { x, y, z } = ctx.body.state;
        return { x, y, z, radius: 1 };
    };
    return travel(ctx, goal, { stay, search, stray });
}

function goalAt(ctx, target, near) {
    return () => {
        const solid = target.block && ctx.body.memory.get(...target.block)?.top !== undefined;
        const { room, ...at } = groundOf(ctx, target);
        // with only the name tag in view a wall is in between, so near is not there yet
        const least = Math.min(near, NEAR_TAG);
        return { ...at, radius: room === undefined ? Math.max(near, solid ? REACH_BLOCK : 0.5) : Math.max(least, room) };
    };
}
