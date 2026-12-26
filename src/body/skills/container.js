import { isHidden } from './ground.js';
import { distance, settle } from './look.js';
import { BY_TYPE, travelTo } from './walk.js';
import { aim, middleOf, placeText, sameBlock } from './hands.js';
import { inScreen } from './screen.js';

// Getting to a chest, crafting table or furnace and opening it.

const LOOKS_AROUND = 5; // views that make a full circle
const CLICK = 3; // states in which the button goes down and is seen by the game, but fewer than the 4 ticks of a second click
const BESIDE = 1.5; // from the middle of a block to that of the one beside it, where no wall is in between
const FILL_STATES = 5; // what is in a chest comes from the server after its screen, mostly in the same tick
const NEAR = 4; // blocks from the eye, within reach of any part of it that is seen

/** Whether it knows of a block of some types within range, in view or seen before. The head stays as it is. */
export async function knowsOf(ctx, names, range = 32) {
    const { blocks } = ctx.body.sees_all ? await ctx.body.view(range, names, true) : await ctx.body.view(range);
    ctx.check();
    const state = await ctx.nextState();
    return names.some(name => blocks[name]?.nearest.some(at => distance(middleOf(at), { ...state, y: state.eye }) <= range) || ctx.body.memory.nearest(name, state, range));
}

/**
 * The blocks of some types that can be seen, the nearest first: [{name, block, point}]. When there
 * is none in view it goes by what was seen before, and only then looks around.
 * @param {Object[]} [known] - what an earlier search found, which was not enough: look all around for others.
 * @param {boolean} [around] - whether to look around at all.
 */
export async function search(ctx, names, range = 32, known = [], around = true) {
    if (ctx.body.sees_all) return searchAll(ctx, names, range, known);
    const { yaw, pitch } = await ctx.nextState();
    const height = Math.min(35, Math.max(-20, pitch)); // as it is, unless nothing could be seen that way
    const found = new Map();
    const old = new Set(known.map(({ block }) => block.join()));
    for (let i = known.length ? 1 : 0; i < (around ? LOOKS_AROUND : 1); i++) {
        if (i) {
            await ctx.body.aimAlong(yaw + i * 360 / LOOKS_AROUND, height);
            await settle(ctx);
        }
        const { blocks } = await ctx.body.view(range);
        ctx.check();
        for (const name of names) for (const at of blocks[name]?.nearest ?? []) if (!old.has(at.join())) found.set(at.join(), { name, block: at, point: middleOf(at) });
        if (found.size && !known.length) break;
        if (i === 0) {
            const place = await recall(ctx, names, range);
            if (place) return [place];
        }
    }
    const state = await ctx.nextState();
    const away = ({ point }) => distance(point, { ...state, y: state.eye });
    return [...found.values()].filter(place => away(place) <= range).sort((a, b) => away(a) - away(b));
}

/** The same with see-all, where one question has all there is and the head stays as it is. */
async function searchAll(ctx, names, range, known) {
    const { blocks } = await ctx.body.view(range, names, true);
    ctx.check();
    const state = await ctx.nextState();
    const away = ({ point }) => distance(point, { ...state, y: state.eye });
    const found = names.flatMap(name => (blocks[name]?.nearest ?? []).map(at => ({ name, block: at, point: middleOf(at) })))
        .filter(place => away(place) <= range && !known.some(({ block }) => sameBlock(block, place.block))).sort((a, b) => away(a) - away(b));
    const shut = names.filter(name => blocks[name]?.count > blocks[name]?.nearest.length);
    if (!found.length && !known.length && shut.length) ctx.log(`What there is of ${shut.join(' and ')} around you is closed in by other blocks on all sides.`);
    return found;
}

/** The nearest that was seen before, unless a look there shows that it is gone. */
async function recall(ctx, names, range) {
    const state = await ctx.nextState();
    const blocks = names.map(name => ctx.body.memory.nearest(name, state, range)).filter(block => block);
    const away = (block) => distance(middleOf([block.x, block.y, block.z]), { ...state, y: state.eye });
    const [block] = blocks.sort((a, b) => away(a) - away(b));
    if (!block) return null;
    const at = [block.x, block.y, block.z];
    const point = middleOf(at);
    await aim(ctx, point);
    const [now] = await ctx.body.blocksAt([at]);
    ctx.check();
    return now && now.name !== block.name ? null : { name: block.name, block: at, point };
}

