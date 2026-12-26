import { aim, itemCounts, sameBlock, selectSlot } from './hands.js';

// Placing one block against a side that the caller names: a torch on a wall, a lid on a hole. placeOnGround (use.js) picks a
// place itself, and only on top of level ground, where a stair has none.

const WAIT = 12; // states for the block to show

/**
 * Places what is in a slot of the hotbar against a side of a block, from where the player stands. The crosshair has to get on
 * that side, so it must be in view and within reach, and nothing in the place itself.
 * @param {{slot, name}} item
 * @param {number[]} ground - the block to click on. Clicking on a chest and the like opens it: not for those.
 * @param {string} side - of it: up, down, north, south, east or west.
 * @param {number[]} spot - where the new block comes.
 * @returns {Promise<{placed} | {problem}>} placed is the name of the block that stands there now.
 */
export async function placeAgainst(ctx, item, ground, side, spot) {
    const { body } = ctx;
    let part = await body.partOf(ground, side);
    ctx.check();
    if (part.x === undefined) return { problem: part.behind ? `${part.name} is in the way` : 'that side is not in view and within reach' };
    await selectSlot(ctx, item.slot);
    let state = await aim(ctx, part);
    if (!sameBlock(state.target?.block, ground)) {
        part = await body.partOf(ground, side);
        ctx.check();
        if (part.x === undefined) return { problem: 'that side is not in view and within reach' };
        state = await aim(ctx, part);
        if (!sameBlock(state.target?.block, ground)) return { problem: 'something is in between' };
    }
    const count = async () => (await itemCounts(ctx))[item.name] ?? 0;
    const there = async () => {
        const [now] = await body.blocksAt([spot]);
        ctx.check();
        return now && now.name !== 'air' && now.name !== 'cave_air' && !now.liquid ? now.name : null;
    };
    const had = await count();
    const was = await there();
    let placed = null;
    try {
        await body.hold(['use'], ground);
        for (let i = 0; i < WAIT && !placed; i++) {
            await ctx.nextState();
            // short, so that it does not place a second one
            if (i === 1) await body.hold([]);
            const now = await there();
            if (now !== was) placed = now;
        }
    } finally {
        if (body.has_control) await body.hold([]);
    }
    // the server can take it back
    for (let i = 0; i < 4; i++) state = await ctx.nextState();
    if (placed && await there() === placed && (state.gamemode === 'creative' || await count() < had)) return { placed };
    return { problem: 'it did not get placed. The place may be protected' };
}
