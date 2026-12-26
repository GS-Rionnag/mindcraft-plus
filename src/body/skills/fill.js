import { HURTS } from '../path/blocks.js';
import { HOTBAR, itemCounts, middleOf, placeText, plain, sameBlock } from './hands.js';
import { takeInHand } from './items.js';
import { distance, flatDistance, settle, yawTo } from './look.js';
import { CannotDig, digAll, turnTo } from './mine.js';
import { FACES, needsSneak, placeAgainst, placeInJump } from './place_block.js';
import { mayDig } from './stair.js';
import { travelTo } from './walk.js';

// Filling a box with blocks by hand, or clearing it. It works out from what was seen where to stand and what to click on,
// one block at a time, as somebody does who builds a wall: the lowest layer first, and never so that it walls itself in.

const MOST = 1000; // blocks in one box
const REACH = 4.2; // the game allows 4.5 from the eye to the side of a block
const EYE = 1.62;
const EYE_LOWER = 0.35; // when one sneaks
const HALF = 0.3; // of the player
const TALL = 1.8;
const SEARCH = 16; // blocks walked to find a way to a place to stand
const FROM_GROUND = 3; // layers that can be placed standing in front of them
const TRIES = 5; // for one block
const IN_JUMP = 1; // how much higher the eyes are in the upper part of a jump
const MOST_PLACES = 500; // looked at for a way
const SETTLED_MS = 150; // what is seen of a block can have been on its way when it broke
const CREATURE_MS = 1500; // seen longer ago than this it may have moved on
const WAIT_FOR_CREATURE = 60; // states

const key = (at) => at.join();
const isAir = (block) => block.name === 'air' || block.name === 'cave_air';
const isFree = (block) => block.top === undefined && !block.liquid && !HURTS.has(block.name);
const carries = (block) => block.top !== undefined && block.top <= 1 && !HURTS.has(block.name);

class Filling {
    constructor(ctx, name, from, to) {
        this.ctx = ctx;
        this.memory = ctx.body.memory;
        this.name = name;
        this.from = from;
        this.to = to;
        this.placed = 0;
        this.already = 0;
        this.dug = {};
        this.dug_at = new Map(); // when, by key
        this.left = new Map(); // key: {at, why} of what could not be done
        this.tries = new Map();
        this.stands = new Map(); // places it could not get to, by key
        this.looks = new Map(); // how often it looked from a place
        this.bad = new Set(); // 'block|place to stand' that did not work
    }

    /** What is in a place, or null when it was never seen. */
    get(at) {
        return this.memory.get(...at) ?? null;
    }

    inBox([x, y, z]) {
        return x >= this.from[0] && x <= this.to[0] && y >= this.from[1] && y <= this.to[1] && z >= this.from[2] && z <= this.to[2];
    }

    layer(y) {
        const cells = [];
        for (let x = this.from[0]; x <= this.to[0]; x++) for (let z = this.from[2]; z <= this.to[2]; z++) cells.push([x, y, z]);
        return cells;
    }

    give_up(at, why) {
        this.left.set(key(at), { at, why });
    }

    // ---- where one can be ----

    /** Whether one can stand with the feet in this place, with blocks in extra taken as solid. */
    canStand([x, y, z], extra = null) {
        const free = (at) => { const block = this.get(at); return !!block && isFree(block) && !extra?.has(key(at)); };
        if (!free([x, y, z]) || !free([x, y + 1, z])) return false;
        const under = [x, y - 1, z];
        const block = this.get(under);
        return !!extra?.has(key(under)) || !!block && carries(block) && block.top >= 0.5;
    }

