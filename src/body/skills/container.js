import { isHidden } from './ground.js';
import { distance, glanceAt } from './look.js';
import { Lookout, maySee } from './look_around.js';
import { BY_TYPE, travelTo } from './walk.js';
import { aim, middleOf, placeText, sameBlock } from './hands.js';
import { inScreen } from './screen.js';

// Getting to a chest, crafting table or furnace and opening it.

const HEIGHT = [0, 30]; // of the view when it looks around. What one opens stands on the ground, mostly
const CLICK = 3; // states in which the button goes down and is seen by the game, but fewer than the 4 ticks of a second click
const CLOSE = 2.5; // how near it goes to a block that it wants to open
const FILL_STATES = 5; // what is in a chest comes from the server after its screen, mostly in the same tick
const BESIDE = 1.5; // so near a wall between it and the block has no room
const TRIPS = 3; // times it goes by what it remembers, and finds it gone, before it looks around
const NEAR = 4; // blocks from the eye, within reach of any part of it that is seen

/** Whether it knows of a block of some types within range, in view or seen before, and may open it. The head stays as it is. */
export async function knowsOf(ctx, names, range = 32) {
    const skip = (name, at) => ctx.body.notes.banOn(at, name) !== null;
    if (ctx.body.sees_all) return (await searchAll(ctx, names, range, [], skip, false)).length > 0;
    const { blocks } = await ctx.body.view(range);
    ctx.check();
    const state = await ctx.nextState();
    const inView = (name) => blocks[name]?.nearest.some(at => distance(middleOf(at), { ...state, y: state.eye }) <= range && !skip(name, at));
    return names.some(inView) || remembered(ctx, state, names, range, skip) !== null;
}

/**
 * The blocks of some types that can be seen, the nearest first: [{name, block, point}]. When there
 * is none in view it goes by what was seen before, and only then looks around. One that is to be left shut is not given.
 * @param {Object[]} [known] - what earlier searches found, which was not enough. Others are wanted.
 * @param {function(string, number[]): boolean} [leave] - says which of them not to give.
 * @param {boolean} [around] - whether to look around at all.
 */
export async function search(ctx, names, range = 32, known = [], leave = () => false, around = true) {
    const old = new Set(known.map(({ block }) => block.join()));
    const skip = (name, at) => old.has(at.join()) || leave(name, at) || ctx.body.notes.banOn(at, name) !== null;
    if (ctx.body.sees_all) return searchAll(ctx, names, range, known, skip);
    const placeOf = (name, at) => names.includes(name) && !skip(name, at) ? { name, block: at, point: middleOf(at) } : null;
    const eyes = new Lookout(ctx, { names, block: placeOf }, range);
    try {
        const found = await eyes.glance();
        if (found.length) return found;
        for (let i = 0; i < TRIPS; i++) {
            const place = await recall(ctx, names, range, skip);
            if (place) return [place];
            const others = eyes.nearest(await ctx.nextState()); // it may have come by one
            if (others.length) return others;
        }
        if (!around) return [];
        const state = await ctx.nextState();
        const [last] = names.map(name => ctx.body.memory.nearest(name, state, Infinity, at => !skip(name, at))).filter(block => block);
        return await eyes.around({ height: HEIGHT, last });
    } finally {
        eyes.close();
    }
}

/** The same with see-all, where one question has all there is and the head stays as it is. */
async function searchAll(ctx, names, range, known, skip, tell = true) {
    const { blocks } = await ctx.body.view(range, names, true);
    ctx.check();
    const state = await ctx.nextState();
    const away = ({ point }) => distance(point, { ...state, y: state.eye });
    const found = names.flatMap(name => (blocks[name]?.nearest ?? []).map(at => ({ name, block: at, point: middleOf(at) })))
        .filter(place => away(place) <= range && !skip(place.name, place.block)).sort((a, b) => away(a) - away(b));
    const shut = names.filter(name => blocks[name]?.count > blocks[name]?.nearest.length);
    if (tell && !found.length && !known.length && shut.length) ctx.log(`What there is of ${shut.join(' and ')} around you is closed in by other blocks on all sides.`);
    return found;
}

