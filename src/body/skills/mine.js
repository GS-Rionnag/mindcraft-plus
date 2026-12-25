import { distance, flatDistance, settle } from './look.js';
import { travelTo } from './walk.js';
import { HOTBAR, aim, itemCounts, middleOf, sameBlock, selectSlot } from './hands.js';
import { isLeaves, isLog, meant } from './names.js';

const REACH = 4.2; // the game allows 4.5 from the eye to the side of a block
const HALF_WIDTH = 0.3; // of the player
const RANGE = 48; // how far to look for blocks
const LOOKS_AROUND = 5; // views that make a full circle
const LONGEST = 1200; // ticks. What takes longer is not worth standing there for
const NOTHING_CAME = 8; // blocks broken in a row with nothing to show for it
const MAX_SKIPPED = 12;
const FALLS = /^(sand|red_sand|suspicious_sand|gravel|suspicious_gravel|dragon_egg|.*_concrete_powder|(chipped_|damaged_)?anvil)$/;
// what one may clear away to get at something. Not torches, crops and other things a person put there
const SOFT = /_leaves$|^(short_grass|tall_grass|fern|large_fern|dead_bush|bush|short_dry_grass|tall_dry_grass|leaf_litter|vine|snow|glow_lichen|hanging_roots|cobweb)$/;

const key = (at) => at.join();

class CannotDig extends Error {}

// ---- safety ----

/** Whether a body standing there is over or under this block. */
const inOwnColumn = (state, [x, , z]) => Math.abs(x + 0.5 - state.x) < 0.5 + HALF_WIDTH && Math.abs(z + 0.5 - state.z) < 0.5 + HALF_WIDTH;

/**
 * Why a block must not be dug from where the player stands, or null.
 * @param {Object} state - the player's.
 * @param {{name}} block - and its position in at.
 * @param {function(number, number, number): Object | undefined} get - blocks seen. What was not seen is undefined.
 */
export function digProblem(state, name, at, get) {
    const [x, y, z] = at;
    if (inOwnColumn(state, at) && y < state.y) return 'you stand on it';
    for (const [dx, dy, dz] of [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]]) {
        const next = get(x + dx, y + dy, z + dz);
        if (next && (next.name === 'lava' || next.liquid)) return `${next.name} is right behind it`;
    }
    if (inOwnColumn(state, at) && y >= state.y + 1) {
        const above = get(x, y + 1, z);
        if (above && FALLS.test(above.name)) return `${above.name} would fall on you`;
        if (FALLS.test(name)) return 'it would fall on you';
        // a tree holds nothing that falls
        if (!above && !isLog(name) && !isLeaves(name)) return 'you cannot see what is above it, over your head';
    }
    return null;
}

/** The blocks around a position that digProblem asks for. */
const around = ([x, y, z]) => [[x, y, z], [x, y + 1, z], [x, y - 1, z], [x + 1, y, z], [x - 1, y, z], [x, y, z + 1], [x, y, z - 1]];

// ---- one block ----

/** The slot of the hotbar to dig with: {slot} or {problem}. digging is the body's answer. */
export function bestTool({ needs_tool, tools }, selected) {
    const usable = needs_tool ? tools.filter(tool => tool.correct) : tools;
    const hotbar = usable.filter(tool => tool.slot < HOTBAR);
    if (!hotbar.length) {
        return { problem: usable.length ? 'the tool for it is in your inventory and not in your hotbar, so take it in hand with equip first'
            : 'it gives nothing without a better tool than you have' };
    }
    const fastest = Math.max(...hotbar.map(tool => tool.speed));
    // of equal ones not a tool that would wear for nothing, then what is in hand already
    const rank = (tool) => (tool.wears ? 2 : 0) + (tool.slot === selected ? 0 : 1);
    return { slot: hotbar.filter(tool => tool.speed === fastest).sort((a, b) => rank(a) - rank(b) || a.slot - b.slot)[0].slot };
}

async function blockAt(ctx, at) {
    const [block] = await ctx.body.blocksAt([at]);
    ctx.check();
    return block;
}

/**
 * Breaks a block within reach: the crosshair goes to a part of it that is seen, and stays until it has broken.
 * Throws CannotDig with the reason when that cannot be or does not work.
 */
