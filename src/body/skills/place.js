import { aim, itemCounts, sameBlock, selectSlot } from './hands.js';
import { flatDistance, settle, yawTo } from './look.js';
import { REACTS } from './use.js';

// Placing one block. What to place where is for the skills that use it.

const WAIT = 12; // states for the block to show

/** The sides of a block, as partOf names them, and which way each looks. */
export const FACES = [
    { side: 'up', way: [0, 1, 0] }, { side: 'north', way: [0, 0, -1] }, { side: 'south', way: [0, 0, 1] },
    { side: 'west', way: [-1, 0, 0] }, { side: 'east', way: [1, 0, 0] }, { side: 'down', way: [0, -1, 0] },
];
/** Whether a click on a block does something else than to place against it, unless one sneaks. */
export const needsSneak = (name) => REACTS.test(name);

/**
 * Places what is in a slot of the hotbar against a side of a block, from where the player stands. The crosshair has to get on
 * that side, so it must be within reach, and nothing in the place itself. It turns there when the side is not in view.
 * @param {{slot, name}} item
 * @param {number[]} ground - the block to click on. It sneaks for a chest and the like, which would open.
 * @param {string} side - of it: up, down, north, south, east or west.
 * @param {number[]} spot - where the new block comes.
 * @param {{x, y, z}} [options.point] - where on that side to look, when no free part of it is in view yet.
 * @param {boolean} [options.quick] - does not wait to see whether the server takes it back. The caller looks at that later.
 * @returns {Promise<{placed} | {problem}>} placed is the name of the block that stands there now.
 */
export async function placeAgainst(ctx, item, ground, side, spot, { point = null, quick = false } = {}) {
    const { body } = ctx;
    let state;
    /** Turns to that side. @returns why it cannot, or null. */
    const turnThere = async () => {
        let part = await body.partOf(ground, side);
        ctx.check();
        if (part.x === undefined && point) { // it tells only of what is in view now
            state = await aim(ctx, point);
            // when it is on it now, there is no need to look for a better part
            part = sameBlock(state.target?.block, ground) ? point : await body.partOf(ground, side);
            ctx.check();
        }
        if (part.x === undefined) return part.behind ? `${part.name} is in the way` : 'that side is not in view and within reach';
        await selectSlot(ctx, item.slot);
        state = await aim(ctx, part);
        if (sameBlock(state.target?.block, ground)) return null;
        part = await body.partOf(ground, side);
        ctx.check();
        if (part.x === undefined) return 'that side is not in view and within reach';
        state = await aim(ctx, part);
        return sameBlock(state.target?.block, ground) ? null : 'something is in between';
    };
    let problem = await turnThere();
    if (problem) return { problem };
    const count = async () => (await itemCounts(ctx))[item.name] ?? 0;
    const there = async () => {
        const [now] = await body.blocksAt([spot]);
        ctx.check();
        return now && now.name !== 'air' && now.name !== 'cave_air' && !now.liquid ? now.name : null;
    };
    const sneak = needsSneak((await body.blocksAt([ground]))[0]?.name) ? ['sneak'] : [];
    ctx.check();
    const had = await count();
    const was = await there();
    let placed = null;
    try {
        if (sneak.length) {
            await body.hold(sneak);
            for (let i = 0; i < 5; i++) await ctx.nextState();
            // the eyes are lower now, and what was on the top of a chest is on its front, where the block would come before it
            problem = await turnThere();
            if (problem) return { problem };
        }
        await body.hold([...sneak, 'use'], ground);
        for (let i = 0; i < WAIT && !placed; i++) {
            await ctx.nextState();
            // short, so that it does not place a second one
            if (i === 1) await body.hold(sneak);
            const now = await there();
            if (now !== was) placed = now;
        }
    } finally {
        if (body.has_control) await body.hold([]);
    }
    if (placed && quick) return { placed };
    // the server can take it back
    for (let i = 0; i < 4; i++) state = await ctx.nextState();
    if (placed && await there() === placed && (state.gamemode === 'creative' || await count() < had)) return { placed };
    return { problem: 'it did not get placed. The place may be protected' };
}

const JUMPED = 0.95; // blocks over the ground where the eyes are over the top of the block, and the feet nearly over a new one
const CLEAR = 1.0; // where a block fits under the feet

/**
 * Jumps and places in the upper part of the jump: on top of a block that is higher than the eyes, or under one's own feet.
 * The head is still while it jumps.
 * @param {{ground, at, point, jump}} where - the block to click on the top of, where the new one comes, the point to click on,
 *   and 'over' or 'under'.
 * @returns {Promise<{placed} | {problem}>}
 */
export async function placeInJump(ctx, item, { ground, at, point, jump }) {
    const { body } = ctx;
    await selectSlot(ctx, item.slot);
    let state = await ctx.nextState();
    const from = state.y;
    const under = jump === 'under';
    // where it is seen from the upper part of the jump
    const flat = flatDistance(point, state);
    const pitch = under ? 90 : Math.atan2(state.eye + 1.1 - point.y, flat) * 180 / Math.PI;
    await body.aimAlong(under || flat < 0.1 ? state.yaw : yawTo(state, point), pitch);
    await settle(ctx);
    const there = async () => {
        const [now] = await body.blocksAt([at]);
        ctx.check();
        return now && now.name !== 'air' && now.name !== 'cave_air' && !now.liquid ? now.name : null;
    };
    const had = (await itemCounts(ctx))[item.name] ?? 0;
    let clicked = false;
    try {
        await body.hold(['jump']);
        for (let i = 0; i < 16; i++) {
            state = await ctx.nextState();
            const up = state.y - from;
            if (!clicked && up >= (under ? CLEAR : JUMPED) && sameBlock(state.target?.block, ground)) {
                clicked = true;
                await body.hold(['use'], ground);
            } else if (clicked || i > 2) {
                await body.hold([]);
            }
            if (i > 4 && state.on_ground) break;
        }
    } finally {
        if (body.has_control) await body.hold([]);
    }
    for (let i = 0; i < 4; i++) state = await ctx.nextState();
    const placed = await there();
    if (placed) return { placed };
    // from below its top does not show, but the item is gone
    if (state.gamemode !== 'creative' && ((await itemCounts(ctx))[item.name] ?? 0) < had) return { placed: item.name };
    return { problem: 'it did not get placed' };
}
