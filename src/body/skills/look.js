const LOOKS_AROUND = 5; // views that make a full circle at normal settings
const EYE = 1.62;

const round = (value) => Math.round(value);
const middle = ([x, y, z]) => ({ x: x + 0.5, y: y + 0.5, z: z + 0.5 });
const atBlock = ([x, y, z]) => `(${x}, ${y}, ${z})`;

export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const flatDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** The yaw to face a point, in degrees as the game counts them. */
export const yawTo = (from, to) => Math.atan2(-(to.x - from.x), to.z - from.z) * 180 / Math.PI;

/** Waits until the view has settled on what was aimed at. Moving things may never let it, so not for long. */
export async function settle(ctx, states = 60) {
    for (let i = 0; i < states; i++) {
        if ((await ctx.nextState()).aimed) return true;
    }
    return false;
}

function pick(view, target, state) {
    const near = (list, position) => list.toSorted((a, b) => distance(position(a), state) - distance(position(b), state))[0];
    if (target.block_type) {
        const found = view.blocks[target.block_type];
        if (!found) return null;
        const at = near(found.nearest, middle);
        return { name: target.block_type, block: at, point: middle(at) };
    }
    const entity = near(view.entities.filter(e => target.player ? e.player?.toLowerCase() === target.player.toLowerCase()
        : target.entity_id !== undefined ? e.id === target.entity_id : e.type === target.entity_type), e => e);
    if (!entity) return null;
    return { name: entity.player ?? `${entity.type} (entity ${entity.id})`, entity, point: { x: entity.x, y: entity.y + entity.height * 0.8, z: entity.z } };
}

const describe = (target) => target.player ? `player ${target.player}` : target.entity_id !== undefined ? `entity ${target.entity_id}` : target.entity_type ?? target.block_type;

/**
 * Turns to a target, looking around for it when it is not in view.
 * @param {Object} target - one of block_loc, block_type, entity_type, entity_id, player, as commands take them.
 * @returns {Promise<{name, point, block, entity, seen} | null>} null when it was not found. The task has then failed, with the reason logged.
 *   seen is false for a position that was looked at but is hidden.
 */
export async function find(ctx, target, range = 64) {
    const { body } = ctx;
    if (target.block_loc) {
        const point = middle(target.block_loc);
        await body.aimAt(point);
        await settle(ctx);
        const [x, y, z] = target.block_loc;
        // a spot to stand on is often given as the air above the ground
        const seen = await body.blocksAt([[x, y, z], [x, y - 1, z]]);
        ctx.check();
        const block = seen.find(b => b.y === y);
        return { name: block?.name ?? 'something you cannot see', point, block: target.block_loc, seen: seen.length > 0, known: !!block };
    }
    for (let i = 0; i < LOOKS_AROUND; i++) {
        const view = await body.view(range);
        ctx.check();
        const state = await ctx.nextState();
        const found = pick(view, target, state);
        if (found && distance(found.point, state) <= range) {
            await body.aimAt(found.point);
            await settle(ctx);
            return { ...found, seen: true, known: true };
        }
        if (i === LOOKS_AROUND - 1) break;
        await body.aimAlong(state.yaw + 360 / LOOKS_AROUND, 10);
        await settle(ctx);
    }
    ctx.fail(`You looked all around and do not see any ${describe(target)} within ${range} blocks. It may be hidden behind something.`);
    return null;
}

/** What is in view, in words. */
export function viewText(view, state) {
    const here = { x: state.x, y: state.y + EYE, z: state.z };
    const blocks = Object.entries(view.blocks)
        .map(([name, { count, nearest }]) => ({ name, count, at: nearest[0], away: distance(middle(nearest[0]), here) }))
        .sort((a, b) => a.away - b.away)
        .map(({ name, count, at, away }) => `\n- ${name}: ${count} seen, nearest at ${atBlock(at)}, ${round(away)} away`);
    return blocks.length ? blocks.join('') : ' nothing but sky';
}

export function entitiesText(view, state, range = Infinity) {
    const entities = view.entities.map(e => ({ ...e, away: distance(e, state) })).filter(e => e.away <= range);
    if (!entities.length) return ' none';
    return entities.slice(0, 20).map(e =>
        `\n- ${e.player ? `player ${e.player}` : e.item ? `item ${e.item}` : e.type}, id ${e.id}, at ${atBlock([e.x, e.y, e.z].map(Math.floor))}, ${round(e.away)} away`).join('');
}

/** What the player has, in words. */
export function inventoryText({ items, selected }) {
    const counts = {};
    for (const { name, count } of items) counts[name] = (counts[name] ?? 0) + count;
    const inSlots = (slots) => items.filter(item => slots.includes(item.slot)).map(item => item.name).join(', ') || 'Nothing';
    return 'INVENTORY' + (Object.entries(counts).map(([name, count]) => `\n- ${name}: ${count}`).join('') || ': Nothing') +
        `\nWEARING: ${inSlots([36, 37, 38, 39])}\nHOLDING: ${inSlots([selected])}\nOFF HAND: ${inSlots([40])}`;
}

/** Task: turn to a target and say what is there. Params: target. */
export async function lookAt(ctx, { target }) {
    const found = await find(ctx, target);
    if (!found) return;
    const view = await ctx.body.view();
    ctx.check();
    const state = await ctx.nextState();
    const away = round(distance(found.point, { ...state, y: state.eye }));
    if (!found.known) ctx.log(`You look towards ${atBlock(found.block)}, ${away} blocks away, but cannot see that block from here.`);
    else ctx.log(`You look at ${found.name} at ${atBlock(found.block ?? [found.entity.x, found.entity.y, found.entity.z].map(Math.floor))}, ${away} blocks away.`);
    ctx.log(`Blocks in view:${viewText(view, state)}`);
    ctx.log(`Entities in view:${entitiesText(view, state)}`);
}