async function dig(ctx, at, name, cleared = 0) {
    const { body } = ctx;
    let state = await aim(ctx, middleOf(at));
    let part = await body.partOf(at);
    ctx.check();
    if (part.x === undefined) {
        const [way, way_name] = part.behind ? [part.behind, part.name] : [state.target?.block, state.target?.name];
        if (cleared < 4 && way && !sameBlock(way, at) && SOFT.test(way_name)) {
            await dig(ctx, way, way_name, 4);
            return dig(ctx, at, name, cleared + 1);
        }
        throw new CannotDig(way && !sameBlock(way, at) ? `${way_name} is in the way` : 'no part of it is in view and within reach');
    }
    const seen = new Map((await body.blocksAt(around(at))).map(block => [key([block.x, block.y, block.z]), block]));
    ctx.check();
    const problem = digProblem(state, name, at, (...where) => seen.get(key(where)));
    if (problem) throw new CannotDig(problem);

    let digging = await body.digging(at);
    ctx.check();
    if (!digging.tools) throw new CannotDig('it is out of view');
    const tool = bestTool(digging, (await body.inventory()).selected);
    if (tool.problem) throw new CannotDig(tool.problem);
    await selectSlot(ctx, tool.slot);
    digging = await body.digging(at);
    ctx.check();
    if (digging.ticks === undefined) throw new CannotDig('it cannot be broken');
    if (digging.ticks > LONGEST) throw new CannotDig(`breaking it would take ${Math.round(digging.ticks / 20)} seconds`);

    await aim(ctx, part);
    await body.hold(['attack'], at);
    let off = 0;
    let aims = 0;
    try {
        for (let left = digging.ticks * 1.5 + 40; left > 0; left--) {
            state = await ctx.nextState();
            if (sameBlock(state.target?.block, at)) {
                off = 0;
                continue;
            }
            if (++off < 2) continue; // sand from above fills the place within a few ticks, so not many more
            off = 0;
            const now = await blockAt(ctx, at);
            if (now && now.name !== name) return;
            part = await body.partOf(at);
            ctx.check();
            // where a block was can be hidden, as in the leaves of a tree. No part of it is left where one was just now
            if (!now && part.x === undefined && state.target?.entity === undefined) return;
            // something walked in between, or the view is a little off
            if (++aims > 5) throw new CannotDig('something keeps getting in between');
            if (part.x !== undefined) await aim(ctx, part);
        }
    } finally {
        if (body.has_control) await body.hold([]);
    }
    throw new CannotDig('it does not break');
}

// ---- finding and collecting ----

/** One run of collectBlocks: what it knows of the blocks it wants, and what it got. */
class Collecting {
    constructor(ctx, type) {
        this.ctx = ctx;
        this.wanted = meant(type);
        this.known = new Map(); // where wanted blocks were seen: [x, y, z] by key
        this.names = new Map();
        this.gone = new Set(); // where one is remembered and is no more
        this.skipped = new Map(); // key: why
        this.got = {}; // items that arrived, by name
        this.broken = 0;
        this.missed = []; // where drops lie that could not be fetched, and why: {at, problem}
        this.last = null; // the block broken last
    }

    get arrived() {
        return Object.values(this.got).reduce((sum, count) => sum + count, 0);
    }

    add(at, name) {
        if (!this.wanted(name)) return;
        this.known.set(key(at), at);
        this.names.set(key(at), name);
    }

    /** The nearest block that is known and not given up on. */
    next(state) {
        const eye = { ...state, y: state.eye };
        // one under the feet can be dug once the player has moved on
        // and what stands on the ground is better than a hole in it
        const low = (at) => at[1] >= state.y - 0.01 ? 0 : inOwnColumn(state, at) ? 100 : 2;
        const cost = (at) => distance(middleOf(at), eye) + low(at);
        return [...this.known.values()].filter(at => !this.skipped.has(key(at))).sort((a, b) => cost(a) - cost(b))[0];
    }

    forget(at) {
        this.known.delete(key(at));
        this.gone.add(key(at));
    }

    /** Takes in the blocks at these positions, those seen now and those seen before. */
    async look(positions) {
        const { memory } = this.ctx.body;
        for (const at of positions) {
            const block = memory.get(...at);
            if (block && !this.gone.has(key(at))) this.add(at, block.name);
        }
        for (const { x, y, z, name } of await this.ctx.body.blocksAt(positions)) this.add([x, y, z], name);
        this.ctx.check();
    }

    /** The nearest that was seen before, on the way or in another task. */
    recall(state) {
        const { memory } = this.ctx.body;
        for (const name of memory.names.filter(this.wanted)) {
            const block = memory.nearest(name, state, RANGE);
            const at = block && [block.x, block.y, block.z];
            if (at && !this.gone.has(key(at))) this.add(at, name);
        }
        return this.next(state);
    }

