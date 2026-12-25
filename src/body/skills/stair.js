import { DIRECTIONS, HURTS } from '../path/blocks.js';
import { isOutside } from '../outside.js';
import { HOTBAR, aim, placeText, wholeOf } from './hands.js';
import { distance, flatDistance, settle, yawTo } from './look.js';
import { CannotDig, FALLS, SOFT, digAll } from './mine.js';
import { placeAgainst } from './place.js';
import { travelTo } from './walk.js';

// Digging a way down or up. It is a stair, one block wide and three high, so that one can walk back, never digs what one
// stands on, and has each block in view before going there.

const DARK = 4; // light in which one hardly sees, and monsters come
const SEARCH = 12; // blocks walked to find a way to a place nearby
const SEARCH_OUT = 40; // and to find the way out that one came in by
const KNOWN_WAY = 96; // blocks. From further away than this it is quicker to dig
const WALLS_WITHIN = 12;
const MOST_WALLS = 4;
const MOST_FALLING = 24; // times that sand or gravel comes down into one step
const FALLING = 12; // states until sand has come down a few blocks
const MOST_LEVEL = 3; // steps in a row
const MOST_STEPS = 400;
const BACK_OFF = 6; // steps back from lava
const FRESH_MS = 60000; // stone by hand takes 8 seconds a block
const TORCH = /^(soul_|copper_)?torch$/;

// what lies in the ground by itself. Anything else can be part of what somebody built
const NATURAL = new RegExp('^(stone|granite|diorite|andesite|deepslate|tuff|calcite|cinnabar|sulfur|dirt|coarse_dirt|rooted_dirt|grass_block|podzol|mycelium|mud|clay|' +
    '(red_)?sand|suspicious_(sand|gravel)|gravel|(red_)?sandstone|((white|orange|yellow|brown|red|light_gray)_)?terracotta|snow|snow_block|(packed_|blue_)?ice|' +
    '(pale_)?moss_block|(pale_)?moss_carpet|.*_ore|raw_(iron|copper)_block|amethyst_block|dripstone_block|(smooth_)?basalt|blackstone|netherrack|(crimson|warped)_nylium|' +
    'soul_sand|soul_soil|magma_block|end_stone|obsidian|sculk|sculk_vein|infested_(stone|deepslate)|muddy_mangrove_roots|mangrove_roots|bedrock)$');

/** The blocks of the next column to open and the one to stand on then, as heights over the feet, in the order to dig them. */
const STEPS = {
    down: { open: [1, 0, -1], floor: -2, rise: -1 },
    level: { open: [1, 0, 2], floor: -1, rise: 0 },
    up: { open: [1, 2, 3], floor: 0, rise: 1 },
};
const SIDES = ['east', 'south', 'west', 'north']; // as DIRECTIONS

const isFree = (block) => block.top === undefined && !block.liquid && !HURTS.has(block.name);
const carries = (block) => block.top >= 0.8 && !HURTS.has(block.name);
const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const headingOf = (direction) => yawTo({ x: 0, z: 0 }, { x: DIRECTIONS[direction][0], z: DIRECTIONS[direction][1] });

/** Whether a block is one that lies in the ground by itself, or a plant, and not part of what somebody may have built. */
export const mayDig = ({ name }) => NATURAL.test(name) || SOFT.test(name);

/** Why a step cannot be dug. */
class Blocked extends Error {
    /** @param {boolean} [final] - no other direction should be tried either. */
    constructor(message, final = false) {
        super(message);
        this.final = final;
    }
}

class Stair {
    /** @param {boolean} any_tool - the way matters, not what the blocks give. */
    constructor(ctx, any_tool) {
        this.ctx = ctx;
        this.memory = ctx.body.memory;
        this.any_tool = any_tool;
        this.dug = {}; // how many, by name
        this.dug_at = new Map(); // when, by place
        this.looked = new Map(); // what the mod told of a place when asked, which can be newer than the memory
        this.ahead = new Map(); // what may break on the way to the next step, by place
        this.with_tool = null; // the name of the last block dug, for which the tool is in hand
        this.torches = 0;
        this.no_torch = 0; // steps until it tries again to place one
        this.trail = []; // where it stood
        this.since = Date.now();
        this.direction = null;
    }