/**
 * Where to go for a block that is to come within reach. One lower than its bottom, so that CLOSE to it are the places to stand from
 * one below the feet, as a chest let into the floor, to three above them, as the fourth row of a wall of chests.
 */
const within = ({ point, block }) => ({ point: { ...point, y: block[1] - 1 } });

/** The nearest that was seen before, on this day or another: {name, at}, or null. */
function remembered(ctx, state, names, range, skip) {
    const { memory, notes } = ctx.body;
    const blocks = names.map(name => memory.nearest(name, state, range, at => !skip(name, at))).filter(block => block);
    // one it opened on another day
    const note = notes.near(state, range).find(({ name, at }) => names.includes(name) && !skip(name, at));
    if (note) blocks.push({ name: note.name, x: note.at[0], y: note.at[1], z: note.at[2] });
    const away = (block) => distance(middleOf([block.x, block.y, block.z]), { ...state, y: state.eye });
    const [block] = blocks.sort((a, b) => away(a) - away(b));
    return block ? { name: block.name, at: [block.x, block.y, block.z] } : null;
}

/** The nearest that was seen before, unless it is seen to be gone, by a look or on the way there. */
async function recall(ctx, names, range, skip) {
    const place = remembered(ctx, await ctx.nextState(), names, range, skip);
    return place && goBack(ctx, place.name, place.at);
}

/** A block that is remembered, as search gives it, or null when it is seen to be gone. That is said, and corrects the notes. */
export async function goBack(ctx, name, at) {
    let [now] = await ctx.body.blocksAt([at]);
    ctx.check();
    let problem;
    if (!now) ({ now, problem } = await see(ctx, at, seen => seen === name));
    if (!now || now.name === name) return { name, block: at, point: middleOf(at), problem };
    ctx.log(`The ${name} at ${placeText(at)} is gone.`);
    if (!ctx.body.sees_all) ctx.body.notes.forget(at); // what see-all shows corrects no note
    return null;
}

/** Why a block is not to be opened, or null when it may be. */
function forbidden(ctx, at, name) {
    const ban = ctx.body.notes.banOn(at, name);
    return ban && `The ${ban.name} at ${placeText(ban.at)} is to be left shut: ${ban.by ? `${ban.by} said` : 'the owner said'} "${ban.words}". It stays so until the owner says that it may be opened.`;
}

/**
 * Sees what is at a place out of view: by a turn of the head if that can be enough, and else by going there, with the eyes on
 * the way. It stops when it sees that there is something else than wanted.
 * @param {function(string): boolean} wanted - gets the name of a block.
 * @returns {Promise<{now, problem}>} the block, or undefined when it is out of view still, and why it did not get there.
 */
async function see(ctx, at, wanted) {
    const { body } = ctx;
    const point = middleOf(at);
    let problem = null;
    if (maySee(body.memory, await ctx.nextState(), point)) await glanceAt(ctx, point);
    else {
        const since = body.memory.get(...at)?.seen_at ?? -Infinity;
        const other = () => {
            const block = body.memory.get(...at);
            return !!block && block.seen_at > since && !wanted(block.name);
        };
        problem = await travelTo(ctx, within({ point, block: at }), CLOSE, undefined, { no_use: other });
        await body.hold([]);
    }
    const [now] = await body.blocksAt([at]);
    ctx.check();
    return { now: now ?? undefined, problem };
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
    const ban = forbidden(ctx, at, ctx.body.memory.get(...at)?.name); // before it goes there
    if (ban) return { problem: ban };
    let [block] = await ctx.body.blocksAt([at]);
    ctx.check();
    let problem;
    if (!block) ({ now: block, problem } = await see(ctx, at, name => names.includes(name)));
    if (block && !names.includes(block.name)) return { problem: `The block at ${placeText(at)} is ${block.name}, not ${what}.` };
    return { place: { name: block?.name ?? what, block: at, point: middleOf(at), problem, named: true } };
}