    /**
     * Where one gets on foot from a place, over what was seen: {places, out}. out: whether that leads out of the box. A block
     * in placed is taken as there. It never goes down more than one gets down unhurt.
     */
    walkable(start, placed = null) {
        const extra = new Set(placed ? [key(placed)] : []);
        const queue = [start];
        const places = new Set([key(start)]);
        let out = false;
        for (let i = 0; i < queue.length && i < MOST_PLACES; i++) {
            const [x, y, z] = queue[i];
            if (!this.inBox([x, y, z]) && !this.inBox([x, y - 1, z])) out = true;
            if (out && placed) break;
            for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                for (const up of [1, 0, -1, -2, -3]) {
                    const next = [x + dx, y + up, z + dz];
                    if (!this.canStand(next, extra)) continue;
                    if (up === 1 && !this.isOpen([x, y + 2, z], extra)) continue;
                    if (up < 0 && [0, 1].some(over => !this.isOpen([x + dx, y + over, z + dz], extra))) continue;
                    if (!places.has(key(next))) {
                        places.add(key(next));
                        queue.push(next);
                    }
                    break;
                }
            }
        }
        return { places, out };
    }

    hasWayOut(start, placed) {
        return this.walkable(start, placed).out;
    }

    isOnBox({ x, y, z }) {
        return this.inBox([Math.floor(x), Math.round(y) - 1, Math.floor(z)]);
    }

    isOpen(at, extra) {
        const block = this.get(at);
        return (!block || isFree(block)) && !extra.has(key(at));
    }

    // ---- what to click on ----

    /** Whether nothing that was seen is between an eye and a point just before a block, which is ground. */
    clear(eye, point, ground) {
        const way = [point.x - eye.x, point.y - eye.y, point.z - eye.z];
        const length = Math.hypot(...way);
        for (let d = 0.1; d < length - 0.02; d += 0.1) {
            const at = [eye.x, eye.y, eye.z].map((v, i) => Math.floor(v + way[i] * d / length));
            if (sameBlock(at, ground)) return true; // over the top of a chest is still its own place
            const block = this.memory.get(...at);
            if (block && !isAir(block) && !(block.liquid && block.top === undefined)) return false; // the crosshair stops at grass too
        }
        return true;
    }

    /** The sides of blocks to click on for a block at a place, from an eye: [{ground, side, point, cost}]. */
    sides(at, standing) {
        const found = [];
        for (const { side, way } of FACES) {
            const ground = at.map((v, i) => v - way[i]);
            const block = this.get(ground);
            if (!block || block.bottom !== 0 || HURTS.has(block.name)) continue;
            const eye = needsSneak(block.name) ? { ...standing, y: standing.y - EYE_LOWER } : standing;
            // the top of a chest or a slab is lower, and beside it there may be nothing where one would click
            if (block.top !== 1 && !(side === 'up' && block.top >= 0.5 && block.top < 1)) continue;
            const middle = middleOf(ground);
            for (const [a, b] of [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]]) {
                const point = { x: middle.x + way[0] * 0.51, y: middle.y + way[1] * 0.51, z: middle.z + way[2] * 0.51 };
                if (side === 'up') point.y = ground[1] + block.top + 0.01;
                const across = ['x', 'y', 'z'].filter((_, i) => !way[i]);
                point[across[0]] += a;
                point[across[1]] += b;
                const before = (eye.x - point.x) * way[0] + (eye.y - point.y) * way[1] + (eye.z - point.z) * way[2];
                if (before < 0.15 || distance(point, eye) > REACH || !this.clear(eye, point, ground)) continue;
                // not along the edge of another block, where the crosshair ends up on that one
                if (across.some(axis => [-0.12, 0.12].some(off => !this.clear(eye, { ...point, [axis]: point[axis] + off }, ground)))) continue;
                // on top of a block it comes out as one means it, also a log. A chest one has to sneak for
                found.push({ ground, side, point, cost: (side === 'up' ? 0 : 0.4) + (needsSneak(block.name) ? 2 : 0) });
                break;
            }
        }
        return found;
    }

    /** Whether a body standing there would be in the way of a block. */
    static inBody({ x, y, z }, at) {
        return Math.abs(at[0] + 0.5 - x) < 0.5 + HALF && Math.abs(at[2] + 0.5 - z) < 0.5 + HALF && at[1] < y + TALL && at[1] + 1 > y + 0.01;
    }

    /** A player or an animal that was just seen in a place, or null. */
    creatureIn(at) {
        return this.memory.entities.find(({ type, x, y, z, height, seen_at }) => {
            if (type === 'item' || type === 'experience_orb' || type === 'arrow' || seen_at < Date.now() - CREATURE_MS) return false;
            const half = 0.5 + Math.max(HALF, Math.min(1, height * 0.4)) + 0.1;
            return Math.abs(at[0] + 0.5 - x) < half && Math.abs(at[2] + 0.5 - z) < half && at[1] < y + height && at[1] + 1 > y;
        }) ?? null;
    }

    /** The ways to place a block from a place to stand: standing, with a jump, or under one's own feet with a jump. */
    ways(at, stand, point) {
        if (this.bad.has(`${key(at)}|${key(stand)}`)) return [];
        const room = [2, 3].every(up => { const block = this.get([stand[0], stand[1] + up, stand[2]]); return up === 3 ? !block || isFree(block) : !!block && isFree(block); });
        if (key(at) === key(stand)) {
            const ground = [at[0], at[1] - 1, at[2]];
            const block = this.get(ground);
            if (!room || !block || block.top !== 1 || block.bottom !== 0 || needsSneak(block.name)) return [];
            return [{ at, ground, side: 'up', jump: 'under', point: { x: at[0] + 0.5, y: at[1], z: at[2] + 0.5 }, stand: [at[0], at[1] + 1, at[2]], cost: 6 }];
        }
        if (Filling.inBody(point, at)) return [];
        const standing = this.sides(at, { ...point, y: point.y + EYE }).map(side => ({ ...side, at, stand, jump: null }));
        if (standing.length || !room) return standing;
        // its top is over the eyes, but not in a jump
        const eye = { ...point, y: point.y + EYE + IN_JUMP };
        return this.sides(at, eye).filter(({ side, ground, point: on }) => side === 'up' && !needsSneak(this.get(ground).name) && flatDistance(on, eye) < 2.6 && flatDistance(on, eye) > 0.9)
            .map(side => ({ ...side, at, stand, jump: 'over', cost: side.cost + 2 }));
    }

    /** The best block to place next from where one stands, or null. */
    fromHere(cells, state) {
        const here = [Math.floor(state.x), Math.round(state.y), Math.floor(state.z)];
        const choices = cells.flatMap(at => this.ways(at, here, state).map(way => ({ ...way,
            // the far ones first, going back from them, and those near the last one
            cost: way.cost + turnTo(state, way.point) / 45 - distance(way.point, { ...state, y: state.eye }) * 0.5 })));
        choices.sort((a, b) => a.cost - b.cost);
        return choices.find(({ at, stand }) => this.hasWayOut(stand, at) && !this.creatureIn(at)) ?? null;
    }

    /** Where to stand for one of the cells, the easiest first: [{at: [x, y, z], point}]. */
    places(cells, state) {
        const here = [Math.floor(state.x), Math.round(state.y), Math.floor(state.z)];
        const found = [];
        for (const id of this.walkable(here).places) {
            const at = id.split(',').map(Number);
            if (this.stands.has(id) || id === key(here)) continue;
            const point = { x: at[0] + 0.5, y: at[1], z: at[2] + 0.5 };
            let good = 0;
            let least = Infinity;
            for (const cell of cells) {
                if (Math.abs(cell[0] - at[0]) > 4 || Math.abs(cell[2] - at[2]) > 4 || cell[1] > at[1] + 5 || cell[1] < at[1] - 4) continue;
                const way = this.ways(cell, at, point).find(({ stand }) => this.hasWayOut(stand, cell));
                if (!way) continue;
                least = Math.min(least, way.cost);
                if (++good >= 6) break;
            }
            if (!good) continue;
            const inside = cells.some(cell => key(cell) === id);
            found.push({ at, point, cost: distance(point, state) + (inside ? 3 : 0) + Math.abs(at[1] - state.y) - good * 0.4 + least });
        }
        return found.sort((a, b) => a.cost - b.cost);
    }

    // ---- doing it ----

    /** Has the block in the hotbar. @returns {Promise<Object | null>} the item, or null when there is none left. */
    async item() {
        const { ctx } = this;
        const find = async () => {
            const { items, selected } = await ctx.body.inventory();
            ctx.check();
            const all = items.filter(({ name, slot }) => name === this.name && slot < 36);
            return { all, ready: all.find(({ slot }) => slot === selected) ?? all.find(({ slot }) => slot < HOTBAR) };
        };
        let { all, ready } = await find();
        if (!ready && all.length) {
            const problem = await takeInHand(ctx, this.name);
            if (problem) throw new Error(problem);
            ({ ready } = await find());
        }
        return ready ?? null;
    }

    /** What has to be done in a place: 'place', 'dig' or null, when it is done or left. */
    task(at, clearing) {
        const block = this.get(at);
        if (this.left.has(key(at))) return null;
        if (block?.seen_at <= this.dug_at.get(key(at)) + SETTLED_MS) return clearing ? null : 'place';
        if (clearing) return block && !isAir(block) && !(block.liquid && block.top === undefined) ? 'dig' : null;
        if (!block) return 'place';
        if (block.name === this.name) return null;
        if (block.name === 'lava') {
            this.give_up(at, 'lava is there');
            return null;
        }
        if (isAir(block) || block.liquid && block.top === undefined) return 'place';
        if (mayDig(block)) return 'dig';
        this.give_up(at, `${block.name} is there already`);
        return null;
    }

    /** Looks at what is to be built and at the ground on the way there, once from each place. @returns whether it did. */
    async lookAround(cells, state) {
        const { ctx } = this;
        const here = key([Math.floor(state.x), Math.round(state.y), Math.floor(state.z)]);
        const looks = this.looks.get(here) ?? 0;
        if (looks >= 2) return false;
        this.looks.set(here, looks + 1);
        const nearest = cells.map(middleOf).sort((a, b) => distance(a, state) - distance(b, state))[0];
        if (looks === 0) await ctx.body.aimAt({ ...nearest, room: 0.5 });
        else await ctx.body.aimAlong(flatDistance(nearest, state) < 0.3 ? state.yaw : yawTo(state, nearest), 55);
        await settle(ctx);
        for (let i = 0; i < 4; i++) await ctx.nextState();
        return true;
    }

    /** Goes near what is left, when too little was seen from further away. Once for a layer. @returns whether it did. */
    async approach(cells, state) {
        const [[, y]] = cells;
        const nearest = cells.map(middleOf).sort((a, b) => flatDistance(a, state) - flatDistance(b, state))[0];
        if (this.approached === y || flatDistance(nearest, state) < 2.5) return false;
        this.approached = y;
        await travelTo(this.ctx, { name: 'the place', point: nearest }, 2, SEARCH);
        await this.ctx.body.hold([]);
        return true;
    }

    /** To go up with what it builds it has to know that there is room above it. One look for a layer. @returns whether it did. */
    async lookAbove(cells, state) {
        const [[, y]] = cells;
        if (this.looked_above === y) return false;
        const unseen = cells.flatMap(([x, , z]) => [1, 2].map(up => [x, y + up, z])).filter(at => !this.get(at)).map(middleOf)
            .sort((a, b) => distance(a, state) - distance(b, state));
        if (!unseen.length) return false;
        this.looked_above = y;
        await this.ctx.body.aimAt({ ...unseen[0], room: 0.5 });
        await settle(this.ctx);
        for (let i = 0; i < 4; i++) await this.ctx.nextState();
        return true;
    }

    failed(at, why, stand = null) {
        if (stand) this.bad.add(`${key(at)}|${key(stand)}`);
        const tries = (this.tries.get(key(at)) ?? 0) + 1;
        this.tries.set(key(at), tries);
        if (tries >= TRIES) this.give_up(at, why);
    }

    async goTo(place, closeness = 0.5) {
        const { ctx } = this;
        const problem = await travelTo(ctx, { name: 'a place to stand', point: place.point }, closeness, SEARCH);
        await ctx.body.hold([]);
        for (let i = 0; i < 6; i++) await ctx.nextState();
        if (problem) this.stands.set(key(place.at), problem);
        return problem;
    }

    /** Goes off a block that is to be dug, to the nearest place that is not to be built on, if there is one. */
    async stepOff(on, state) {
        const here = [Math.floor(state.x), Math.round(state.y), Math.floor(state.z)];
        const beside = () => [...this.walkable(here).places].map(id => id.split(',').map(Number))
            .filter(([x, y, z]) => Math.abs(y - here[1]) <= 1 && !this.inBox([x, y - 1, z]) && !this.stands.has(key([x, y, z])))
            .map(([x, y, z]) => ({ at: [x, y, z], away: Math.max(Math.abs(x - on[0]), Math.abs(z - on[2])), // all of the body has to be off it
                point: { x: x + 0.5 + Math.sign(x - on[0]) * 0.2, y, z: z + 0.5 + Math.sign(z - on[2]) * 0.2 } }))
            .filter(({ away }) => away === 1 || away === 2)
            .sort((a, b) => distance(a.point, state) - distance(b.point, state))[0];
        const place = beside() ?? (await this.lookAround([on], state) ? beside() : null);
        if (place) await this.goTo(place, 0.35);
    }

    /** Digs what is in a place, from where that can be done, and with it the others of these that are in reach. */
    async digAt(at, others = []) {
        const { ctx } = this;
        const block = this.get(at);
        let state = await ctx.nextState();
        const far = () => distance(middleOf(at), { ...state, y: state.eye }) > REACH;
        if (at[1] < state.y && Filling.inBody({ ...state, y: at[1] }, at)) { // it stands on it
            await this.stepOff(at, state);
            state = await ctx.nextState();
        }
        if (far()) {
            const problem = await travelTo(ctx, { name: block.name, point: middleOf(at), block: at }, Math.max(2.5, Math.abs(at[1] - state.y)), SEARCH);
            await ctx.body.hold([]);
            state = await ctx.nextState();
            if (far()) return this.give_up(at, problem ?? 'you cannot get within reach of it');
        }
        const inReach = (cell, now) => distance(middleOf(cell), { ...now, y: now.eye }) <= REACH && !(cell[1] < now.y && Filling.inBody({ ...now, y: cell[1] }, cell));
        let first = { at, name: block.name };
        try {
            await digAll(ctx, async (now) => {
                if (first) return [first];
                await ctx.nextState(); // what it uncovered is seen a tick later
                return others.filter(cell => inReach(cell, now) && this.task(cell, true)).map(cell => ({ at: cell, name: this.get(cell).name }));
            }, { any_tool: true, broke: (gone) => {
                first = null;
                this.dug_at.set(key(gone.at), Date.now());
                this.dug[gone.name] = (this.dug[gone.name] ?? 0) + 1;
            } });
        } catch (error) {
            if (!(error instanceof CannotDig)) throw error;
            return this.failed(error.block?.at ?? at, error.message);
        }
        for (let i = 0; i < 3; i++) await ctx.nextState();
    }

    /**
     * Whether to go up with what is built. From the ground the first block of the fourth layer is out of reach, and in a wide
     * box also the middle of the third.
     */
    climbs(y, cells) {
        const high = this.to[1] - this.from[1];
        if (y === this.from[1]) return false;
        if (this.to[0] - this.from[0] >= 2 && this.to[2] - this.from[2] >= 2) return high >= FROM_GROUND - 1;
        return high >= FROM_GROUND && (y < this.from[1] + FROM_GROUND || !cells.some(at => this.get(at)?.name === this.name));
    }

    /** Fills one layer. @returns {Promise<string | null>} why it cannot go on at all, or null. */
    async fill(y) {
        const { ctx } = this;
        const cells = this.layer(y);
        let waited = 0;
        for (;;) {
            const state = await ctx.nextState();
            const todo = cells.map(at => ({ at, task: this.task(at, false) })).filter(({ task }) => task);
            if (!todo.length) return null;
            const to_dig = todo.filter(({ task }) => task === 'dig').map(({ at }) => at).sort((a, b) => distance(middleOf(a), state) - distance(middleOf(b), state));
            if (to_dig.length) {
                await this.digAt(to_dig[0], to_dig);
                continue;
            }
            const item = await this.item();
            if (!item) return `you have no ${this.name} left`;
            const open = todo.map(({ at }) => at).filter(at => !this.creatureIn(at));
            if (!open.length) { // players and animals move on
                if (waited++ < WAIT_FOR_CREATURE) continue;
                for (const { at } of todo) {
                    const guest = this.creatureIn(at);
                    this.give_up(at, `${guest?.player ?? guest?.type ?? 'something'} is in the way`);
                }
                return null;
            }
            const climbs = !this.cannot_climb && this.climbs(y, cells);
            const up = climbs && !this.isOnBox(state) && this.places(open, state).find(({ at }) => this.inBox([at[0], at[1] - 1, at[2]]));
            if (up) {
                if (await this.goTo(up)) this.cannot_climb = true;
                continue;
            }
            const next = this.fromHere(open, state);
            if (climbs && (!next || !this.isOnBox(state)) && await this.lookAbove(open, state)) continue;
            if (next) {
                const from_here = [Math.floor(state.x), Math.round(state.y), Math.floor(state.z)];
                const { problem } = next.jump ? await placeInJump(ctx, item, next)
                    : await placeAgainst(ctx, item, next.ground, next.side, next.at, { point: next.point, quick: true });
                if (problem) this.failed(next.at, problem, from_here);
                else this.placed++;
                continue;
            }
            const places = this.places(open, state);
            const place = climbs && places.find(({ at }) => this.inBox([at[0], at[1] - 1, at[2]])) || places[0];
            if (place) {
                await this.goTo(place);
                continue;
            }
            if (await this.lookAround(open, state) || await this.approach(open, state)) continue;
            for (const at of open) this.give_up(at, 'you cannot reach it from where you can stand, or there is nothing to place it against');
            return null;
        }
    }

    async clear_layer(y) {
        const cells = this.layer(y);
        for (;;) {
            const state = await this.ctx.nextState();
            // not from under its own feet while there is anything else
            const low = (at) => Math.floor(state.x) === at[0] && Math.floor(state.z) === at[2] && at[1] < state.y ? 50 : 0;
            const next = cells.filter(at => this.task(at, true)).sort((a, b) => low(a) + distance(middleOf(a), state) - low(b) - distance(middleOf(b), state))[0];
            if (!next) return;
            await this.digAt(next, cells);
        }
    }

    /** Counts what stands there now, and forgets what was given up on and is done all the same. */
    check() {
        let done = 0;
        for (let y = this.from[1]; y <= this.to[1]; y++) for (const at of this.layer(y)) {
            if (this.get(at)?.name !== this.name) continue;
            done++;
            this.left.delete(key(at));
        }
        return done;
    }

    problems() {
        const by_why = new Map();
        for (const { at, why } of this.left.values()) by_why.set(why, [...by_why.get(why) ?? [], at]);
        return [...by_why].map(([why, all]) => ` ${all.length} not done, because ${why}: ${all.slice(0, 8).map(placeText).join(' ')}${all.length > 8 ? ' and more' : ''}.`).join('');
    }

    dugText() {
        const list = Object.entries(this.dug).map(([name, count]) => `${count} ${name}`).join(', ');
        return list ? ` You dug ${list}.` : '';
    }
}