    /** Gets ready where the player stands. @returns why it cannot be begun, or null. */
    async start() {
        const state = await this.ctx.nextState();
        if (state.gamemode === 'spectator' || state.gamemode === 'adventure') return `You cannot dig in ${state.gamemode} mode.`;
        if (state.in_water) return 'You are in water, which would run into what you dig. Get on dry ground first.';
        if (!state.on_ground) return 'You are not standing on the ground.';
        if (state.gamemode === 'creative') this.any_tool = true;
        // a slab or a path is a little lower than a whole block
        this.at = [Math.floor(state.x), Math.round(state.y), Math.floor(state.z)];
        this.began = this.at;
        this.trail.push(this.at);
        await this.walk(this.at);
        return null;
    }

    column(direction, up) {
        const [dx, dz] = DIRECTIONS[direction];
        return [this.at[0] + dx, this.at[1] + up, this.at[2] + dz];
    }

    /** A liquid that was seen in a place or against it, or null. */
    liquidAt([x, y, z]) {
        for (const [dx, dy, dz] of [[0, 0, 0], [0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]]) {
            const block = this.memory.get(x + dx, y + dy, z + dz);
            if (block?.liquid || block?.name === 'lava') return block;
        }
        return null;
    }

    checkLiquid(at) {
        const found = this.liquidAt(at);
        if (!found) return;
        this.lava ||= found.name === 'lava';
        throw new Blocked(`${found.name === 'lava' ? 'lava' : 'water'} at ${placeText([found.x, found.y, found.z])}`, true);
    }

    /** What is wrong with a step in a direction by what is known already, or null. */
    objection(kind, direction) {
        const { open, floor } = STEPS[kind];
        for (const up of open) {
            const at = this.column(direction, up);
            const liquid = this.liquidAt(at);
            if (liquid) return `${liquid.name} at ${placeText([liquid.x, liquid.y, liquid.z])}`;
            const block = this.memory.get(...at);
            if (block && !isFree(block) && !mayDig(block)) return this.notMine(block, at);
        }
        const at = this.column(direction, floor);
        const ground = this.memory.get(...at);
        return ground && !carries(ground) ? this.noGround(ground, at) : null;
    }

    notMine({ name }, at) {
        return HURTS.has(name) ? `${name} at ${placeText(at)}` : `${name} at ${placeText(at)}, which somebody may have built`;
    }

    noGround(block, [x, y, z]) {
        if (!isFree(block)) return `${block.name} at ${placeText([x, y, z])}`;
        let deep = 1;
        while (deep < 30) {
            const under = this.memory.get(x, y - deep, z);
            if (!under || !isFree(under)) break;
            deep++;
        }
        return `a drop at ${placeText([x, y, z])}, at least ${deep + 1} blocks deep`;
    }

    /** What is known of a place without looking for it: what is in view, or was a moment ago. */
    async known(at) {
        const [block] = await this.ctx.body.blocksAt([at]);
        this.ctx.check();
        if (block) return block;
        const since = Math.max(Date.now() - FRESH_MS, this.since);
        const dug = this.dug_at.get(at.join()) ?? 0;
        // that it is empty was seen in the moment it broke, and what was there before says nothing
        return [this.memory.get(...at), this.looked.get(at.join())].find(known => known?.seen_at > since && (known.seen_at > dug || isFree(known)));
    }

    /** The same, and if that is nothing it looks there. */
    async see(at) {
        const known = await this.known(at);
        if (known) return known;
        await aim(this.ctx, wholeOf(at));
        const [block] = await this.ctx.body.blocksAt([at]);
        this.ctx.check();
        if (!block) throw new Blocked(`you cannot see what is at ${placeText(at)}`);
        this.looked.set(at.join(), { ...block, seen_at: Date.now() });
        return block;
    }

