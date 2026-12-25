import { getAllBlocks } from '../../utils/mcdata.js';
import { distance, flatDistance, settle, yawTo } from './look.js';
import { isHidden, isOpaque, lineOver } from './ground.js';
import { travelTo } from './walk.js';
import { HOTBAR, aim, itemCounts, middleOf, sameBlock, selectSlot, wholeOf } from './hands.js';
import { isLeaves, isLog, meant } from './names.js';

const REACH = 4.2; // the game allows 4.5 from the eye to the side of a block
const HALF_WIDTH = 0.3; // of the player
const RANGE = 48; // how far to look for blocks
const FAR_RANGE = 128; // with see-all, when there is none in that
const IN_FRONT = 1.5; // from the middle of a block to that of the one beside it, where no wall is in between
const LOOKS_AROUND = 5; // views that make a full circle
const LONGEST = 1200; // ticks. What takes longer is not worth standing there for
const NOTHING_CAME = 8; // blocks broken in a row with nothing to show for it
const MAX_SKIPPED = 12;
const MAX_TRIES = 40; // with see-all, which knows of many in caves with no way in. It takes about a second to find that out of a vein
const SEARCH = 12; // blocks walked to find a way to one block or drop. There are others, and a longer search looks lost
const NEAR_MISSED = 2.5; // blocks
const BESIDE = 1.05; // from the middle of a block to that of the one in front of it, and a little
const WAY_CLEARED = 12; // leaves taken out of one way
const MAX_CLEARED = 5; // things taken away to get at one block, one behind the other
const VEIN = 3; // blocks. Where one cannot be got to, those this near cannot either
const AT_ONCE = 6; // blocks dug before their drops are fetched
const SETTLED_MS = 150; // an answer about a block can have been on its way when it broke
const FALLS = /^(sand|red_sand|suspicious_sand|gravel|suspicious_gravel|dragon_egg|.*_concrete_powder|(chipped_|damaged_)?anvil)$/;
// what one may clear away to get at something. Not torches, crops and other things a person put there
const SOFT = /_leaves$|^(short_grass|tall_grass|fern|large_fern|dead_bush|bush|short_dry_grass|tall_dry_grass|leaf_litter|vine|snow|glow_lichen|hanging_roots|cobweb)$/;

const key = (at) => at.join();
/** How long an item falls. From overhead it takes longer than one that lies there needs to be picked up. */
const fallMs = (height) => Math.sqrt(50 * Math.max(0, height)) * 50; // it gets faster by 0.04 blocks a tick in every tick

class CannotDig extends Error {
    /** @param {boolean} [passing] - it may be possible once other blocks are gone. */
    constructor(message, passing = false) {
        super(message);
        this.passing = passing;
    }
}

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
    let state = await ctx.nextState();
    let part = await body.partOf(at);
    ctx.check();
    // out of view, or hidden. Of one at the edge of the view only a hidden part may be in it
    if (part.x === undefined && !SOFT.test(part.name)) {
        state = await aim(ctx, wholeOf(at));
        part = await body.partOf(at);
        ctx.check();
    }
    if (part.x === undefined) {
        const [way, way_name] = part.behind ? [part.behind, part.name] : [state.target?.block, state.target?.name];
        if (cleared < MAX_CLEARED && way && !sameBlock(way, at) && SOFT.test(way_name)) {
            await dig(ctx, way, way_name, cleared + 1);
            return dig(ctx, at, name, cleared + 1);
        }
        throw new CannotDig(way && !sameBlock(way, at) ? `${way_name} is in the way` : 'no part of it is in view and within reach', true);
    }
    const seen = new Map((await body.blocksAt(around(at))).map(block => [key([block.x, block.y, block.z]), block]));
    ctx.check();
    const problem = digProblem(state, name, at, (...where) => seen.get(key(where)));
    if (problem) throw new CannotDig(problem);

    let digging = await body.digging(at);
    ctx.check();
    if (!digging.tools) throw new CannotDig('it is out of view', true);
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
    let beside = null; // what the crosshair is on instead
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
            // something walked in between, or the view is a little off. A leaf that is still there after another try goes
            const { block, name: other } = state.target ?? {};
            if (aims && block && SOFT.test(other) && cleared < MAX_CLEARED) {
                beside = { block, name: other };
                break;
            }
            if (++aims > 5) throw new CannotDig('something keeps getting in between', true);
            if (part.x !== undefined) await aim(ctx, part);
        }
    } finally {
        if (body.has_control) await body.hold([]);
    }
    if (beside) {
        await dig(ctx, beside.block, beside.name, cleared + 1);
        return dig(ctx, at, name, cleared + 1);
    }
    throw new CannotDig('it does not break');
}

