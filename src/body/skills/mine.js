import { getAllBlocks } from '../../utils/mcdata.js';
import { distance, flatDistance, settle, yawTo } from './look.js';
import { HURTS, isHidden, isOpaque, lineOver } from './ground.js';
import { apart, bestView, leanTo } from './line.js';
import { travel } from './travel.js';
import { travelTo } from './walk.js';
import { HOTBAR, aim, itemCounts, middleOf, sameBlock, selectSlot, wholeOf } from './hands.js';
import { isLeaves, isLog, meant } from './names.js';

const REACH = 4.2; // the game allows 4.5 from the eye to the side of a block
const HALF_WIDTH = 0.3; // of the player
const RANGE = 48; // how far to look for blocks
const FAR_RANGE = 128; // with see-all, when there is none in that
const IN_FRONT = 1.5; // from the middle of a block to that of the one beside it, where no wall is in between
const LOOKS_AROUND = 5; // views that make a full circle
const WORTH_A_CHANGE = 26; // ticks. A tool that saves less stays where it is
const NEARLY_BROKEN = 5; // uses that are left
const LONGEST = 1200; // ticks. What takes longer is not worth standing there for
const NOTHING_CAME = 14; // blocks broken in a row with nothing to show for it. More than AT_ONCE, or one batch out of reach would be the end
const MAX_SKIPPED = 12;
const MAX_TRIES = 40; // with see-all, which knows of many in caves with no way in. It takes about a second to find that out of a vein
const SEARCH = 12; // blocks walked to find a way to one block or drop. There are others, and a longer search looks lost
const NEAR_MISSED = 2.5; // blocks
const BESIDE = 1.05; // from the middle of a block to that of the one in front of it, and a little
const WAY_CLEARED = 12; // leaves taken out of one way
const MAX_CLEARED = 5; // things taken away to get at one block, one behind the other
const FALL_STATES = 14; // until a drop has come down two blocks
const CROWN = 2; // blocks from a trunk to the leaves furthest from it
const LEAVES_WITHIN = 8; // blocks
const MOST_CROWNS = 4; // that it looks into for a trunk
const CROWN_LAYERS = 2; // of a tree that show at least. A roof can be flat
const VEIN = 3; // blocks. Where one cannot be got to, those this near cannot either
const COMES_DOWN = 14; // states until the sand over one that broke lies in its place
const AT_ONCE = 10; // blocks dug before their drops are fetched
const GOOD_REACH = 3.4; // from the eye to the middle of a block, to walk up to
const MOST_WALKED = 8; // blocks to the next one with the button down
const WALKS_ON = 4; // times it walks on or looks at the ground there, before it lets go
const LEANS_BEFORE = 8; // ticks before a block breaks, in which the view begins to go to the next
const SETTLED_MS = 150; // an answer about a block can have been on its way when it broke
export const FALLS = /^(sand|red_sand|suspicious_sand|gravel|suspicious_gravel|dragon_egg|.*_concrete_powder|(chipped_|damaged_)?anvil)$/;
// what one may clear away to get at something. Not torches, crops and other things a person put there
export const SOFT = /_leaves$|^(short_grass|tall_grass|fern|large_fern|dead_bush|bush|short_dry_grass|tall_dry_grass|leaf_litter|vine|snow|glow_lichen|hanging_roots|cobweb)$/;

const key = (at) => at.join();
/** Whether two blocks touch, also at a corner, as the logs of a bent tree do. */
const touch = (a, b) => a.every((v, axis) => Math.abs(v - b[axis]) <= 1);
/** How long an item falls. From overhead it takes longer than one that lies there needs to be picked up. */
const fallMs = (height) => Math.sqrt(50 * Math.max(0, height)) * 50; // it gets faster by 0.04 blocks a tick in every tick

export class CannotDig extends Error {
    /** @param {boolean} [passing] - it may be possible once other blocks are gone. */
    constructor(message, passing = false) {
        super(message);
        this.passing = passing;
    }
}

// ---- safety ----

/** Whether a body standing there is over or under this block. One that stands right against it only touches it, by a hair. */
const inOwnColumn = (state, [x, , z]) => [x + 0.5 - state.x, z + 0.5 - state.z].every(off => Math.abs(off) < 0.5 + HALF_WIDTH - 0.005);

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
        // a tree holds nothing that falls, nor do plants
        if (!above && !isLog(name) && (!SOFT.test(name) || name === 'snow')) return 'you cannot see what is above it, over your head';
    }
    return null;
}

/** The blocks around a position that digProblem asks for. */
const around = ([x, y, z]) => [[x, y, z], [x, y + 1, z], [x, y - 1, z], [x + 1, y, z], [x - 1, y, z], [x, y, z + 1], [x, y, z - 1]];

// ---- one block ----

/**
 * The slot of the hotbar to dig a block with: what is in hand, unless another saves a second or more over all of its kind that
 * come next. Nobody takes out the shovel for one block of dirt.
 * @param {{ticks, needs_tool, tools}} digging - as ClientBody.digging gives it: ticks is with what is in hand.
 * @param {boolean} [options.any_tool] - what the block gives does not matter.
 * @param {number} [options.more] - blocks of this kind to dig, with this one.
 * @param {Set<number>} [options.worn] - slots with something that is about to break.
 * @returns {{slot} | {problem}}
 */
export function bestTool({ ticks, needs_tool, tools }, selected, { any_tool = false, more = 1, worn = new Set() } = {}) {
    const usable = needs_tool && !any_tool ? tools.filter(tool => tool.correct) : tools;
    const hotbar = usable.filter(tool => tool.slot < HOTBAR);
    if (!hotbar.length) {
        return { problem: usable.length ? 'the tool for it is in your inventory and not in your hotbar, so take it in hand with equip first'
            : 'it gives nothing without a better tool than you have' };
    }
    // as the game has it: more than three times as slow with one it gives nothing to
    const pace = ({ speed, correct }) => speed / (needs_tool && !correct ? 100 : 30);
    const good = hotbar.some(({ slot }) => !worn.has(slot)) ? hotbar.filter(({ slot }) => !worn.has(slot)) : hotbar;
    const best = good.reduce((a, b) => pace(b) > pace(a) ? b : a);
    const held = good.find(({ slot }) => slot === selected);
    if (held && ticks !== undefined && ticks * (1 - pace(held) / pace(best)) * more <= WORTH_A_CHANGE) return { slot: selected };
    return { slot: best.slot };
}

async function blockAt(ctx, at) {
    const [block] = await ctx.body.blocksAt([at]);
    ctx.check();
    return block;
}

/** Puts a tool for a block in hand, and gives how many ticks it takes. Throws CannotDig. */
async function tooledUp(ctx, at, any_tool, more) {
    const { body } = ctx;
    const [digging, { items, selected }] = await Promise.all([body.digging(at), body.inventory()]);
    ctx.check();
    if (!digging.tools) throw new CannotDig('it is out of view', true);
    const worn = new Set(items.filter(({ uses_left }) => uses_left <= NEARLY_BROKEN).map(({ slot }) => slot));
    const tool = bestTool(digging, selected, { any_tool, more, worn });
    if (tool.problem) throw new CannotDig(tool.problem);
    let { ticks } = digging;
    if (tool.slot !== selected) {
        await selectSlot(ctx, tool.slot);
        ({ ticks } = await body.digging(at));
        ctx.check();
    }
    if (ticks === undefined) throw new CannotDig('it cannot be broken');
    if (ticks > LONGEST) throw new CannotDig(`breaking it would take ${Math.round(ticks / 20)} seconds`);
    return ticks;
}

/**
 * Breaks one block within reach, and leaves the button down. Throws CannotDig when that cannot be or does not work.
 * @param {{yaw, pitch}} [options.view] - that has the crosshair on it. Without one it goes to a part of it that is seen.
 * @param {function(Object): Object | null} [options.next] - the view for the block after it. The crosshair goes there as far as
 *   it can stay on this one.
 * @param {number} [options.more] - blocks of its kind that are to be dug now, with this one.
 * @returns {Promise<boolean>} false for one that was gone before it broke, such as sand that fell out of its place.
 */