    /** Looks where the last one was and above it, for the rest of a tree or a vein. */
    async lookNearLast() {
        const { ctx, last: [x, y, z] } = this;
        const near = [];
        for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) for (let dy = -2; dy <= 6; dy++) near.push([x + dx, y + dy, z + dz]);
        await aim(ctx, middleOf([x, y, z]));
        await this.look(near);
        let state = await aim(ctx, middleOf([x, y + 2, z]));
        await this.look(near);
        if (this.next(state) || !isLog(this.last_name)) return;
        // leaves hide the upper part of a trunk from everywhere but below
        state = await ctx.nextState();
        const foot = { name: 'the foot of the tree', point: { x: x + 0.5, y: state.y, z: z + 0.5 } };
        if (y - state.y > 7 || flatDistance(foot.point, state) > 0.35 && await travelTo(ctx, foot, 0.35)) return;
        await ctx.body.hold([]);
        await aim(ctx, middleOf([x, Math.floor(state.y) + 6, z]));
        await this.look(near);
    }

    async search() {
        const { ctx } = this;
        const { yaw } = await ctx.nextState();
        for (let i = 0; i < LOOKS_AROUND; i++) {
            await ctx.body.aimAlong(yaw + i * 360 / LOOKS_AROUND, 15);
            await settle(ctx);
            const { blocks } = await ctx.body.view(RANGE);
            ctx.check();
            for (const [name, { nearest }] of Object.entries(blocks)) for (const at of nearest) this.add(at, name);
            const found = this.next(await ctx.nextState());
            if (found) return found;
        }
        return null;
    }

    async find() {
        const state = await this.ctx.nextState();
        const found = this.next(state);
        if (found && !(inOwnColumn(state, found) && found[1] < state.y)) return found;
        if (this.last) {
            await this.lookNearLast();
            const near = this.next(await this.ctx.nextState());
            if (near) return near;
        }
        return this.recall(state) ?? this.search();
    }

    /** Goes to a block and breaks it. Throws CannotDig. */
    async take(at) {
        const { ctx } = this;
        let name = this.names.get(key(at));
        let state = await ctx.nextState();
        const up = Math.abs(at[1] + 0.5 - state.eye);
        if (up > REACH + 0.4) throw new CannotDig(at[1] > state.y ? 'it is too high up' : 'it is too far down');
        const near = Math.min(2.5, Math.max(0.6, Math.sqrt(Math.max(0, REACH ** 2 - up ** 2)) - 0.4));
        const point = middleOf(at);
        let problem = null;
        if (distance(point, { ...state, y: state.eye }) > REACH) {
            problem = await travelTo(ctx, { name, point, block: at }, Math.hypot(near, at[1] - state.y));
            await ctx.body.hold([]);
        } else if (inOwnColumn(state, at) && at[1] < state.y) {
            throw new CannotDig('you stand on it');
        }
        state = await aim(ctx, point);
        const now = await blockAt(ctx, at);
        if (now && !this.wanted(now.name)) {
            this.forget(at);
            return false;
        }
        name = now?.name ?? name;
        if (problem && distance(point, { ...state, y: state.eye }) > REACH + 0.4) throw new CannotDig(`you could not get to it: ${problem}`);
        await dig(ctx, at, name);
        this.forget(at);
        this.last = at;
        this.last_name = name;
        this.broken++;
        return true;
    }

    /** Picks up what a broken block dropped, and counts what arrived. */
    async pickUp(at, before) {
        const { ctx } = this;
        const drops = new Set();
        const gained = async () => {
            const gains = Object.entries(await itemCounts(ctx)).map(([name, count]) => [name, count - (before[name] ?? 0)]).filter(([, more]) => more > 0);
            const own = gains.filter(([name]) => name === this.last_name);
            const known = gains.filter(([name]) => drops.has(name));
            // other things can lie about and be picked up on the way
            return own.length ? own : known.length ? known : drops.size ? [] : gains;
        };
        const waitForGain = async (states) => {
            for (let i = 0; i < states; i++) {
                await ctx.nextState();
                if (i % 3 === 2 && (await gained()).length) return true;
            }
            return false;
        };
        const lying = async () => {
            const state = await ctx.nextState();
            const middle = middleOf(at);
            await aim(ctx, { x: at[0] + 0.5, y: Math.min(at[1] + 0.2, state.y), z: at[2] + 0.5 });
            const { entities } = await ctx.body.view(12);
            ctx.check();
            const items = entities.filter(e => e.type === 'item' && flatDistance(e, middle) < 3.5 && e.y < at[1] + 1.5);
            items.forEach(({ item }) => drops.add(item));
            return items.sort((a, b) => flatDistance(a, middle) - flatDistance(b, middle));
        };
        let done = await waitForGain(14); // a drop cannot be picked up for half a second
        let problem = null;
        // one reaches a little over a block to the side, but not down into a hole
        for (const near of [1.25, 0.8, 0.3]) {
            if (done) break;
            const [item] = await lying();
            const from = await ctx.nextState();
            if (item) {
                // on the edge of a hole one stands right over a drop and does not reach it: step into the hole
                const below = from.y - item.y > 0.45;
                const point = below ? { x: Math.floor(item.x) + 0.5, y: Math.floor(item.y + 0.01), z: Math.floor(item.z) + 0.5 } : { x: item.x, y: from.y, z: item.z };
                problem = await travelTo(ctx, { name: item.item, point }, below ? 0.5 : near);
            } else {
                // it fell into a hole, or there was none
                if (flatDistance(middleOf(at), from) < 1.3) break;
                problem = await travelTo(ctx, { name: 'where it was', point: { ...middleOf(at), y: Math.min(at[1], from.y) } }, 1.2);
            }
            await ctx.body.hold([]);
            done = await waitForGain(9);
            if (problem && flatDistance(from, await ctx.nextState()) < 0.2) break; // the same again would fail again
        }
        const gains = await gained();
        for (const [name, count] of gains) this.got[name] = (this.got[name] ?? 0) + count;
        if (!gains.length) this.missed.push({ at, problem, seen: drops.size > 0 });
        return gains.length > 0;
    }

    /** Tries again for the drops that were out of reach: a block that was in the way may be gone. */
    async pickUpMissed() {
        const missed = this.missed.splice(0);
        for (const { at } of missed.slice(-6)) await this.pickUp(at, await itemCounts(this.ctx));
    }

    summary(num, type) {
        const got = Object.entries(this.got).map(([name, count]) => `${count} ${name}`).join(', ');
        const lying = this.missed.filter(({ seen }) => seen);
        const why = lying.find(({ problem }) => problem)?.problem;
        return `${got ? `${got} arrived in your inventory` : 'Nothing arrived in your inventory'} (asked for ${num} ${type}, broke ${this.broken} blocks).` +
            (lying.length && this.arrived < num ? ` Drops lie where you could not pick them up${why ? ` (${why})` : ', or your inventory is full'}.` : '');
    }

    reasons() {
        const counts = {};
        for (const why of this.skipped.values()) counts[why] = (counts[why] ?? 0) + 1;
        return Object.entries(counts).map(([why, count]) => `${count} left alone because ${why}`).join('; ');
    }
}