/**
 * Goes to a block and gets the crosshair on it.
 * @returns {Promise<{problem, no_way, in_the_way, gone} | null>} why that did not work. gone: something else is there by now. no_way: it looked for a way there. in_the_way: it was
 *   there and could not click on it, which says nothing of the other half of a double chest.
 */
async function reach(ctx, place) {
    const { body } = ctx;
    const where = `the ${place.name} at ${placeText(place.block)}`;
    let state = await ctx.nextState();
    const away = () => distance(place.point, { ...state, y: state.eye });
    const limit = place.named ? undefined : BY_TYPE; // a place that was named is worth a long search
    let { problem = null } = place; // it was on the way there before, and could not get nearer
    if (away() > NEAR && !problem) {
        problem = await travelTo(ctx, within(place), CLOSE, limit);
        await body.hold([]);
        state = await ctx.nextState();
    }
    const isBehind = () => body.sees_all && isHidden(body.memory, state, place.block);
    let beside = false; // it went there right beside it already
    if (isBehind() && !problem) {
        beside = true;
        problem = await travelTo(ctx, place, BESIDE, limit);
        await body.hold([]);
        state = await ctx.nextState();
    }
    if (isBehind()) return { no_way: true, problem: problem ? `You could not get to ${where}: ${problem}.` : `You cannot click on ${where}: other blocks are in front of it.` };
    // one move of the head, straight to the part that is clicked, when that can be seen from here
    let part = await body.partOf(place.block);
    ctx.check();
    if (part.x === undefined) {
        await aim(ctx, place.point);
        part = await body.partOf(place.block);
        ctx.check();
    }
    let no_way = !!problem;
    if (part.x === undefined && !problem && !beside) {
        // the nearest place to a chest at the back wall of a house is outside, behind that wall or before its window. Beside
        // it means on its floor. Two blocks or more above it there is a ceiling in between, and that floor is lower. Else it is
        // about where the feet are, also for a chest that is let into it
        const [, y] = place.block, feet = Math.floor(state.y);
        problem = await travelTo(ctx, { point: { ...place.point, y: feet >= y + 2 ? y - 1 : Math.min(y, Math.max(feet, y - 2)) } }, BESIDE, limit);
        await body.hold([]);
        await aim(ctx, place.point);
        part = await body.partOf(place.block);
        ctx.check();
        no_way = part.x === undefined;
    }
    if (part.x === undefined) {
        // by now it may have seen that it is not there any more. See-all is asked first, and one that was named is said to be another
        const now = body.memory.get(...place.block);
        if (!body.sees_all && !place.named && now && now.name !== place.name) return { gone: true, problem: `${where[0].toUpperCase()}${where.slice(1)} is gone.` };
        if (problem) return { no_way, problem: `You could not get to ${where}: ${problem}.` };
        return { no_way, in_the_way: true, problem: `You cannot click on ${where}: ${part.behind ? `${part.name} is in the way` : 'no side of it is in view and within reach'}.` };
    }
    const { target } = await aim(ctx, part);
    return sameBlock(target?.block, place.block) ? null : { no_way: false, in_the_way: true, problem: `You cannot click on ${where}: something is in the way.` };
}

/**
 * Clicks the block under the crosshair, or without one whatever is there, once and gives the screen that opens, or null. While the button is down the game
 * clicks again every 4 ticks, and a second screen would take the place of the first on a server that is slower than that.
 * So the mod lets go of it after the first click, and this does too, in case the click never came.
 *
 * It does not look whether the task was interrupted: the screen may open all the same, and someone has to close it. Throws
 * when the mod says at once that it cannot use screens now, and then does not click.
 */
export async function clickOpen(ctx, block) {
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
 * @returns {Promise<{problem: string, no_way: boolean, in_the_way: boolean, gone: boolean} | {result}>}
 */
export async function atBlock(ctx, place, types, fn) {
    // whatever wants to open something comes by here. It may also be said on the way there
    const shut = () => {
        const problem = forbidden(ctx, place.block, place.name);
        return problem && { problem, no_way: false };
    };
    const failed = shut() ?? await reach(ctx, place) ?? shut();
    if (failed) return failed;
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