async function digOne(ctx, { at, name }, { cleared = 0, any_tool = false, view = null, next = null, more = 1 } = {}) {
    const { body } = ctx;
    let state = body.state ?? await ctx.nextState();
    let part = null;
    if (view) {
        // the view goes there while the game waits after the last one
        if (apart(state, view) > 0.7) await body.aimAlong(view.yaw, view.pitch);
        for (let i = 0; i < 12 && !await blockAt(ctx, at); i++) state = await ctx.nextState();
    } else {
        part = await body.partOf(at);
        ctx.check();
        if (part.x === undefined && !part.behind) { // out of view, or hidden
            state = await aim(ctx, wholeOf(at));
            part = await body.partOf(at);
            ctx.check();
        }
        // with the eye in it, as in tall grass, none of its sides shows, and the crosshair is on it all the same
        if (part.x === undefined && !part.behind && sameBlock(state.target?.block, at)) part = null;
        if (part && part.x === undefined) {
            const [way, way_name] = part.behind ? [part.behind, part.name] : [state.target?.block, state.target?.name];
            if (cleared < MAX_CLEARED && way && !sameBlock(way, at) && SOFT.test(way_name)) {
                await digOne(ctx, { at: way, name: way_name }, { cleared: cleared + 1 });
                return digOne(ctx, { at, name }, { cleared: cleared + 1, any_tool, more });
            }
            throw new CannotDig(way && !sameBlock(way, at) ? `${way_name} is in the way` : 'no part of it is in view and within reach', true);
        }
    }
    const seen = new Map((await body.blocksAt(around(at))).map(block => [key([block.x, block.y, block.z]), block]));
    ctx.check();
    // what is above one's head is often out of view from there, but was seen when one came
    const [x, y, z] = at;
    const above = body.memory.get(x, y + 1, z);
    if (above && !seen.has(key([x, y + 1, z]))) seen.set(key([x, y + 1, z]), above);
    const problem = digProblem(state, name, at, (...where) => seen.get(key(where)));
    if (problem) throw new CannotDig(problem);
    const ticks = await tooledUp(ctx, at, any_tool, more);

    if (part) await body.aimAt(part);
    // on this one only: the next is looked at when it shows. The game waits a little after each, which is time enough
    await body.hold(['attack'], at);
    let turning = 0;
    let on = 0;
    let off = 0;
    let aims = 0;
    // on: the states with the crosshair on it. One that never was under the crosshair was gone already, unless it breaks before that can be told
    const broke = () => on ? !FALLS.test(name) || on >= Math.floor(ticks / 2) : ticks <= 2;
    for (let left = ticks * 1.5 + 60; left > 0; left--) {
        state = await ctx.nextState();
        if (sameBlock(state.target?.block, at)) {
            off = 0;
            if (++on === Math.max(2, ticks - LEANS_BEFORE)) {
                const then = next?.(state);
                const lean = then && apart(state, then) > 3 && leanTo(state, at, then, body.memory, new Set());
                if (lean) await body.aimAlong(lean.yaw, lean.pitch);
            }
            continue;
        }
        if (!on && !state.aimed && ++turning < 40) continue;
        const now = await blockAt(ctx, at);
        if (now && now.name !== name) return broke();
        if (++off < 2) continue;
        off = 0;
        part = await body.partOf(at);
        ctx.check();
        // where a block was can be hidden, as in the leaves of a tree. No part of it is left where one was just now
        if (!now && part.x === undefined && state.target?.entity === undefined) return broke();
        // something walked in between, or the view is a little off. A leaf that is still there after another try goes
        const { block, name: other } = state.target ?? {};
        if (aims && block && SOFT.test(other) && cleared < MAX_CLEARED) {
            await digOne(ctx, { at: block, name: other }, { cleared: cleared + 1 });
            return digOne(ctx, { at, name }, { cleared: cleared + 1, any_tool, more });
        }
        if (++aims > 5) throw new CannotDig('something keeps getting in between', true);
        if (part.x === undefined) continue;
        // the button is down, and what is quick to dig breaks before the view has settled
        const count = ({ target }) => { if (sameBlock(target?.block, at)) on++; };
        body.on('state', count);
        try {
            await aim(ctx, part);
        } finally {
            body.off('state', count);
        }
    }
    throw new CannotDig('it does not break');
}

/**
 * Breaks blocks within reach one after another, with the button down from the first to the last. The crosshair goes where it
 * has as many of them behind each other as possible, and on to the others while the game waits after each. Throws CannotDig,
 * with the block in its field block.
 * @param {function(Object): Promise<Array<{at, name}>>} ask - which are still to go, by what is seen now. It gets the player's
 *   state, and is asked again after each block, for one that was hidden may not be safe to dig.
 * @param {function({at, name}): void} [options.broke] - told of each.
 * @param {function({at, name}): void} [options.fell] - told instead of one that was gone before it broke, such as sand that fell.
 * @param {boolean} [options.any_tool] - the blocks only have to go, and may give nothing.
 * @param {boolean} [options.hold_on] - leaves the button down at the end, for who digs on in a moment. That one lets go.
 */
export async function digAll(ctx, ask, { broke = () => {}, fell = () => {}, any_tool = false, hold_on = false } = {}) {
    const { body } = ctx;
    const gone = new Set();
    let done = false;
    try {
        for (;;) {
            const state = body.state ?? await ctx.nextState();
            const blocks = await ask(state);
            if (!blocks.length) {
                done = true;
                return;
            }
            for (const { at } of blocks) gone.delete(key(at));
            const view = bestView(state, blocks, body.memory, gone);
            const block = view ? blocks.find(({ at }) => sameBlock(at, view.at)) : blocks[0];
            const others = blocks.filter(other => other !== block);
            const empty = new Set([...gone, key(block.at)]);
            const next = (now) => others.length ? bestView(now, others, body.memory, empty) : null;
            let dug;
            try {
                dug = await digOne(ctx, block, { any_tool, view, next, more: blocks.filter(({ name }) => name === block.name).length });
            } catch (error) {
                if (error instanceof CannotDig) error.block = block;
                throw error;
            }
            gone.add(key(block.at));
            if (dug) broke(block);
            else fell(block);
        }
    } finally {
        if (!(done && hold_on) && body.has_control) await body.hold([]);
    }
}

/** Breaks one block within reach, and lets go. Throws CannotDig with the reason when that cannot be or does not work. */
export async function dig(ctx, at, name, cleared = 0, any_tool = false) {
    try {
        await digOne(ctx, { at, name }, { cleared, any_tool });
    } finally {
        if (ctx.body.has_control) await ctx.body.hold([]);
    }
}

// ---- finding and collecting ----

/**
 * How near the feet have to come to a block for it to be within reach. However far below it is now: on the ground over a
 * cave one is not near what is in it.
 */
const nearTo = (flat, at, state) => Math.hypot(flat, Math.min(Math.max(at[1] - state.y, -1.5), 3.5));

/** The keys that go towards a point, whatever way the player looks. */
export function keysTo(state, point) {
    const off = (yawTo(state, point) - state.yaw) * Math.PI / 180;
    const keys = [];
    if (Math.abs(Math.cos(off)) > 0.38) keys.push(Math.cos(off) > 0 ? 'forward' : 'back');
    if (Math.abs(Math.sin(off)) > 0.38) keys.push(Math.sin(off) > 0 ? 'right' : 'left');
    return keys;
}

/** The turn from where the player looks to a point, in degrees. */
export function turnTo(state, point) {
    const [dx, dy, dz] = [point.x - state.x, point.y - state.eye, point.z - state.z];
    const yaw = state.yaw * Math.PI / 180;
    const pitch = state.pitch * Math.PI / 180;
    const along = -Math.sin(yaw) * Math.cos(pitch) * dx - Math.sin(pitch) * dy + Math.cos(yaw) * Math.cos(pitch) * dz;
    return Math.acos(Math.max(-1, Math.min(1, along / (Math.hypot(dx, dy, dz) || 1)))) * 180 / Math.PI;
}

/**
 * One run of collectBlocks: what it knows of the blocks it wants, and what it got. The head turns only to what it digs, on
 * the way to somewhere, and to look where something wanted can really be: what is in view is remembered without that.
 */