    /** Which of the places of a step are still to be dug, by what shows now. Throws Blocked for one that must not be. */
    async left(cells) {
        const blocks = [];
        for (const at of cells) {
            const block = await this.known(at) ?? (blocks.length ? null : await this.see(at));
            if (!block) continue; // it shows when those before it are gone
            this.checkLiquid(at);
            if (isFree(block)) {
                this.count(at);
                continue;
            }
            if (!mayDig(block)) throw new Blocked(this.notMine(block, at));
            blocks.push({ at, name: block.name });
        }
        return blocks;
    }

    /** Opens all places of a step, with the button down until they are, and also while sand or gravel comes down. */
    async openAll(cells) {
        const { ctx } = this;
        let falls = 0; // states until nothing more can have come down
        let fell = 0;
        const ask = async () => {
            for (;;) {
                const blocks = await this.left(cells);
                if (blocks.length || falls <= 0) return blocks;
                falls--;
                await ctx.nextState();
            }
        };
        let last = null;
        try {
            await digAll(ctx, async () => {
                if (last) {
                    // what lay on it or behind it was perhaps not in view before
                    for (let i = 0; i < 2; i++) await ctx.nextState();
                    this.checkLiquid(last.at);
                    const [x, y, z] = last.at;
                    const down = FALLS.test(last.name) || FALLS.test(this.memory.get(x, y + 1, z)?.name);
                    if (down && ++fell > MOST_FALLING) throw new Blocked(`more and more comes down at ${placeText(cells[0])}`);
                    falls = down ? FALLING : falls - 2;
                    last = null;
                }
                return ask();
            }, { any_tool: this.any_tool, hold_on: true, broke: block => {
                last = block;
                this.ahead.set(block.at.join(), block.name);
                this.count(block.at);
                this.with_tool = block.name;
            } });
        } catch (error) {
            if (error instanceof CannotDig) throw new Blocked(`${error.block.name} at ${placeText(error.block.at)}: ${error.message}`);
            throw error;
        }
    }

    /** Counts a block that was dug, also one that broke on the way. */
    count(at) {
        const key = at.join();
        const name = this.ahead.get(key);
        if (!name) return;
        this.ahead.delete(key);
        this.dug[name] = (this.dug[name] ?? 0) + 1;
        this.dug_at.set(key, Date.now());
    }

    /** The places of the next step that can be dug while going there: all is known of them, and the tool is in hand. */
    aheadOf(kind, direction, from) {
        const next = Object.assign(Object.create(Stair.prototype), { memory: this.memory, at: from });
        if (next.objection(kind, direction)) return [];
        return STEPS[kind].open.map(up => next.column(direction, up)).filter(at => {
            const [x, y, z] = at;
            const block = this.memory.get(...at);
            return block?.seen_at > this.since && !isFree(block) && block.name === this.with_tool && !FALLS.test(block.name) && !FALLS.test(this.memory.get(x, y + 1, z)?.name);
        });
    }

    /**
     * Walks to the middle of a block beside this one, or of this one. The way is known to be free.
     * @param {number[][] | null} [dig] - what it may dig on the way. The button stays down, unless it is null.
     */
    async walk(to, dig = null) {
        const { ctx } = this;
        const { body } = ctx;
        const goal = { x: to[0] + 0.5, y: to[1], z: to[2] + 0.5 };
        let before = await ctx.nextState();
        let state = before;
        // one looks where one goes, but any view that has the way in it will do
        if (flatDistance(goal, state) > 0.8 && Math.abs(wrap(yawTo(state, goal) - state.yaw)) > 60) {
            await body.aimAlong(yawTo(state, goal), Math.max(10, Math.min(40, state.pitch)));
            await settle(ctx);
            before = state = await ctx.nextState();
        } else {
            await body.aimAlong(state.yaw, state.pitch); // not to turn after a point that one walks past
        }
        let held = '';
        let there = false;
        try {
            for (let i = 0; i < 60; i++) {
                const speed = flatDistance(state, before);
                const left = flatDistance(goal, state);
                there = left < 0.25 && Math.abs(state.y - goal.y) < 0.6 && state.on_ground;
                if (there && speed < 0.02) return;
                // it goes on for a little after the key is let go
                const keys = left < 0.1 || left < speed * 1.2 ? [] : this.keysTo(state, goal);
                if (dig) keys.push('attack');
                if (goal.y - state.y > 0.55 && left > 0.3) keys.push('jump');
                if (keys.join() !== held) {
                    held = keys.join();
                    await body.hold(keys, dig ?? undefined);
                }
                before = state;
                state = await ctx.nextState();
            }
        } finally {
            if (held && body.has_control) await body.hold(there && dig ? ['attack'] : [], dig ?? undefined);
        }
        if (!there) throw new Blocked(`you could not step to ${placeText(to)}`, true);
    }