// ---- finding and collecting ----

/**
 * How near the feet have to come to a block for it to be within reach. However far below it is now: on the ground over a
 * cave one is not near what is in it.
 */
const nearTo = (flat, at, state) => Math.hypot(flat, Math.min(Math.max(at[1] - state.y, -1.5), 3.5));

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
    constructor(ctx, type) {
        this.ctx = ctx;
        this.wanted = meant(type);
        this.known = new Map(); // where wanted blocks were seen: {at, name} by key
        this.gone = new Map(); // when one that was remembered turned out to be gone, by key
        this.skipped = new Map(); // key: why
        this.hidden = new Map(); // of those, what may show once other blocks are gone: key: how many were broken then
        this.peeked = new Set(); // places looked at for more, by key
        this.broken = 0;
        this.open = []; // blocks broken whose drops were not fetched yet: {at, name, when}
        this.lost = []; // the same, when nothing of them came, with problem and seen: whether there was a drop
        this.drops = new Set(); // the items seen to come out of the blocks
        this.tried = new Set(); // ids of drops that were gone to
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
            const roofed = !isLog(name) && at[1] <= state.y + 0.01 && this.ctx.body.memory.get(at[0], at[1] + 1, at[2])?.top !== undefined ? 3 : 0;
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

    /** The next one that can be dug from here. */
    async atHand() {
        const state = await this.ctx.nextState();
        this.recallNear(state);
        return this.choices(state).find(({ at, cost }) => cost < 100 && distance(middleOf(at), { ...state, y: state.eye }) <= REACH);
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

    /** Leaves hide the upper part of a trunk: looks up where it goes on, from below if need be. */
    async lookUpTrunk() {
        const { ctx, last } = this;
        const { memory } = ctx.body;
        if (!last || !isLog(last.name)) return;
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
        await this.lookUpTrunk();
        state = await ctx.nextState();
        if (this.best(state)) return this.best(state);
        for (const name of memory.names.filter(this.wanted)) this.remember(memory.nearest(name, state, RANGE));
        const found = this.best(state) ?? await this.view();
        if (found) return found;
        if (this.again()) return this.best(state); // before turning all round for others
        const pitch = Math.max(0, Math.min(25, state.pitch));
        for (let i = 1; i < LOOKS_AROUND; i++) {
            await ctx.body.aimAlong(state.yaw + i * 360 / LOOKS_AROUND, pitch);
            await settle(ctx);
            const seen = await this.view();
            if (seen) return seen;
        }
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
        await dig(ctx, at, now?.name ?? name);
        this.forget(at);
        this.last = { at, name: now?.name ?? name };
        this.open.push({ ...this.last, when: Date.now() });
        this.broken++;
    }

    /** The drops seen near the blocks broken lately, the nearest first. One that was gone to is not in it. */
    lying(state) {
        const { memory } = this.ctx.body;
        const began = Math.min(...this.open.map(({ when }) => when));
        const items = memory.entities.filter(e => e.type === 'item' && e.item && e.seen_at > began &&
            this.open.some(({ at }) => flatDistance(e, middleOf(at)) < 3.5 && e.y < at[1] + 1.5));
        items.forEach(({ item }) => this.drops.add(item));
        return items.filter(({ id }) => !this.tried.has(id)).sort((a, b) => flatDistance(a, state) - flatDistance(b, state));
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
     * a hole one block high, as an ore leaves in a wall. Nobody can stand there. A roof that was never seen counts as one.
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
            return !ground.unseen && height - ground.height <= 2.2 && Math.abs(ground.height - state.y) < 1.1 ? [ground.height] : [];
        });
        const level = levels.sort((a, b) => Math.abs(a - state.y) - Math.abs(b - state.y))[0] ?? state.y;
        const up = height - level;
        if (up <= -0.45 || up > 2.2) return null;
        const roof = memory.get(x, at + 1, z);
        return up > 1.05 || !roof || roof.top !== undefined && !isLeaves(roof.name) ? level : null;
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

    /** Picks up what the blocks broken lately dropped. */
    async gather() {
        const { ctx } = this;
        const had = this.arrived; // at the last count, for some came by themselves while the rest was dug
        const wanted = had + this.open.length;
        let problem = null;
        const guessed = new Set();
        const missed = []; // places it could not get to. What lies beside them is out of reach too
        const near = (point) => missed.some(place => distance(place, point) < NEAR_MISSED);
        // a drop cannot be picked up for half a second, and those that are near come by themselves
        const { y } = await ctx.nextState();
        const ready = Math.max(...this.open.map(({ at, when }) => when + Math.max(600, fallMs(at[1] - y) + 300)));
        const wait = ready - Date.now();
        if (wait > 0) await this.more(wanted - 1, Math.ceil(wait / 50));
        for (let i = 0; i < 2 * this.open.length + 2 && await this.count() < wanted; i++) {
            const state = await ctx.nextState();
            const before = this.arrived;
            const item = this.lying(state).find(drop => !near({ ...drop, y: this.landing(drop).height }));
            if (item) {
                this.tried.add(item.id);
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
                const failed = await travelTo(ctx, { name: item.item, point }, below ? 0.5 : beside ? BESIDE : 0.9, SEARCH);
                if (failed) missed.push(point);
                problem = failed ?? problem;
                await ctx.body.hold([]);
                if (!await this.more(before, 9) && beside && !failed) await this.stepUp(point, before);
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
                const failed = await travelTo(ctx, { name: 'where it was', point: place }, radius, SEARCH);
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
    const run = new Collecting(ctx, type);
    await run.start();
    let without = 0; // broken since something last arrived
    let returned = 0;
    let failed = 0; // tries. With see-all one can be the end of a whole vein
    let tried_again = false;
    let why = null;
    while (!why && (run.arrived < num || run.open.length)) {
        // first all that is at hand, then their drops together, as one would
        const enough = run.arrived + run.open.length >= num || run.open.length >= AT_ONCE;
        let next = enough ? null : await run.atHand();
        if (!next && run.open.length) {
            const { came, spots } = await run.gather();
            without = came ? 0 : without + spots.length;
            for (const { at, name } of came ? [] : spots) {
                if (!FALLS.test(name) && (await blockAt(ctx, at))?.name === name) returned++;
            }
            if (returned >= 2) why = 'The blocks come back after you break them. This place may be protected.';
            else if (without >= NOTHING_CAME) why = `You stopped, because the last ${without} blocks gave you nothing.`;
            continue;
        }
        next ??= await run.find();
        if (!next && run.lost.length && !tried_again) {
            tried_again = true;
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
            run.skip(next.at, error.message);
            failed++;
            if (error.passing) run.hidden.set(key(next.at), run.broken);
            if (ctx.body.sees_all ? failed >= MAX_TRIES : run.skipped.size >= MAX_SKIPPED) why = 'You gave up after trying many.';
        }
    }
    await run.count();
    const text = [why, run.summary(num, type), why && run.reasons()].filter(part => part).join(' ');
    if (why) ctx.fail(text);
    else ctx.log(text);
}