/** Task: dig blocks of a type and pick up what they drop. Params: type, num. */
export async function collectBlocks(ctx, { type, num = 1 }) {
    const { gamemode } = await ctx.nextState();
    if (gamemode !== 'survival') return ctx.fail(`You are in ${gamemode} mode, where broken blocks give nothing to collect.`);
    const run = new Collecting(ctx, type);
    let without = 0; // broken since something last arrived
    let returned = 0;
    let tried_again = false;
    let why = null;
    while (run.arrived < num) {
        const at = await run.find();
        if (!at && run.missed.length && !tried_again) {
            tried_again = true;
            await run.pickUpMissed();
            continue;
        }
        if (!at) {
            why = `You looked around and see no ${run.broken || run.skipped.size ? 'more ' : ''}${type} that you can get.`;
            break;
        }
        const before = await itemCounts(ctx);
        try {
            if (!await run.take(at)) continue;
        } catch (error) {
            if (!(error instanceof CannotDig)) throw error;
            run.skipped.set(key(at), error.message);
            if (run.skipped.size >= MAX_SKIPPED) {
                why = 'You gave up after trying many.';
                break;
            }
            continue;
        }
        const came = await run.pickUp(at, before);
        without = came ? 0 : without + 1;
        if (!came) {
            const now = await blockAt(ctx, at);
            if (now?.name === run.last_name && !FALLS.test(now.name) && ++returned >= 2) {
                why = 'The blocks come back after you break them. This place may be protected.';
                break;
            }
        }
        if (without >= NOTHING_CAME) {
            why = `You stopped, because the last ${without} blocks gave you nothing.`;
            break;
        }
    }
    const text = [why, run.summary(num, type), why && run.reasons()].filter(part => part).join(' ');
    if (why) ctx.fail(text);
    else ctx.log(text);
}