    keysTo(state, goal) {
        const off = wrap(yawTo(state, goal) - state.yaw) * Math.PI / 180;
        const keys = [];
        if (Math.abs(Math.cos(off)) > 0.38) keys.push(Math.cos(off) > 0 ? 'forward' : 'back');
        if (Math.abs(Math.sin(off)) > 0.38) keys.push(Math.sin(off) > 0 ? 'right' : 'left');
        return keys;
    }

    /** Places a torch on the wall beside the next step, when it is dark and there is one in the hotbar. */
    async light(direction, up) {
        const { ctx } = this;
        const { light, yaw } = await ctx.nextState();
        if (!(light < DARK) || this.no_torch-- > 0) return;
        const { items } = await ctx.body.inventory();
        ctx.check();
        const torch = items.find(({ slot, name }) => slot < HOTBAR && TORCH.test(name));
        if (!torch) return;
        const spot = this.column(direction, up);
        const walls = [1, 3].map(turn => (direction + turn) % 4)
            .map(way => ({ way, block: this.memory.get(spot[0] + DIRECTIONS[way][0], spot[1], spot[2] + DIRECTIONS[way][1]) }))
            .filter(({ block }) => block?.top === 1 && block.bottom === 0 && mayDig(block) && !FALLS.test(block.name))
            .sort((a, b) => Math.abs(wrap(headingOf(a.way) - yaw)) - Math.abs(wrap(headingOf(b.way) - yaw)));
        for (const { way, block } of walls) {
            const { placed } = await placeAgainst(ctx, torch, [block.x, block.y, block.z], SIDES[(way + 2) % 4], spot);
            if (!placed) continue;
            this.torches++;
            return;
        }
        this.no_torch = 3;
    }

    /** Opens the next step in a direction and goes there. more: another like it comes after it. Throws Blocked. */
    async step(kind, direction, more) {
        const { open, floor, rise } = STEPS[kind];
        const cells = open.map(up => this.column(direction, up));
        const under = this.column(direction, floor);
        const checkGround = async () => {
            const ground = await this.see(under);
            this.checkLiquid(under);
            // below is a hole into something that one does not jump into, also when another direction would do
            if (!carries(ground)) throw new Blocked(this.noGround(ground, under), kind === 'down');
        };
        if (kind !== 'down') await checkGround(); // it shows before anything is dug
        await this.openAll(cells);
        await checkGround();
        await this.light(direction, rise + 1);
        // what is over it may be sand that comes down a moment later
        const over = this.column(direction, Math.max(...open) + 1);
        if (!this.memory.get(...over)) for (let n = FALLING; n > 0; n--) await this.ctx.nextState();
        await this.openAll(cells);
        const next = this.column(direction, rise);
        const ahead = more ? this.aheadOf(kind, direction, next) : null;
        for (const at of ahead ?? []) this.ahead.set(at.join(), this.memory.get(...at).name);
        await this.walk(next, ahead);
        this.at = next;
        this.direction = direction;
        this.trail.push(this.at);
    }