/** Task: fill a box with one block type, or clear it with "air". Params: type, x1, y1, z1, x2, y2, z2. */
export async function fillBlocks(ctx, { type, x1, y1, z1, x2, y2, z2 }) {
    const name = plain(type).split('[')[0];
    const [from, to] = [Math.min, Math.max].map(pick => [pick(x1, x2), pick(y1, y2), pick(z1, z2)].map(Math.floor));
    const volume = from.reduce((product, low, i) => product * (to[i] - low + 1), 1);
    if (volume > MOST) return ctx.fail(`${volume} blocks are too many to do by hand, the limit is ${MOST}. Take a smaller box.`);
    const { gamemode } = await ctx.nextState();
    if (gamemode === 'spectator' || gamemode === 'adventure') return ctx.fail(`You cannot build in ${gamemode} mode.`);
    const run = new Filling(ctx, name, from, to);
    const middle = { x: (from[0] + to[0] + 1) / 2, y: from[1], z: (from[2] + to[2] + 1) / 2 };
    const clearing = name === 'air';
    if (!clearing) {
        const { items } = await ctx.body.inventory();
        ctx.check();
        const item = items.find(other => other.name === name);
        if (!item) return ctx.fail(`You have no ${name}.`);
        if (!item.block) return ctx.fail(`${name} is no block that you can place.`);
    }
    // what is there has to be seen first
    const state = await ctx.nextState();
    if (distance(middle, state) > Math.max(6, Math.hypot(to[0] - from[0], to[2] - from[2]))) {
        const problem = await travelTo(ctx, { name: 'the place', point: middle }, 4 + Math.hypot(to[0] - from[0], to[2] - from[2]) / 2);
        await ctx.body.hold([]);
        if (problem) return ctx.fail(`You could not get there: ${problem}.`);
    }
    let why = null;
    if (clearing) {
        for (let y = to[1]; y >= from[1]; y--) await run.clear_layer(y);
        const text = `You cleared the box.${run.dugText() || ' There was nothing in it that you saw.'}${run.problems()}`;
        return run.left.size ? ctx.fail(text.replace('You cleared the box.', 'You did not clear all of the box.')) : ctx.log(text);
    }
    const before = (await itemCounts(ctx))[name] ?? 0;
    const already = run.check();
    for (let y = from[1]; y <= to[1] && !why; y++) why = await run.fill(y);
    for (let i = 0; i < 5; i++) await ctx.nextState();
    const done = run.check();
    const used = gamemode === 'creative' ? run.placed : before - ((await itemCounts(ctx))[name] ?? 0);
    const text = `${done} of ${volume} blocks are ${name} now: you placed ${used}${already ? `, and ${already} were there before` : ''}.${run.dugText()}`;
    if (done === volume) ctx.log(text);
    else ctx.fail(`${text}${why ? ` You stopped, because ${why}.` : ''}${run.problems()}`);
}
