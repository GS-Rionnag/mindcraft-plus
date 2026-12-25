import { distance, find, seenAgo, tagText } from './look.js';
import { travel } from './travel.js';

const REACH_BLOCK = 1.5; // from the middle of a solid block to that of any beside it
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
    const before = await ctx.nextState();
    const { reason, water } = await travel(ctx, goalAt(ctx, found, closeness));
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

/**
 * Goes to a target by what was seen on the way, for a skill that goes on there. It may end in water then.
 * @param {{name, point, block, entity}} target - as find in look.js gives it. An entity is followed when it moves.
 * @param {number} near - how close to get, in blocks. As close as one can stand when that is less.
 * @param {number} [search] - how many blocks to walk without getting nearer before it gives up. For what is not worth a long search.
 * @returns {Promise<string | null>} why it did not get there, in words, or null when it did.
 */
export async function travelTo(ctx, target, near, search) {
    return (await travel(ctx, goalAt(ctx, target, near), { stay: true, search })).reason;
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