class Collecting {
    constructor(ctx, type, num) {
        this.ctx = ctx;
        this.num = num;
        this.began = Date.now();
        this.wanted = meant(type);
        this.known = new Map(); // where wanted blocks were seen: {at, name} by key
        this.gone = new Map(); // when one that was remembered turned out to be gone, by key
        this.skipped = new Map(); // key: why
        this.hidden = new Map(); // of those, what may show once other blocks are gone: key: how many were broken then
        this.trees = []; // that it began: {last, logs}, the log dug last and the places of all
        this.no_trunks = []; // where it looked for one behind leaves
        this.no_crowns = new Set(); // places of leaves that belong to no tree
        this.peeked = new Set(); // places looked at for more, by key
        this.rounded = new Set(); // blocks dug that it went up to for that, by key
        this.broken = 0;
        this.without = 0; // broken since something last arrived
        this.open = []; // blocks broken whose drops were not fetched yet: {at, name, when}
        this.lost = []; // the same, when nothing of them came, with problem and seen: whether there was a drop
        this.drops = new Set(); // the items seen to come out of the blocks
        this.tried = new Map(); // where drops that were gone to lay then, by id
        this.passed = new Map(); // when it walked over drops, by id. They came, unless they are seen again
        this.gains = {}; // items that arrived, by name
    }

    async start() {
        this.before = await itemCounts(this.ctx);
    }

    get arrived() {
        return Object.values(this.gains).reduce((sum, count) => sum + count, 0);
    }

    /** Counts what arrived since the start. */
    async count() {
        const now = Object.entries(await itemCounts(this.ctx)).map(([name, count]) => [name, count - (this.before[name] ?? 0)]).filter(([, more]) => more > 0);
        const own = now.filter(([name]) => this.wanted(name));
        // other things can lie about and be picked up on the way
        const gains = own.length ? own : this.drops.size ? now.filter(([name]) => this.drops.has(name)) : now;
        this.gains = Object.fromEntries(gains);
        return this.arrived;
    }

    add(at, name) {
        if (this.wanted(name)) this.known.set(key(at), { at, name });
    }

    /** Leaves one alone, and with see-all what is beside one that could not be got to. */
    skip(at, why) {
        this.skipped.set(key(at), why);
        if (!this.ctx.body.sees_all || !why.startsWith('you could not get to it')) return;
        for (const other of this.known.values())
            if (distance(middleOf(at), middleOf(other.at)) <= VEIN && !this.skipped.has(key(other.at))) this.skipped.set(key(other.at), why);
    }

    forget(at) {
        this.known.delete(key(at));
        this.gone.set(key(at), Date.now());
    }

    remember(block) {
        if (!block || !this.wanted(block.name)) return;
        const at = [block.x, block.y, block.z];
        // an old look at one that was dug since says nothing
        const gone = this.gone.get(key(at));
        if (gone === undefined || block.seen_at > gone + SETTLED_MS) this.add(at, block.name);
    }

    /** Everything wanted that was seen around the player. */
    recallNear(state) {
        const [cx, cy, cz] = [state.x, state.y, state.z].map(Math.floor);
        for (let dx = -5; dx <= 5; dx++) for (let dz = -5; dz <= 5; dz++) for (let dy = -4; dy <= 8; dy++)
            this.remember(this.ctx.body.memory.get(cx + dx, cy + dy, cz + dz));
    }

    /** What is known and not given up on, the one that takes the least going and turning first. */
    choices(state) {
        const cost = ({ at, name }) => {
            const point = middleOf(at);
            const away = distance(point, { ...state, y: state.eye });
            // what stands on the ground is better than a hole in it. One under the feet can be dug once the player has moved on
            const low = at[1] >= state.y - 0.01 ? 0 : inOwnColumn(state, at) ? 100 : 2;
            // under another block there is no room to step in for the drop, so the upper one goes first. The drops of a trunk lie at its foot
            // but sand comes down into the place of the lowest
            const roofed = !isLog(name) && !FALLS.test(name) && at[1] <= state.y + 0.01 && this.ctx.body.memory.get(at[0], at[1] + 1, at[2])?.top !== undefined ? 3 : 0;
            return (away <= REACH ? away * 0.3 : away) + turnTo(state, point) / 30 + low + roofed;
        };
        const can = ({ at }) => !this.skipped.has(key(at)) && !this.isShut(at);
        return [...this.known.values()].filter(can).map(block => ({ ...block, cost: cost(block) })).sort((a, b) => a.cost - b.cost);
    }