    /** Whether the next step up, straight on, is there already. */
    isOpenUp() {
        const { open, floor } = STEPS.up;
        if (this.direction === null) return false;
        const known = (up) => this.memory.get(...this.column(this.direction, up));
        return open.every(up => known(up) && isFree(known(up))) && !!known(floor) && carries(known(floor));
    }

    /** The directions for a step, straight on first, and the way it came not at all. */
    ways(yaw) {
        const from = this.direction === null ? yaw : headingOf(this.direction);
        const turn = (way) => Math.abs(wrap(headingOf(way) - from));
        return [0, 1, 2, 3].filter(way => this.direction === null || turn(way) < 100).sort((a, b) => turn(a) - turn(b));
    }

    /** A step in the first direction that works. @returns {Promise<string | null>} why there is none, or null. */
    async advance(kind, more = true) {
        const { yaw } = await this.ctx.nextState();
        let why = null;
        for (const way of this.ways(yaw)) {
            const known = this.objection(kind, way);
            if (known) {
                why ??= known;
                continue;
            }
            try {
                await this.step(kind, way, more);
                return null;
            } catch (error) {
                if (!(error instanceof Blocked)) throw error;
                await this.letGo();
                why = error.message;
                if (error.final) {
                    this.ended = true;
                    return why;
                }
            }
        }
        return why;
    }

    async letGo() {
        if (this.ctx.body.has_control) await this.ctx.body.hold([]);
    }

    /** Away from lava that may run in. */
    async backOff() {
        const [x, y, z] = this.trail[Math.max(0, this.trail.length - 1 - BACK_OFF)];
        if (this.trail.length > 1) await travelTo(this.ctx, { name: 'the stair', point: { x: x + 0.5, y, z: z + 0.5 } }, 1, SEARCH);
        await this.ctx.body.hold([]);
    }

    /** What it did to the world, in words. */
    done() {
        for (const key of [...this.ahead.keys()]) {
            const at = key.split(',').map(Number);
            const block = this.memory.get(...at);
            if (block && isFree(block)) this.count(at);
        }
        const list = Object.entries(this.dug).map(([name, count]) => `${count} ${name}`).join(', ');
        return `${list ? `You dug ${list}.` : 'You dug nothing.'}${this.torches ? ` You placed ${this.torches} ${this.torches === 1 ? 'torch' : 'torches'}.` : ''}`;
    }
}

const blocksText = (count) => count === 1 ? '1 block' : `${count} blocks`;

const here = async (ctx) => {
    const { x, y, z } = await ctx.nextState();
    return placeText([Math.floor(x), Math.round(y), Math.floor(z)]);
};

/** Task: dig a stair down. Params: distance. */
export async function digDown(ctx, { distance: blocks = 10 }) {
    const stair = new Stair(ctx, false);
    const cannot = await stair.start();
    if (cannot) return ctx.fail(cannot);
    const top = stair.at;
    let why = null;
    while (!why && top[1] - stair.at[1] < blocks) why = await stair.advance('down', top[1] - stair.at[1] < blocks - 1);
    await stair.letGo();
    const down = top[1] - stair.at[1];
    const back = stair.lava && down;
    if (back) await stair.backOff();
    const way = down ? ` The stair begins at ${placeText(top)}, and you can walk back up.` : '';
    if (why) ctx.fail(`You stopped ${blocksText(down)} down, because of ${why}${back ? ', and went back up from it' : ''}. You are at ${await here(ctx)}.${way} ${stair.done()}`);
    else ctx.log(`You are ${blocksText(down)} further down, at ${await here(ctx)}.${way} ${stair.done()}`);
}

