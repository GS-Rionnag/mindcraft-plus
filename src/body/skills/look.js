import { placesOf, surelyNearer } from '../ears.js';
import { Lookout, limits, maySee, restingPlace } from './look_around.js';

const HEIGHT = [-10, 25]; // the head stays as high as it is when it looks around, unless that is at the sky or its feet
const STARE_HEIGHT = [10, 25]; // the same for an enderman: it gets angry when the crosshair stays near its eyes for a moment
const EYE = 1.62;
const LONG_AGO = 60 * 1000; // ms. A creature seen longer ago than this may be anywhere, so one that is heard nearer goes first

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

/**
 * Looks to a point to see what is there, and gives the state then. The head turns until the point is well on the screen, and
 * not at all when it is already.
 */
export async function glanceAt(ctx, point) {
    const state = await ctx.nextState();
    const rest = restingPlace(state, point);
    if (rest === state) return state;
    await ctx.body.aimAlong(rest.yaw, rest.pitch);
    await settle(ctx);
    return ctx.nextState();
}

/** How long ago, in words. */
export function seenAgo(seen_at) {
    const seconds = Math.round((Date.now() - seen_at) / 1000);
    return seconds < 90 ? `${Math.max(seconds, 1)} seconds ago` : `${Math.round(seconds / 60)} minutes ago`;
}

const nearestOf = (list, position, state) => list.toSorted((a, b) => distance(position(a), state) - distance(position(b), state))[0];

function matches(entity, target) {
    if (entity.dying) return false; // it lies there for a second yet
    if (target.player) return entity.player?.toLowerCase() === target.player.toLowerCase();
    return target.entity_id !== undefined ? entity.id === target.entity_id : entity.type === target.entity_type;
}

const foundBlock = (name, at) => ({ name, block: at, point: middle(at) });
// one looks a creature in the face, but an enderman at the legs
const partOf = ({ type }) => type === 'enderman' ? 0.3 : 0.8;
const foundEntity = (entity) => ({ name: entity.player ?? `${entity.type} (entity ${entity.id})`, entity, point: { x: entity.x, y: entity.y + entity.height * partOf(entity), z: entity.z } });

function pick(view, target, state) {
    if (target.block_type) {
        const found = view.blocks[target.block_type];
        return found?.nearest.length ? foundBlock(target.block_type, nearestOf(found.nearest, middle, state)) : null;
    }
    const entity = nearestOf(view.entities.filter(e => matches(e, target)), e => e, state);
    return entity ? foundEntity(entity) : null;
}

/** The same, out of what was seen before. */
function recall(memory, target, state, range) {
    if (target.block_type) {
        const block = memory.nearest(target.block_type, state, range);
        return block ? foundBlock(block.name, [block.x, block.y, block.z]) : null;
    }
    const entity = nearestOf(memory.entities.filter(e => matches(e, target) && distance(e, state) <= range), e => e, state);
    return entity ? foundEntity(entity) : null;
}

/**
 * What was heard of a creature that was not found, in words: where it would be by ear. That is worked out here from the
 * rough side and distance alone. A place in the open is left out, as long as there is another: it would have been seen.
 */
function heardText({ memory, ears }, heard, state) {
    const { blocks, places } = placesOf(heard);
    const hidden = places.filter(({ x, z }) => !(memory.get(Math.floor(x), Math.floor(state.eye), Math.floor(z)) && maySee(memory, state, { x, y: state.eye, z })));
    const ago = Math.max(1, ears.secondsSince(heard.at));
    const text = ` You heard one ${ago} second${ago === 1 ? '' : 's'} ago${blocks ? `, by ear about ${blocks} blocks away` : ''}, and do not see it.`;
    if (!places.length) return text;
    return `${text} That would be about ${(hidden.length ? hidden : places).map(({ x, z }) => atBlock([x, state.y, z].map(Math.floor))).join(' or ')}. Ears do not tell how high.`;
}

