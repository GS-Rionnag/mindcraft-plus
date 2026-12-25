// What the skills that use the mouse buttons share.

import { settle } from './look.js';

export const HOTBAR = 9; // slots 0 to 8

export const plain = (name) => String(name).trim().toLowerCase().replace(/^minecraft:/, '').replace(/[\s-]+/g, '_');
export const sameBlock = (a, b) => !!a && !!b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
export const middleOf = ([x, y, z]) => ({ x: x + 0.5, y: y + 0.5, z: z + 0.5 });
/** The same to aim at, when any part of the block will do. Straight overhead that saves turning round. */
export const wholeOf = (at) => ({ ...middleOf(at), room: 0.5 });
export const placeText = ([x, y, z]) => `(${x}, ${y}, ${z})`;

/** How many of each item the player has, by name. */
export async function itemCounts(ctx) {
    const { items } = await ctx.body.inventory();
    ctx.check();
    const counts = {};
    for (const { name, count } of items) counts[name] = (counts[name] ?? 0) + count;
    return counts;
}

/** Takes a slot of the hotbar in hand. */
export async function selectSlot(ctx, slot) {
    if ((await ctx.body.inventory()).selected === slot) return;
    ctx.check();
    await ctx.body.select(slot);
    for (let i = 0; i < 20; i++) {
        await ctx.nextState();
        if ((await ctx.body.inventory()).selected === slot) return;
    }
    throw new Error(`Hotbar slot ${slot + 1} did not get selected.`);
}

/** Puts the crosshair on a point and gives the state once it is there. */
export async function aim(ctx, point) {
    await ctx.body.aimAt(point);
    await settle(ctx);
    // the crosshair is worked out after the view has moved
    return ctx.nextState();
}