/** Places seen nearby to stand on, from which a stair can go up into a wall, the nearest first. */
function walls(stair, state) {
    const { memory } = stair;
    const [cx, cy, cz] = stair.at;
    const found = [];
    for (let x = cx - WALLS_WITHIN; x <= cx + WALLS_WITHIN; x++) for (let z = cz - WALLS_WITHIN; z <= cz + WALLS_WITHIN; z++) for (let y = cy - 3; y <= cy + 6; y++) {
        const ground = memory.get(x, y - 1, z);
        if (!ground || !carries(ground) || ![0, 1, 2].every(up => { const block = memory.get(x, y + up, z); return block && isFree(block); })) continue;
        const from = Object.assign(Object.create(Stair.prototype), { memory, at: [x, y, z] });
        const wall = [0, 1, 2, 3].some(way => {
            const next = memory.get(...from.column(way, 0));
            return next && carries(next) && !from.objection('up', way);
        });
        if (wall) found.push({ x: x + 0.5, y, z: z + 0.5 });
    }
    return found.sort((a, b) => distance(a, state) - distance(b, state));
}

/** Task: get up into the open, by the way that is known or else by digging. */
export async function goToSurface(ctx) {
    const { body } = ctx;
    let state = await ctx.nextState();
    if (state.sky === undefined) return ctx.fail('The mod in the client is too old for this. The owner has to update it.');
    if (/nether|the_end/.test(state.dimension)) return ctx.fail(`There is no surface to go to in ${state.dimension}.`);
    if (isOutside(state, body.memory)) return ctx.log(`You are in the open already, at ${await here(ctx)}.`);

    const known = body.way_out.from(state);
    let why_not = '';
    if (known && distance(known, state) < KNOWN_WAY) {
        const problem = await travelTo(ctx, { name: 'the way out', point: known }, 1, SEARCH_OUT);
        await body.hold([]);
        state = await ctx.nextState();
        if (!problem || isOutside(state, body.memory)) return ctx.log(`You went back out the way you know and are in the open, at ${await here(ctx)}.`);
        why_not = ` The way you came in by did not work: ${problem}.`;
    }

    const stair = new Stair(ctx, true);
    const cannot = await stair.start();
    if (cannot) return ctx.fail(cannot + why_not);
    const tried = [];
    let level = 0;
    let why = null;
    for (let steps = 0; steps < MOST_STEPS && !why && !isOutside(await ctx.nextState(), body.memory); steps++) {
        // to jump up there has to be room over the head
        const over = await stair.see([stair.at[0], stair.at[1] + 2, stair.at[2]]);
        const problem = isFree(over) ? await stair.advance('up') : 'a low roof';
        if (!problem) {
            level = 0;
            continue;
        }
        if (stair.ended) {
            why = problem;
            break;
        }
        const wall = tried.length < MOST_WALLS && walls(stair, await ctx.nextState()).find(place => tried.every(at => distance(at, place) > 1.5) && distance(place, { x: stair.at[0] + 0.5, y: stair.at[1], z: stair.at[2] + 0.5 }) > 0.5);
        if (wall && problem !== 'a low roof') {
            tried.push(wall);
            const failed = await travelTo(ctx, { name: 'a wall', point: wall }, 0.5, SEARCH);
            await body.hold([]);
            if (!failed) {
                stair.at = [Math.floor(wall.x), wall.y, Math.floor(wall.z)];
                stair.direction = null;
                stair.trail.push(stair.at);
                await stair.walk(stair.at).catch(error => { if (!(error instanceof Blocked)) throw error; });
                continue;
            }
        }
        const blocked = ++level > MOST_LEVEL ? problem : await stair.advance('level');
        if (blocked) why = problem === 'a low roof' ? blocked : problem;
    }
    await stair.letGo();
    if (stair.lava) await stair.backOff();
    // the last of it needs no digging
    for (let i = 0; i < 2 && !why && stair.isOpenUp(); i++) if (await stair.advance('up', false)) break;
    state = await ctx.nextState();
    const up = Math.round(state.y) - stair.began[1];
    if (isOutside(state, body.memory)) ctx.log(`You are in the open, at ${await here(ctx)}. You came up ${blocksText(up)} by a stair that begins at ${placeText(stair.began)}. ${stair.done()}${why_not}`);
    else ctx.fail(`You did not get into the open${why ? `, because of ${why}` : ''}. You are at ${await here(ctx)}, ${blocksText(up)} further up than before. ${stair.done()}${why_not}`);
}