/** The block a param points at, or the reason why not: {place} or {problem}. */
export async function given(ctx, target, names, what) {
    if (target.block_type) {
        if (!names.includes(target.block_type)) return { problem: `${target.block_type} is not ${what}.` };
        const [place] = await search(ctx, [target.block_type]);
        return place ? { place } : { problem: `You looked around and see no ${target.block_type}.` };
    }
    const at = target.block_loc;
    if (!at) return { problem: `That is not ${what}. Give block_loc, as [x, y, z].` };
    let [block] = await ctx.body.blocksAt([at]);
    ctx.check();
    if (!block) { // not in view
        await aim(ctx, middleOf(at));
        [block] = await ctx.body.blocksAt([at]);
        ctx.check();
    }
    if (block && !names.includes(block.name)) return { problem: `The block at ${placeText(at)} is ${block.name}, not ${what}.` };
    return { place: { name: block?.name ?? what, block: at, point: middleOf(at), named: true } };
}

/** Goes to a block and gets the crosshair on it. @returns {Promise<string | null>} why that did not work. */
async function reach(ctx, place) {
    const { body } = ctx;
    const where = `the ${place.name} at ${placeText(place.block)}`;
    let state = await ctx.nextState();
    const away = () => distance(place.point, { ...state, y: state.eye });
    const limit = place.named ? undefined : BY_TYPE; // a place that was named is worth a long search
    let problem = null;
    if (away() > NEAR) {
        problem = await travelTo(ctx, place, 2.5, limit);
        await body.hold([]);
        state = await ctx.nextState();
    }
    const isBehind = () => body.sees_all && isHidden(body.memory, state, place.block);
    if (isBehind() && !problem) {
        problem = await travelTo(ctx, place, BESIDE, limit);
        await body.hold([]);
        state = await ctx.nextState();
    }
    if (isBehind()) return problem ? `You could not get to ${where}: ${problem}.` : `You cannot click on ${where}: other blocks are in front of it.`;
    // one move of the head, straight to the part that is clicked, when that can be seen from here
    let part = await body.partOf(place.block);
    ctx.check();
    if (part.x === undefined) {
        await aim(ctx, place.point);
        part = await body.partOf(place.block);
        ctx.check();
    }
    if (part.x === undefined) {
        if (problem) return `You could not get to ${where}: ${problem}.`;
        return `You cannot click on ${where}: ${part.behind ? `${part.name} is in the way` : 'no side of it is in view and within reach'}.`;
    }
    const { target } = await aim(ctx, part);
    return sameBlock(target?.block, place.block) ? null : `You cannot click on ${where}: something is in the way.`;
}

/**
 * Clicks the block under the crosshair once and gives the screen that opens, or null. While the button is down the game
 * clicks again every 4 ticks, and a second screen would take the place of the first on a server that is slower than that.
 * So the mod lets go of it after the first click, and this does too, in case the click never came.
 *
 * It does not look whether the task was interrupted: the screen may open all the same, and someone has to close it. Throws
 * when the mod says at once that it cannot use screens now, and then does not click.
 */
async function clickOpen(ctx, block) {
    const { body } = ctx;
    let refusal = null;
    const opened = body.containerOpens().catch(error => {
        refusal = error;
        return null;
    });
    await body.screen(); // the mod answers in turn, so if it refused that is known now
    if (refusal) throw refusal;
    await body.hold(['use'], block);
    for (let i = 0; i < CLICK; i++) await body.nextState();
    await body.hold([]);
    return opened;
}

/**
 * Goes to a block that has a screen, opens it, works in it and closes it.
 * @param {string[]} types - the screens it may have. Any other is closed again.
 * @returns {Promise<{problem: string} | {result}>}
 */
export async function atBlock(ctx, place, types, fn) {
    const problem = await reach(ctx, place);
    if (problem) return { problem };
    // the second click comes when the mod has waited 3 seconds, longer than any server one can play on takes
    await ctx.nextState(); // waits while the owner has chat open
    let screen = await clickOpen(ctx, place.block);
    if (!screen) {
        await ctx.nextState();
        screen = await clickOpen(ctx, place.block);
    }
    if (!screen) return { problem: `The ${place.name} at ${placeText(place.block)} did not open, though you clicked it twice and waited. A block on top of a chest keeps it shut, and some places are protected.` };
    return inScreen(ctx, () => Promise.resolve(screen), async work => {
        if (!types.some(type => screen.type === type || type.test?.(screen.type))) return { problem: `Clicking the ${place.name} opened something else, which you closed again.` };
        if (screen.type !== 'crafting') await work.until(() => work.stacks(work.beyond).length, FILL_STATES);
        return { result: await fn(work) };
    });
}