const describe = (target) => target.player ? `player ${target.player}` : target.entity_id !== undefined ? `entity ${target.entity_id}` : target.entity_type ?? target.block_type;

/**
 * Finds a target and puts the crosshair on it. When it is not in view it goes by where it was seen before, and only then looks
 * around, first to the side where a creature of that type was heard.
 * @param {Object} target - one of block_loc, block_type, entity_type, entity_id, player, as commands take them.
 * @param {number} [range]
 * @param {boolean} [to_go] - it is only to go there, so it is enough to have seen it. The head turns only as far as it takes to see it.
 * @returns {Promise<{name, point, block, entity, seen, known, remembered} | null>} null when it was not found. The task has
 *   then failed, with the reason logged. seen is false for a position that is hidden, and known when it was never seen
 *   either. remembered is true when it is out of view and was seen before.
 */
export async function find(ctx, target, range = 64, to_go = false) {
    const { body } = ctx;
    const { memory } = body;
    if (target.block_loc) {
        const [x, y, z] = target.block_loc;
        const point = middle(target.block_loc);
        if (!to_go) {
            await body.aimAt(point);
            await settle(ctx);
        }
        // a spot to stand on is often given as the air above the ground
        const seen = await body.blocksAt([[x, y, z], [x, y - 1, z]]);
        ctx.check();
        const block = seen.find(b => b.y === y) ?? memory.get(x, y, z);
        return { name: block?.name ?? 'something you cannot see', point, block: target.block_loc, seen: seen.length > 0, known: !!block, remembered: !seen.length && !!block };
    }
    if (body.sees_all) return findAnywhere(ctx, target, range, to_go);
    const kind = target.entity_type ?? memory.entity(target.entity_id)?.type;
    const height = kind === 'enderman' ? STARE_HEIGHT : HEIGHT;
    const missed = new Set(); // what was not where it was remembered
    // the ear knows a kind of creature, and never which one it was
    const listen = (state) => target.entity_type ? body.ears?.last(target.entity_type, state, limits()) ?? null : null;
    let heard = null, turned = false;
    const eyes = new Lookout(ctx, target.block_type
        ? { block: (name, at) => name === target.block_type ? foundBlock(name, at) : null }
        : { entity: entity => matches(entity, target) ? foundEntity(entity) : null }, range);
    try {
        for (;;) {
            let [found] = await eyes.glance();
            if (found && !to_go) await body.aimAt(found.point);
            if (!found) {
                const state = await ctx.nextState();
                const known = recall(memory, target, state, range);
                const key = known && String(known.block ?? known.entity.id);
                heard = listen(state) ?? heard;
                const nearer = !turned && heard && known?.entity && Date.now() - known.entity.seen_at > LONG_AGO && surelyNearer(heard, distance(known.entity, state));
                if (known && !missed.has(key) && !nearer) {
                    if (to_go) return { ...known, seen: false, known: true, remembered: true };
                    missed.add(key);
                    await body.aimAt(known.point);
                    await settle(ctx);
                    // it can still be there behind something else
                    const [hidden] = known.block ? await body.blocksAt([known.block]) : [];
                    if (known.block ? hidden?.name === known.name : false) return { ...known, seen: true, known: true };
                    continue;
                }
                if (turned) break;
                turned = true;
                [found] = await eyes.around({ height, exact: !to_go, heard, last: known ? undefined : recall(memory, target, state, Infinity)?.point });
                if (!found && known && !missed.has(key)) continue; // what was passed over for the sound may be there still
            }
            if (!found) break;
            if (!to_go) await settle(ctx);
            return { ...found, seen: true, known: true };
        }
    } finally {
        eyes.close();
    }
    const state = await ctx.nextState();
    heard = listen(state) ?? heard;
    const by_ear = heard ? heardText(body, heard, state) : '';
    const before = recall(memory, target, state, range);
    if (before) {
        const at = before.block ?? [before.entity.x, before.entity.y, before.entity.z].map(Math.floor);
        const { seen_at } = before.block ? memory.get(...before.block) : before.entity;
        ctx.fail(`You do not see any ${describe(target)} from here. You last saw one at ${atBlock(at)}, ${seenAgo(seen_at)}, and it is hidden or gone now.${by_ear}`);
    } else {
        ctx.fail(`You looked all around and do not see any ${describe(target)} within ${range} blocks, and have not seen one before. It may be hidden behind something.${by_ear}`);
    }
    return null;
}