    /** Whether other blocks close it in on all sides, which only see-all can know of a block. There is no way to dig it from. */
    isShut([x, y, z]) {
        const { sees_all, memory } = this.ctx.body;
        return sees_all && [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]].every(([dx, dy, dz]) => isOpaque(memory.get(x + dx, y + dy, z + dz)));
    }

    /** Looks for it in all that is loaded, without turning the head. */
    async findAnywhere() {
        const { body } = this.ctx;
        const names = getAllBlocks().map(({ name }) => name).filter(this.wanted);
        for (const range of [RANGE, FAR_RANGE]) {
            const { blocks } = await body.view(range, names, true);
            this.ctx.check();
            this.shut = 0;
            for (const [name, { count, nearest }] of Object.entries(blocks)) {
                if (!nearest.length) this.shut += count;
                for (const at of nearest) this.add(at, name);
            }
            const found = this.best(await this.ctx.nextState());
            if (found) return found;
        }
        return this.again() ? this.best(await this.ctx.nextState()) : null;
    }

    /** Forgets the drops that came by themselves: they were the near ones. */
    async settleOpen() {
        const had = this.arrived;
        const came = await this.count() - had;
        const { state } = this.ctx.body;
        if (came > 0) this.open = this.open.toSorted((a, b) => flatDistance(middleOf(b.at), state) - flatDistance(middleOf(a.at), state)).slice(0, -came);
    }

    /**
     * The next one, when it is a few steps on over ground that was seen, and all drops lie on the way there: they come while
     * one walks, so nobody stops for them.
     * @returns {{next, way: Array<{x, z}>} | {look: {x, y, z}} | null} way: where to walk, corner by corner. look: what has to be seen for that.
     */
    beyond() {
        const { state } = this.ctx.body;
        this.recallNear(state);
        let next = this.best(state);
        // none shows: a vein can go on round the corner of the last one, where its drops are as well
        const round = !next && !!this.last && !isLog(this.last.name) && this.open.length > 0 && !this.rounded.has(key(this.last.at)) && !this.lavaBy(this.last.at);
        if (round) next = this.last;
        if (!next || !state.on_ground || state.in_water || Math.abs(next.at[1] - state.y) > 2) return null;
        const way = this.wayTo(next.at, state, round);
        if (!way) return this.unseen && { look: this.unseen };
        const legs = way.map((to, i) => [i ? way[i - 1] : state, to]);
        // the last leg goes on to the block, for one digs on there
        legs.push([way.at(-1), middleOf(next.at)]);
        const onWay = ({ x, z }) => legs.some(([a, b]) => {
            const [dx, dz] = [b.x - a.x, b.z - a.z];
            const part = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
            return Math.hypot(x - a.x - dx * part, z - a.z - dz * part) < 1.1;
        });
        return this.open.every(({ at }) => at[1] > state.y - 0.5 && onWay(middleOf(at))) && this.lying(state).every(onWay) ? { next, way, round } : null;
    }

    /** The same for who begins anew, when it is a block to dig. */
    ahead() {
        const found = this.beyond();
        return found?.next && !found.round ? found.next : null;
    }

    /** The shortest way on the level to where a block is in good reach, or right there, as the corners of it, or null. */
    wayTo(at, state, right_there = false) {
        this.unseen = null;
        const start = { x: Math.floor(state.x), z: Math.floor(state.z), from: null, steps: 0 };
        const queue = [start];
        const been = new Set([`${start.x},${start.z}`]);
        const point = middleOf(at);
        const placeOf = ({ x, z }) => ({ x: x + 0.5, z: z + 0.5 });
        for (const cell of queue) {
            const place = placeOf(cell);
            const near = right_there ? flatDistance(point, place) < 1.1
                : distance(point, { ...place, y: state.eye }) < GOOD_REACH && !(cell.x === at[0] && cell.z === at[2]) && this.showsFrom(point, { ...place, y: state.eye }, at);
            if (cell !== start && near) {
                const places = [];
                for (let it = cell; it.from; it = it.from) places.unshift(placeOf(it));
                const corners = [];
                let here = state;
                places.forEach((to, i) => {
                    if (i + 1 < places.length && this.openTo(places[i + 1], { ...here, y: state.y })) return;
                    corners.push(to);
                    here = to;
                });
                return corners.every((to, i) => this.openTo(to, { ...(i ? corners[i - 1] : state), y: state.y })) ? corners : null;
            }
            if (cell.steps >= MOST_WALKED) continue;
            for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const to = { x: cell.x + dx, z: cell.z + dz, from: cell, steps: cell.steps + 1 };
                if (been.has(`${to.x},${to.z}`) || !this.openTo(placeOf(to), { ...place, y: state.y })) continue;
                been.add(`${to.x},${to.z}`);
                queue.push(to);
            }
        }
        return null;
    }

    /** Whether nothing that was seen is between an eye and a block. */
    showsFrom(point, eye, at) {
        const { memory } = this.ctx.body;
        const way = distance(point, eye);
        for (let along = 0; along < way; along += 0.1) {
            const cell = ['x', 'y', 'z'].map(axis => Math.floor(eye[axis] + (point[axis] - eye[axis]) * along / way));
            if (sameBlock(cell, at)) return true;
            if (memory.get(...cell)?.top !== undefined) return false;
        }
        return true;
    }

    /** Walks on to the next one with the button down, and turns to it on the way. The mod lets go before anything else breaks. */
    async walkOn({ next, way }) {
        const { ctx } = this;
        const { body } = ctx;
        const on = [...this.known.values()].map(({ at }) => at).filter(at => distance(middleOf(at), body.state) < 10);
        const end = way.at(-1);
        const point = middleOf(next.at);
        let state = body.state;
        const eye = state.eye - state.y;
        const view = { yaw: yawTo(end, point), pitch: -Math.atan2(point.y - state.y - eye, flatDistance(point, end)) * 180 / Math.PI };
        await body.aimAlong(view.yaw, view.pitch);
        let before = state;
        let held = null;
        for (let i = 0, leg = 0; i < 25 * MOST_WALKED / 4; i++) {
            const to = way[leg];
            const left = flatDistance(to, state);
            const speed = flatDistance(state, before);
            const last = leg === way.length - 1;
            // it goes on for a little after the key is let go
            if (left < (last ? Math.max(0.12, speed * 1.5) : 0.2)) {
                if (last) return;
                leg++;
                continue;
            }
            if (!state.on_ground || !this.openTo(to, state)) return; // not what it seemed
            const keys = [...keysTo(state, to), 'attack'];
            if (keys.join() !== held) {
                held = keys.join();
                await body.hold(keys, on);
            }
            before = state;
            state = await ctx.nextState();
            for (const drop of this.lying(state)) if (flatDistance(drop, state) < 1 && Math.abs(drop.y - state.y) < 1.5) this.passed.set(drop.id, Date.now());
        }
    }

    /** The next one that can be dug from here. */
    async atHand() {
        const state = await this.ctx.nextState();
        this.recallNear(state);
        return this.within(state)[0];
    }

    /**
     * The first leaves that a straight walk to a point runs into, or undefined. Only the last few blocks of it count. What
     * is behind the leaves is hidden, and may be remembered as it was before the tree grew.
     */
    leavesOnWay(point, state) {
        if (flatDistance(point, state) < 0.01) return undefined;
        const { memory } = this.ctx.body;
        const way = flatDistance(point, state);
        const [ux, uz] = [(point.x - state.x) / way, (point.z - state.z) / way];
        const [feet, there] = [state.y, point.y].map(y => Math.floor(y + 0.01));
        // on a slope the head is at another height there than here
        const heights = new Set(Math.abs(there - feet) <= 2 ? [feet + 1, feet, there + 1, there] : [feet + 1, feet]);
        for (let along = Math.max(0, way - REACH - 1.5); along <= way; along += 0.2) {
            for (const side of [0, HALF_WIDTH, -HALF_WIDTH]) for (const y of heights) {
                const block = memory.get(Math.floor(state.x + ux * along - uz * side), y, Math.floor(state.z + uz * along + ux * side));
                if (block && isLeaves(block.name)) return block;
            }
        }
        return undefined;
    }

    /**
     * Takes away the leaves that a straight walk to a point runs into, as under a low tree. Only over a few blocks of level
     * ground, and only leaves: anything else is walked around.
     */
    async clearWay(point) {
        const { ctx } = this;
        for (let i = 0; i < WAY_CLEARED; i++) {
            const state = await ctx.nextState();
            const way = flatDistance(point, state);
            if (way < 0.3 || way > REACH + 1.5 || Math.abs(point.y - state.y) > 1.1) return;
            const leaf = this.leavesOnWay(point, state);
            if (!leaf) return;
            const at = [leaf.x, leaf.y, leaf.z];
            if (distance(middleOf(at), { ...state, y: state.eye }) > REACH) return;
            try {
                await dig(ctx, at, leaf.name);
            } catch (error) {
                if (error instanceof CannotDig) return;
                throw error;
            }
            for (let n = 0; n < 3; n++) await ctx.nextState(); // what was behind it comes into view
        }
    }

    /** Looks up the trunks it dug from, the last one first, until something shows. Where trees touch it went from one to another. */
    async lookUpTrunks() {
        const { ctx } = this;
        const { last } = this;
        if (last && isLog(last.name)) await this.lookUpTrunk(last);
        for (let left = this.trees.map(tree => tree.last).filter(log => log !== last); ;) {
            const state = ctx.body.state;
            left = left.filter(({ at }) => flatDistance(middleOf(at), state) <= LEAVES_WITHIN); // one further off touches none of these
            if (!left.length || this.best(state)) return;
            left.sort((a, b) => flatDistance(middleOf(b.at), state) - flatDistance(middleOf(a.at), state));
            await this.lookUpTrunk(left.pop());
        }
    }

    /** Leaves hide the upper part of a trunk: looks up where it goes on, from below if need be. last: the log dug from it last. */
    async lookUpTrunk(last) {
        const { ctx } = this;
        const { memory } = ctx.body;
        const [x, , z] = last.at;
        let y = last.at[1] + 1;
        const dug = this.gone.get(key(last.at));
        // air seen before may have become leaves and trunk since, with nothing of that to be seen from outside. In a bare
        // trunk it would show
        const amongLeaves = ([cx, cy, cz]) => [-1, 0, 1].some(dx => [-1, 0, 1].some(dz => [0, 1].some(dy =>
            isLeaves(memory.get(cx + 2 * dx, cy + dy, cz + 2 * dz)?.name) || isLeaves(memory.get(cx + dx, cy + dy, cz + dz)?.name))));
        const cleared = (at) => this.gone.has(key(at)) || memory.get(...at)?.name === 'air' && (memory.get(...at).seen_at > dug || !amongLeaves(at));
        while (y < last.at[1] + 8 && this.gone.has(key([x, y, z]))) y++;
        const up = [x, y, z];
        if (this.peeked.has(key(up)) || cleared(up)) return;
        const block = memory.get(...up);
        if (block && !isLeaves(block.name) && block.name !== 'air') return;
        this.peeked.add(key(up));
        let state = await ctx.nextState();
        const ground = this.landing({ x, y: last.at[1], z });
        const foot = { name: 'the foot of the tree', point: { x: x + 0.5, y: ground.unseen ? state.y : ground.height, z: z + 0.5 } };
        if (y - state.y > 7) return;
        if (flatDistance(foot.point, state) > 0.6) {
            await this.clearWay(foot.point);
            // often the next log shows by now, and stands where one would have to
            state = await ctx.nextState();
            this.recallNear(state);
            if (this.best(state)) return;
            await travelTo(ctx, foot, 0.35, SEARCH);
            await ctx.body.hold([]);
        }
        state = await ctx.nextState();
        this.recallNear(state);
        if (this.choices(state).some(({ cost }) => cost < 100)) return;
        await aim(ctx, wholeOf(up));
        for (let i = 0; i < 4; i++) await ctx.nextState(); // what is seen arrives every tick or so
        this.recallNear(await ctx.nextState());
    }

    /**
     * Whether leaves can be those of a tree. They hang on its trunk, so what lies on the ground or against anything else is a hedge
     * or a roof that somebody built, which is not to be cut open. A tree that touches a slope is taken for one too.
     */
    isCrown(leaves) {
        const { memory } = this.ctx.body;
        const isOther = (at) => {
            const block = memory.get(...at);
            return block?.top !== undefined && !isLeaves(block.name) && !isLog(block.name);
        };
        const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        const lies = ([x, y, z]) => isOther([x, y - 1, z]) || isOther([x, y + 1, z])
            // the ground under it does not show, but that beside it does
            || sides.some(([dx, dz]) => isOther([x + dx, y, z + dz]) || isOther([x + dx, y - 1, z + dz]) && !isLeaves(memory.get(x + dx, y, z + dz)?.name));
        return new Set(leaves.map(({ at }) => at[1])).size >= CROWN_LAYERS && !leaves.some(({ at }) => lies(at));
    }

    /** Whether nothing seen speaks against standing there: no water, lava or drop. */
    canStandAt({ x, y, z }) {
        const { memory } = this.ctx.body;
        return [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => {
            const { height } = this.landing({ x: x + dx, y, z: z + dz });
            const under = memory.get(Math.floor(x + dx), Math.floor(height + 0.01) - 1, Math.floor(z + dz));
            return Math.abs(height - y) < 1.1 && !under?.liquid && under?.name !== 'lava';
        });
    }

    /** Adds a log that was dug to its tree. The logs of one touch each other, and it can have begun it at two ends. */
    toTree(log) {
        const own = this.trees.filter(({ logs }) => logs.some(at => touch(at, log.at)));
        this.trees = this.trees.filter(tree => !own.includes(tree));
        this.trees.push({ last: log, logs: [...own.flatMap(({ logs }) => logs), log.at] });
    }

    /** Leaves near here that belong to none of the trunks it dug have one of their own, though they hide it: goes there, and in if need be. @returns whether there were any. */
    async lookBehindLeaves() {
        const { ctx } = this;
        const { memory } = ctx.body;
        if (!this.trees.length || this.no_trunks.length >= MOST_CROWNS) return false;
        const state = await ctx.nextState();
        const [cx, cy, cz] = [state.x, state.y, state.z].map(Math.floor);
        const own = [...this.trees.flatMap(({ logs }) => logs), ...this.no_trunks];
        const leaves = [];
        for (let x = cx - LEAVES_WITHIN; x <= cx + LEAVES_WITHIN; x++) for (let z = cz - LEAVES_WITHIN; z <= cz + LEAVES_WITHIN; z++) {
            if (own.some(at => Math.max(Math.abs(at[0] - x), Math.abs(at[2] - z)) <= CROWN)) continue;
            for (let y = cy; y < cy + 6; y++) {
                const name = memory.get(x, y, z)?.name;
                if (name && isLeaves(name) && this.wanted(name.replace('_leaves', '_log'))) leaves.push({ at: [x, y, z], x: x + 0.5, z: z + 0.5 });
            }
        }
        let crown = null;
        for (;;) {
            const left = leaves.filter(({ at }) => !this.no_crowns.has(key(at)));
            if (!left.length) return false;
            const near = left.reduce((best, leaf) => flatDistance(leaf, state) < flatDistance(best, state) ? leaf : best);
            crown = leaves.filter(leaf => flatDistance(leaf, near) <= 2 * CROWN);
            if (this.isCrown(crown)) break;
            for (const { at } of crown) this.no_crowns.add(key(at));
        }
        const middle = (axis) => crown.reduce((sum, leaf) => sum + leaf[axis], 0) / crown.length;
        const foot = { x: middle('x'), y: cy, z: middle('z') };
        this.no_trunks.push([foot.x, foot.y, foot.z].map(Math.floor)); // once each
        if (!this.canStandAt(foot)) return false;
        const problem = await travelTo(ctx, { name: 'the next tree', point: foot }, CROWN + 1.5, SEARCH);
        await ctx.body.hold([]);
        if (problem) return false;
        this.recallNear(await ctx.nextState());
        if (this.best(ctx.body.state)) return true;
        await aim(ctx, { ...foot, y: foot.y + 0.3 });
        this.recallNear(await ctx.nextState());
        if (this.best(ctx.body.state)) return true;
        await this.clearWay(foot);
        await travelTo(ctx, { name: 'the next tree', point: foot }, 0.8, SEARCH);
        await ctx.body.hold([]);
        this.recallNear(await ctx.nextState());
        return true;
    }

    /** A vein can go on round the corner of the last block dug, out of view from here: goes up to it and looks. */
    async lookRound() {
        const { ctx, last } = this;
        if (!last || isLog(last.name) || this.peeked.has(key(last.at))) return;
        this.peeked.add(key(last.at));
        const [x, y, z] = last.at;
        // what was empty before this began may have been filled up since. Solid blocks seldom change
        const unknown = (at) => {
            const block = ctx.body.memory.get(...at);
            return !block || block.top === undefined && block.seen_at < this.began;
        };
        const hidden = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]].map(([dx, dy, dz]) => [x + dx, y + dy, z + dz]).find(unknown);
        const { height, unseen } = this.landing({ x, y, z });
        if (!hidden) return;
        // the hole of one in a wall is no place to stand, and the floor of one dug from afar may not have been seen: from beside it then
        const state = await ctx.nextState();
        const level = unseen ? null : this.fromBeside(x, height, z, state);
        const beside = unseen ? this.besides([x, y, z], state) : null;
        if (unseen && !beside) return;
        await this.goFor(beside ?? { x: x + 0.5, y: level ?? height, z: z + 0.5 }, level === null ? 1 : BESIDE, Infinity);
        this.recallNear(await ctx.nextState());
        if (!unknown(hidden)) return;
        await aim(ctx, wholeOf(hidden));
        this.recallNear(await ctx.nextState());
    }

    /** Steps off one that it stands on, such as sand it climbed for a drop. That one is not dug while the feet are on it. @returns whether there is one to dig now. */
    async stepOff() {
        const { ctx } = this;
        const { state } = ctx.body;
        const under = this.choices(state).find(({ at }) => at[1] < state.y - 0.01 && at[1] >= state.y - 2 && inOwnColumn(state, at));
        if (!under || this.peeked.has(`off ${key(under.at)}`)) return false;
        this.peeked.add(`off ${key(under.at)}`);
        const beside = this.besides(under.at, state);
        if (!beside) return false;
        await this.goFor(beside, 0.5, Infinity);
        await ctx.body.hold([]);
        this.recallNear(await ctx.nextState());
        return !!this.best(ctx.body.state);
    }

    /** One that is within reach but behind something from here, such as round the corner of a tunnel: goes to where it is open. */
    async stepBeside() {
        const { ctx } = this;
        const state = ctx.body.state;
        const hidden = [...this.hidden.keys()].filter(at => !this.peeked.has(`beside ${at}`) && !isLog(this.known.get(at)?.name ?? 'log'))
            .map(at => ({ at, beside: this.besides(at.split(',').map(Number), state) })).filter(({ beside }) => beside)
            .sort((a, b) => flatDistance(a.beside, state) - flatDistance(b.beside, state))[0];
        if (!hidden) return;
        this.peeked.add(`beside ${hidden.at}`);
        if (flatDistance(hidden.beside, state) < 0.5) return;
        await this.goFor(hidden.beside, 0.5, Infinity);
        // others beside it were hidden by the same
        for (const at of [...this.hidden.keys()]) {
            if (distance(middleOf(at.split(',').map(Number)), hidden.beside) > REACH) continue;
            this.hidden.delete(at);
            this.skipped.delete(at);
        }
        this.recallNear(await ctx.nextState());
    }

    /** The nearest place to stand in front of a hole, by what is known, or null. */
    besides([x, y, z], state) {
        const { memory } = this.ctx.body;
        return [[1, 0], [-1, 0], [0, 1], [0, -1]].flatMap(([dx, dz]) => {
            const next = memory.get(x + dx, y, z + dz);
            if (!next || next.top !== undefined || next.liquid) return [];
            const { height, unseen } = this.landing({ x: x + dx, y, z: z + dz });
            return unseen || Math.abs(height - state.y) > 1.1 ? [] : [{ x: x + dx + 0.5, y: height, z: z + dz + 0.5 }];
        }).sort((a, b) => flatDistance(a, state) - flatDistance(b, state))[0] ?? null;
    }

    async view() {
        const { blocks } = await this.ctx.body.view(RANGE);
        this.ctx.check();
        for (const [name, { nearest }] of Object.entries(blocks)) for (const at of nearest) this.add(at, name);
        return this.best(await this.ctx.nextState());
    }

    best(state) {
        const [first] = this.choices(state);
        return first && first.cost < 100 ? first : null;
    }

    /** The next one, wherever it is: near, up the tree, remembered, in view, and only then by looking around. */
    async find() {
        const { ctx } = this;
        const { memory } = ctx.body;
        let state = await ctx.nextState();
        this.recallNear(state);
        if (this.best(state)) return this.best(state);
        if (ctx.body.sees_all) return this.findAnywhere();
        if (await this.stepOff()) return this.best(ctx.body.state);
        await this.lookUpTrunks();
        await this.lookRound();
        await this.stepBeside();
        state = await ctx.nextState();
        if (this.best(state)) return this.best(state);
        for (const name of memory.names.filter(this.wanted)) this.remember(memory.nearest(name, state, RANGE));
        const found = this.best(state) ?? await this.view();
        if (found) return found;
        if (this.again()) return this.best(state); // before turning all round for others
        await this.lookBehindLeaves();
        state = await ctx.nextState();
        if (this.best(state)) return this.best(state);
        const pitch = Math.max(0, Math.min(25, state.pitch));
        for (let i = 1; i < LOOKS_AROUND; i++) {
            await ctx.body.aimAlong(state.yaw + i * 360 / LOOKS_AROUND, pitch);
            await settle(ctx);
            const seen = await this.view();
            if (seen) return seen;
        }
        // it can have seen the leaves of another tree only now
        if (await this.lookBehindLeaves()) return this.find();
        return null;
    }

    /** Goes to a block and breaks it. Throws CannotDig. */
    async take({ at, name }) {
        const { ctx } = this;
        const state = await ctx.nextState();
        const point = middleOf(at);
        const up = Math.abs(point.y - state.eye);
        const far = distance(point, { ...state, y: state.eye }) > REACH;
        const furthest = Math.max(0.6, Math.sqrt(Math.max(0, REACH ** 2 - up ** 2)) - 0.4);
        let problem = null;
        if (far) {
            // what is under the feet can be in view only from here. With see-all it may be in a cave with a way in elsewhere
            const { sees_all } = ctx.body;
            if (!sees_all && up > REACH + 0.4 && flatDistance(point, state) < 4) throw new CannotDig(at[1] > state.y ? 'it is too high up' : 'it is too far down');
            // this one may lie behind a long wall. The way around is longer the further it is
            const goTo = (near) => travelTo(ctx, { name, point, block: at }, sees_all ? nearTo(near, at, state) : Math.hypot(near, at[1] - state.y), SEARCH + 2 * distance(point, state));
            // under a low tree nobody can stand. From further off its leaves can be reached
            let low = at[1];
            while (isLog(name) && isLog(ctx.body.memory.get(at[0], low - 1, at[2])?.name)) low--;
            const foot = { ...point, y: low };
            const leaves = this.leavesOnWay(foot, state);
            problem = await goTo(leaves ? furthest : Math.min(2.5, furthest));
            if (problem && !leaves && furthest > 2.5 && this.leavesOnWay(foot, await ctx.nextState())) problem = await goTo(furthest);
            await ctx.body.hold([]);
        }
        let there = await ctx.nextState();
        const isBehind = () => ctx.body.sees_all && isHidden(ctx.body.memory, there, at);
        if (isBehind() && !problem) {
            problem = await travelTo(ctx, { name, point, block: at }, nearTo(IN_FRONT, at, there), SEARCH + 2 * distance(point, there));
            await ctx.body.hold([]);
            there = await ctx.nextState();
        }
        if (isBehind()) throw new CannotDig(problem ? `you could not get to it: ${problem}` : 'other blocks are in front of it');
        if (distance(point, { ...there, y: there.eye }) > REACH + 0.4) throw new CannotDig(problem ? `you could not get to it: ${problem}` : 'you cannot get within reach of it');
        const now = await blockAt(ctx, at);
        if (now && !this.wanted(now.name)) return this.forget(at); // it is gone, or something else by now
        // with it all that is within reach, as one would, and then their drops together
        let first = { at, name: now?.name ?? name };
        let comes = null; // the place that sand is about to fall into
        const broke = (block) => {
            const [x, y, z] = block.at;
            if (FALLS.test(block.name) && FALLS.test(ctx.body.memory.get(x, y + 1, z)?.name)) comes = block.at;
            this.forget(block.at);
            this.last = { at: block.at, name: block.name };
            if (isLog(block.name)) this.toTree(this.last);
            this.open.push({ ...this.last, when: Date.now() });
            this.broken++;
            first = null;
        };
        const fell = (block) => {
            this.forget(block.at);
            first = null;
        };
        await digAll(ctx, async (state_now) => {
            if (first) return [first, ...this.within(state_now).filter(other => !sameBlock(other.at, at)).slice(0, this.room - 1)];
            // what it uncovered is seen a tick later
            this.recallNear(await ctx.nextState());
            this.mindLava();
            if (!this.room) await this.settleOpen();
            if (comes && this.room) { // the button stays down and the view where it is
                for (let i = 0; i < COMES_DOWN && !FALLS.test(ctx.body.memory.get(...comes)?.name); i++) this.recallNear(await ctx.nextState());
                const again = this.within(ctx.body.state).find(other => sameBlock(other.at, comes));
                comes = null;
                if (again) return [again];
            }
            for (let i = 0; i < WALKS_ON && this.room; i++) {
                const blocks = this.within(ctx.body.state).slice(0, this.room);
                if (blocks.length) return blocks;
                const ahead = this.beyond();
                if (!ahead) break;
                if (ahead.look) {
                    await aim(ctx, ahead.look);
                    for (let n = 0; n < 2; n++) await ctx.nextState();
                } else {
                    if (ahead.round) this.rounded.add(key(ahead.next.at));
                    await this.walkOn(ahead);
                }
                this.recallNear(await ctx.nextState());
                await this.settleOpen();
            }
            return this.within(ctx.body.state).slice(0, this.room);
        }, { broke, fell });
    }

    lavaBy([x, y, z]) {
        return around([x, y, z]).map(at => this.ctx.body.memory.get(...at)).find(block => block?.name === 'lava');
    }

    /** Lava that shows where the last one was runs out in a moment: what is near it is left alone. */
    mindLava() {
        const lava = this.last && this.lavaBy(this.last.at);
        if (!lava) return;
        for (const { at } of this.known.values()) {
            if (distance(middleOf(at), middleOf([lava.x, lava.y, lava.z])) < 3) this.skipped.set(key(at), 'lava is near it');
        }
    }

    /** How many more to break before their drops are fetched. */
    get room() {
        return Math.max(0, Math.min(this.num - this.arrived, AT_ONCE, NOTHING_CAME - this.without) - this.open.length);
    }

    /** What can be dug from here, the best first. */
    within(state) {
        const { sees_all, memory } = this.ctx.body;
        const isThere = (at) => this.wanted(memory.get(...at)?.name ?? this.known.get(key(at)).name);
        const all = this.choices(state).filter(({ at, cost }) => cost < 100 && isThere(at) && distance(middleOf(at), { ...state, y: state.eye }) <= REACH && !(sees_all && isHidden(memory, state, at)));
        // of sand only the lowest: what lies on it comes down by itself
        const falls = new Set(all.filter(({ name }) => FALLS.test(name)).map(({ at }) => key(at)));
        return all.filter(({ at: [x, y, z] }) => !falls.has(key([x, y, z])) || !falls.has(key([x, y - 1, z])));
    }

    /** The drops seen near the blocks broken lately, the nearest first. One that was gone to is not in it. */
    lying(state) {
        const { memory } = this.ctx.body;
        const began = Math.min(...this.open.map(({ when }) => when));
        const items = memory.entities.filter(e => e.type === 'item' && e.item && e.seen_at > began &&
            this.open.some(({ at }) => flatDistance(e, middleOf(at)) < 3.5 && e.y < at[1] + 1.5));
        items.forEach(({ item }) => this.drops.add(item));
        // one that was in the air then can have come down elsewhere
        const isTried = (drop) => {
            const then = this.tried.get(drop.id);
            return then && flatDistance(then, drop) <= 0.5 && Math.abs(then.y - this.landing(drop).height) <= 0.5;
        };
        return items.filter(drop => !isTried(drop) && !(drop.seen_at <= this.passed.get(drop.id) + SETTLED_MS)).sort((a, b) => flatDistance(a, state) - flatDistance(b, state));
    }

    /**
     * Which drop to go to so that others are picked up in passing: [that one, those]. Else it would stop at each in a row of them.
     * @param {Object[]} items - the nearest first.
     */
    alongDrops(items, state) {
        const level = (drop) => Math.abs(this.landing(drop).height - state.y) < 0.5;
        const [first, ...others] = items;
        if (!level(first)) return [first, []];
        for (const drop of others.filter(level).reverse()) {
            const [dx, dz] = [drop.x - state.x, drop.z - state.z];
            const way = Math.hypot(dx, dz);
            const passes = ({ x, z }) => Math.abs((x - state.x) * dz - (z - state.z) * dx) / way < 0.8;
            const nearer = others.slice(0, others.indexOf(drop));
            if (way < REACH + 1 && passes(first) && this.openTo(drop, state)) return [drop, [first, ...nearer.filter(it => level(it) && passes(it))]];
        }
        return [first, []];
    }

    /** Whether one can walk straight to a point on the same level, by what is known. */
    openTo({ x, z }, state) {
        const { memory } = this.ctx.body;
        const way = flatDistance({ x, z }, state);
        const feet = Math.floor(state.y + 0.01);
        const [ux, uz] = way < 0.01 ? [0, 0] : [(x - state.x) / way, (z - state.z) / way];
        for (let along = 0; along < way; along += 0.3) for (const side of [0, HALF_WIDTH, -HALF_WIDTH]) {
            const [px, pz] = [state.x + ux * along - uz * side, state.z + uz * along + ux * side].map(Math.floor);
            // where it stands there is room and ground
            if (px === Math.floor(state.x) && pz === Math.floor(state.z)) continue;
            const cells = [0, 1].map(up => memory.get(px, feet + up, pz));
            if (cells.some(it => it && (it.top !== undefined || it.liquid || HURTS.has(it.name)))) return false;
            const ground = memory.get(px, feet - 1, pz);
            // beside the way nothing has to carry one
            const carried = side !== 0 || !ground || ground.top !== undefined && !HURTS.has(ground.name);
            if (!carried) return false;
            if (cells.includes(undefined) || side === 0 && !ground) {
                this.unseen ??= { x: px + 0.5, y: feet, z: pz + 0.5 };
                return false;
            }
        }
        return true;
    }

    /**
     * Where a drop lies: {height, unseen}. It may have been in the air when it was last seen, so this follows it down through
     * what is known to be free. unseen: what is under that was never seen.
     */
    landing(item) {
        const { memory } = this.ctx.body;
        const [x, z] = [Math.floor(item.x), Math.floor(item.z)];
        const from = Math.floor(item.y + 0.01);
        for (let y = from; y > from - 24; y--) {
            const under = memory.get(x, y - 1, z);
            // on a path or a slab it lies in the block itself
            const height = y + (memory.get(x, y, z)?.top ?? 0);
            if (!under) return { height, unseen: true };
            if (under.top !== undefined || under.liquid || height > y) return { height, unseen: false };
        }
        return { height: item.y, unseen: false };
    }

    /**
     * The height to stand at to pick up a drop from in front of its block, with the feet lower or level: one on a ledge, or in
     * a hole one block high, as an ore leaves in a wall, or one that a low roof keeps one from jumping up to. Nobody can stand there. A roof that was never seen counts as one.
     * null for a drop that is not like that.
     */
    fromBeside(x, height, z, state) {
        const { memory } = this.ctx.body;
        const at = Math.floor(height + 0.01);
        // the floor in front of it can be a step higher or lower than here
        const levels = [[1, 0], [-1, 0], [0, 1], [0, -1]].flatMap(([dx, dz]) => {
            const next = memory.get(x + dx, at, z + dz);
            if (!next || next.top !== undefined || next.liquid) return [];
            const ground = this.landing({ x: x + dx, y: height, z: z + dz });
            // the hole of the ore beside it is no place to stand
            if (memory.get(x + dx, Math.floor(ground.height + 0.01) + 1, z + dz)?.top !== undefined) return [];
            if (ground.unseen || height - ground.height > 2.2 || Math.abs(ground.height - state.y) >= 1.1) return [];
            // nor can one jump up from under a low roof
            const low = memory.get(x + dx, Math.floor(ground.height + 0.01) + 2, z + dz)?.top !== undefined;
            return [{ level: ground.height, low }];
        });
        // the floor of the same hole is one, but to stand there one would have to get up to it first
        const step = ({ level }) => Math.abs(level - state.y) > 0.6;
        levels.sort((a, b) => step(a) - step(b) || a.low - b.low || Math.abs(a.level - state.y) - Math.abs(b.level - state.y));
        const { level, low } = levels[0] ?? { level: state.y, low: false };
        const up = height - level;
        if (up <= -0.45 || up > 2.2) return null;
        const roof = memory.get(x, at + 1, z);
        return up > 1.05 || up > 0.6 && low || !roof || roof.top !== undefined && !isLeaves(roof.name) ? level : null;
    }

    /** Steps right up to the block that a drop lies in or on, for one at the far side of it, if there is ground to step on. */
    async stepUp(place, than) {
        const { ctx } = this;
        const { memory } = ctx.body;
        const state = await ctx.nextState();
        if (flatDistance(place, state) > 1.6) return;
        // the block stops the body only straight in front of it. From one side it slides along the wall, off a ledge or into lava
        const [dx, dz] = [state.x - place.x, state.z - place.z];
        const spot = Math.abs(dx) > Math.abs(dz) ? { x: place.x + Math.sign(dx) * 0.81, z: place.z } : { x: place.x, z: place.z + Math.sign(dz) * 0.81 };
        if (lineOver(memory, state, spot).problem) return;
        // that one takes it that there is ground under the player, seen or not
        const feet = Math.floor(state.y + 0.01);
        if (![feet, feet - 1, feet - 2].some(y => memory.get(Math.floor(spot.x), y, Math.floor(spot.z))?.top !== undefined)) return;
        // nothing stops it where the block was dug, and lava can have run in, or lie in the one beyond
        const way = flatDistance(place, state) || 1;
        const lava = (along) => {
            const [x, z] = [state.x + (place.x - state.x) * along / way, state.z + (place.z - state.z) * along / way].map(Math.floor);
            for (let y = feet + 1; y > feet - 4; y--) {
                const block = memory.get(x, y, z);
                if (HURTS.has(block?.name)) return true;
                if (block?.top !== undefined && y <= feet) return false;
            }
            return false;
        };
        if ([way, way + 1].some(lava)) return;
        await ctx.body.aimAlong(yawTo(state, place), Math.max(0, Math.min(35, state.pitch)));
        await settle(ctx);
        await ctx.body.hold(['forward']);
        await this.more(than, 6);
        await ctx.body.hold([]);
    }

    /** Steps up to a hole and looks in. A drop shows over the rim before the floor does, and nobody steps into the unknown. */
    async lookInto(x, y, z) {
        const { ctx } = this;
        const point = { x: x + 0.5, y, z: z + 0.5 };
        const state = await ctx.nextState();
        await travelTo(ctx, { name: 'the hole', point: { ...point, y: Math.floor(state.y + 0.01) } }, 1.3, SEARCH);
        await ctx.body.hold([]);
        if (ctx.body.memory.get(x, y - 1, z)) return;
        await aim(ctx, point);
        for (let i = 0; i < 4 && !ctx.body.memory.get(x, y - 1, z); i++) await ctx.nextState(); // what is seen arrives every tick or so
    }

    /** Waits until more has arrived than before. */
    async more(than, states) {
        for (let i = 0; i < states; i++) {
            await this.ctx.nextState();
            if (i % 3 === 2 && await this.count() > than) return true;
        }
        return false;
    }

    /**
     * Goes for a drop, until more than so many arrived. It can come before one is there, and the place itself, such as a hole in
     * a wall, may be one that cannot be stood in: then it would go on looking for a way.
     * @returns {Promise<string | null>} why it did not get there, or null.
     */
    async goFor(point, radius, than) {
        const { ctx } = this;
        let came = false;
        let ended = false;
        const watch = async () => {
            for (let i = 1; !ended && !came; i++) {
                await ctx.nextState();
                if (i % 3 === 0 && await this.count() > than) came = true;
            }
        };
        watch().catch(() => { /* the walk ends with the same */ });
        try {
            return (await travel(ctx, () => came ? { ...ctx.body.state, radius: 1 } : { ...point, radius: Math.max(radius, 0.5) }, { stay: true, search: SEARCH })).reason;
        } finally {
            ended = true;
        }
    }

    /** Picks up what the blocks broken lately dropped. */
    async gather() {
        const { ctx } = this;
        const had = this.arrived; // at the last count, for some came by themselves while the rest was dug
        const wanted = had + this.open.length;
        let problem = null;
        const guessed = new Set();
        let falling = FALL_STATES;
        const missed = []; // places it could not get to. What lies beside them is out of reach too
        const near = (point) => missed.some(place => distance(place, point) < NEAR_MISSED);
        // a drop cannot be picked up for half a second, and those that are near come by themselves
        const { y } = await ctx.nextState();
        const ready = Math.max(...this.open.map(({ at, when }) => when + Math.max(600, fallMs(at[1] - y) + 300)));
        const wait = ready - Date.now();
        // one is on the way to those further off by then
        const near_all = this.lying(ctx.body.state).every(drop => flatDistance(drop, ctx.body.state) < 1.6);
        if (wait > 0 && near_all) await this.more(wanted - 1, Math.ceil(wait / 50));
        for (let i = 0; i < 2 * this.open.length + 2 && await this.count() < wanted; i++) {
            const state = await ctx.nextState();
            const before = this.arrived;
            const seen = this.lying(state).filter(drop => !near({ ...drop, y: this.landing(drop).height }));
            const still = seen.filter(drop => drop.y - this.landing(drop).height < 0.4);
            // one in the air may come down elsewhere, such as behind the wall it was dug from
            if (seen.length && !still.length && falling-- > 0) {
                i--;
                continue;
            }
            const items = still.length ? still : seen;
            if (items.length) {
                const [item, passed] = this.alongDrops(items, state);
                const last = before + passed.length;
                for (const { id, x, z, ...drop } of [item, ...passed]) this.tried.set(id, { x, y: this.landing({ x, z, ...drop }).height, z });
                // on the edge of a hole one stands right over a drop and does not reach it: step into the hole
                const [x, z] = [Math.floor(item.x), Math.floor(item.z)];
                let { height, unseen } = this.landing(item);
                if (unseen && height < state.y - 0.45) {
                    await this.lookInto(x, Math.floor(height), z);
                    ({ height } = this.landing(item));
                }
                const level = this.fromBeside(x, height, z, state);
                const beside = level !== null;
                const below = !beside && state.y - height > 0.45;
                // else at its own height: from in a hole a drop on the grass is above the feet, and at their height is only earth
                const point = below ? { x: x + 0.5, y: Math.floor(height + 0.01), z: z + 0.5 } :
                    beside ? { x: x + 0.5, y: level, z: z + 0.5 } : { x: item.x, y: height, z: item.z };
                await this.clearWay(point);
                const failed = await this.goFor(point, below ? 0.5 : beside ? BESIDE : 0.9, last);
                if (failed) missed.push(point);
                problem = failed ?? problem;
                await ctx.body.hold([]);
                if (!await this.more(last, Date.now() > ready ? 6 : 9) && beside && !failed) await this.stepUp(point, before);
                continue;
            }
            // none is in view. It may lie where the block was, out of sight
            const place_of = ([x, y, z]) => {
                const { height } = this.landing({ x, y, z });
                const level = this.fromBeside(x, height, z, state);
                return { ...middleOf([x, y, z]), y: level ?? height, radius: level === null ? 1.2 : BESIDE };
            };
            const spot = this.open.find(({ at }) => !guessed.has(key(at)) && !near(place_of(at)));
            if (!spot || (!this.arrived && this.broken > this.open.length && !this.drops.size)) break; // they give nothing
            guessed.add(key(spot.at));
            const { radius, ...place } = place_of(spot.at);
            let there = true;
            if (flatDistance(place, state) > 1.3) {
                await this.clearWay(place);
                const failed = await this.goFor(place, radius, before);
                if (failed) missed.push(place);
                there = !failed;
                problem = failed ?? problem;
                await ctx.body.hold([]);
            } else if (radius !== BESIDE && this.arrived === before && !this.lying(state).length) {
                await aim(ctx, place);
            }
            if (!await this.more(before, 6) && radius === BESIDE && there) await this.stepUp(place, before);
        }
        const came = await this.count() - had;
        if (came < this.open.length) this.lost.push(...this.open.map(spot => ({ ...spot, problem })));
        const spots = this.open;
        this.open = [];
        return { came, spots };
    }

    /** Tries again for the drops that were out of reach: a block that was in the way may be gone. */
    async gatherLost() {
        this.open = this.lost.splice(0).slice(-6);
        this.tried.clear();
        await this.gather();
    }

    /** Lets go of what was skipped for being hidden, when more was dug since. @returns whether there is any. */
    again() {
        const ready = [...this.hidden].filter(([, broken]) => broken < this.broken);
        for (const [at] of ready) {
            this.hidden.delete(at);
            this.skipped.delete(at);
        }
        return ready.length > 0;
    }

    summary(num, type) {
        const got = Object.entries(this.gains).map(([name, count]) => `${count} ${name}`).join(', ');
        const why = this.lost.find(({ problem }) => problem)?.problem;
        return `${got ? `${got} arrived in your inventory` : 'Nothing arrived in your inventory'} (asked for ${num} ${type}, broke ${this.broken} blocks).` +
            (this.lost.length && this.drops.size && this.arrived < num ? ` Drops lie where you could not pick them up${why ? ` (${why})` : ', or your inventory is full'}.` : '');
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
    const run = new Collecting(ctx, type, num);
    await run.start();
    let returned = 0;
    let failed = 0; // tries. With see-all one can be the end of a whole vein
    let tried_again = -1; // how many were broken when it did. Each one more can open the way to a drop
    let why = null;
    while (!why && (run.arrived < num || run.open.length)) {
        // first all that is at hand, then their drops together, as one would
        if (run.open.length) await run.settleOpen();
        const enough = run.arrived + run.open.length >= num || !run.room;
        let next = enough ? null : await run.atHand() ?? run.ahead();
        if (!next && run.open.length) {
            const { came, spots } = await run.gather();
            run.without = came ? 0 : run.without + spots.length;
            for (const { at, name } of came ? [] : spots) {
                if (!FALLS.test(name) && (await blockAt(ctx, at))?.name === name) returned++;
            }
            if (returned >= 2) why = 'The blocks come back after you break them. This place may be protected.';
            else if (run.without >= NOTHING_CAME) why = `You stopped, because the last ${run.without} blocks gave you nothing.`;
            continue;
        }
        next ??= await run.find();
        if (!next && run.lost.length && tried_again !== run.broken) {
            tried_again = run.broken;
            await run.gatherLost();
            continue;
        }
        if (!next) {
            const more = run.broken || run.skipped.size ? 'more ' : '';
            why = ctx.body.sees_all ? `There is no ${more}${type} that you can get in what is loaded around you.${run.shut ? ` ${run.shut} are closed in by other blocks on all sides, and you do not dig a way to them.` : ''}`
                : `You looked around and see no ${more}${type} that you can get.`;
            break;
        }
        try {
            await run.take(next);
        } catch (error) {
            if (!(error instanceof CannotDig)) throw error;
            const { at } = error.block ?? next;
            run.skip(at, error.message);
            failed++;
            if (error.passing) run.hidden.set(key(at), run.broken);
            if (ctx.body.sees_all ? failed >= MAX_TRIES : run.skipped.size >= MAX_SKIPPED) why = 'You gave up after trying many.';
        }
    }
    await run.count();
    const text = [why, run.summary(num, type), why && run.reasons()].filter(part => part).join(' ');
    if (why) ctx.fail(text);
    else ctx.log(text);
}