const JUST_NOW = 400; // ms. The mod tells who is in view every 4 states
const HEARS = 6; // states

/**
 * Finds a player or creature as find() does, to go there, but at once when they are in view: a look over the whole view takes about a
 * second, in which they may walk away, or into it.
 */
export async function findSomebody(ctx, target, range = 64) {
    for (let i = 0; i < HEARS; i++) {
        const state = await ctx.nextState();
        const there = ctx.body.memory.entities.filter(e => matches(e, target) && Date.now() - e.seen_at < JUST_NOW && distance(e, state) <= range);
        if (there.length) return { ...foundEntity(nearestOf(there, e => e, state)), seen: true, known: true };
    }
    return find(ctx, target, range, true);
}

/** The same with see-all, where turning around would show nothing new. */
async function findAnywhere(ctx, target, range, to_go) {
    const { body } = ctx;
    const view = await body.view(range, target.block_type ? [target.block_type] : [], to_go);
    ctx.check();
    const state = await ctx.nextState();
    const found = pick(view, target, state);
    if (!found || distance(found.point, state) > range) {
        const { count = 0, nearest = [] } = view.blocks[target.block_type] ?? {};
        ctx.fail(count > nearest.length
            ? `There is no ${describe(target)} within ${range} blocks that you can walk to: what there is of it is closed in by other blocks on all sides.`
            : `There is no ${describe(target)} within ${range} blocks in what is loaded around you.`);
        return null;
    }
    if (!to_go) {
        await body.aimAt(found.point);
        await settle(ctx);
    }
    return { ...found, seen: true, known: true };
}

/** Where the things in a view are, which depends on the vision mode. */
export const whereSeen = (body) => body.sees_all ? 'around you' : 'in view';

/** What is in view, in words. */
export function viewText(view, state) {
    const here = { x: state.x, y: state.y + EYE, z: state.z };
    const blocks = Object.entries(view.blocks)
        .map(([name, { count, nearest }]) => ({ name, count, at: nearest[0], away: distance(middle(nearest[0]), here) }))
        .sort((a, b) => a.away - b.away)
        .map(({ name, count, at, away }) => `\n- ${name}: ${count} seen, nearest at ${atBlock(at)}, ${round(away)} away`);
    return blocks.length ? blocks.join('') : ' nothing but sky';
}

const STATE = ['tame', 'leashed', 'baby', 'angry', 'dying', 'burning'];
/** What else shows of a creature, for a model that picks one: " (tame, named Rex)". */
function marks(entity) {
    const list = STATE.filter(name => entity[name]);
    if (entity.name_tag !== undefined) list.push(`named ${entity.name_tag}`);
    if (entity.holds) list.push(`holds ${entity.holds}`);
    if (entity.wears) list.push(`wears ${entity.wears.join(' and ')}`);
    return list.length ? ` (${list.join(', ')})` : '';
}

export function entitiesText(view, state, range = Infinity) {
    const entities = view.entities.map(e => ({ ...e, away: distance(e, state) })).filter(e => e.away <= range);
    if (!entities.length) return ' none';
    return entities.slice(0, 20).map(e =>
        `\n- ${e.player ? `player ${e.player}` : e.item ? `item ${e.item}` : e.type}${marks(e)}, id ${e.id}, at ${atBlock([e.x, e.y, e.z].map(Math.floor))}, ${round(e.away)} away`).join('');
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
    ctx.log(`Blocks ${whereSeen(ctx.body)}:${viewText(view, state)}`);
    ctx.log(`Entities ${whereSeen(ctx.body)}:${entitiesText(view, state)}`);
}
