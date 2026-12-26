import { DIRECTIONS, HURTS } from '../path/blocks.js';
import { isOutside } from '../outside.js';
import { HOTBAR, aim, placeText, wholeOf } from './hands.js';
import { distance, flatDistance, settle, yawTo } from './look.js';
import { CannotDig, FALLS, SOFT, digAll, isUnderSand } from './mine.js';
import { pitText } from './pit.js';
import { placeAgainst } from './place_block.js';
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
const FALLING = 18; // states until sand has come down three blocks
const MOST_AGAIN = 2; // times that a block which does not fall is dug in one place. A server can put it back
const HANGS_WITHIN = 5; // blocks over the feet
const COMES_MS = 500; // from the block under it breaking until sand is on its way
const LANDS = 20; // states until one who is just stepping down stands
const PLUGS = 2;
const MOST_TRIES = 2;
const CLEAR_OF_LAVA = 5; // blocks from where it can come down
const MOST_LEVEL = 3; // steps in a row that have to be dug
const MOST_WALKED = 32; // and that are open already
const MOST_STEPS = 400;
const BACK_OFF = 6; // steps back from lava
const FRESH_MS = 60000; // stone by hand takes 8 seconds a block
// what a hole can be closed with, and is found everywhere
const FILLS = /^(cobblestone|cobbled_deepslate|dirt|stone|deepslate|netherrack|andesite|diorite|granite|tuff)$/;
const TORCH = /^(soul_|copper_)?torch$/;

// what lies in the ground by itself. Anything else can be part of what somebody built
const NATURAL = new RegExp('^(stone|granite|diorite|andesite|deepslate|tuff|calcite|cinnabar|sulfur|dirt|coarse_dirt|rooted_dirt|grass_block|podzol|mycelium|mud|clay|' +
    '(red_)?sand|suspicious_(sand|gravel)|gravel|(red_)?sandstone|((white|orange|yellow|brown|red|light_gray)_)?terracotta|snow|snow_block|(packed_|blue_)?ice|' +
    '(pale_)?moss_block|(pale_)?moss_carpet|.*_ore|raw_(iron|copper)_block|amethyst_block|dripstone_block|(smooth_)?basalt|blackstone|netherrack|(crimson|warped)_nylium|' +
    'soul_sand|soul_soil|magma_block|end_stone|obsidian|sculk|sculk_vein|infested_(stone|deepslate)|muddy_mangrove_roots|mangrove_roots|bedrock)$');

// what breaks and drops when the block it is on, hangs from or leans on is gone
const STANDS = /torch$|rail$|_door$|carpet$|^redstone_wire$|^(repeater|comparator|cake|bell|lever|flower_pot|scaffolding)$|^potted_|_pressure_plate$|_sign$|_banner$|lantern$|candle$|_button$|_sapling$|^(wheat|carrots|potatoes|beetroots|nether_wart|farmland)$/;
const HANGS = /_hanging_sign$|lantern$|^(bell|lever)$|_button$/;
const LEANS = /wall_torch$|_wall_sign$|_wall_banner$|_wall_fan$|^(ladder|lever|bell|tripwire_hook|cocoa)$|_button$/;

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

/** Why a step cannot be dug. */
class Blocked extends Error {
    /** @param {boolean} [final] - no other direction should be tried either. */
    constructor(message, final = false) {
        super(message);
        this.final = final;
        this.stuck = false; // something is in the way to a place that was open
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
        this.returned = new Map(); // how often a place was filled again while it walked there, by key
        this.was = new Map(); // what was dug there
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
        let state = await this.ctx.nextState();
        // the task before may have ended in deep water with jump held, and on land one hops on with that
        if (!state.in_water) await this.ctx.body.hold([]);
        for (let i = 0, still = 0; i < LANDS && still < 2 && !state.in_water; i++) {
            const before = state;
            state = await this.ctx.nextState();
            still = state.on_ground && distance(before, state) < 0.02 ? still + 1 : 0;
        }
        if (state.gamemode === 'spectator' || state.gamemode === 'adventure') return `You cannot dig in ${state.gamemode} mode.`;
        if (state.in_water) return 'You are in water, which would run into what you dig. Get on dry ground first.';
        if (!state.on_ground) return 'You are not standing on the ground.';
        if (state.gamemode === 'creative') this.any_tool = true;
        await this.freeHead();
        try {
            this.at = await this.standsOn(state);
            await this.walk(this.at);
        } catch (error) {
            if (!(error instanceof Blocked)) throw error;
            return `You cannot begin here: ${error.message}.`;
        }
        this.began = this.at;
        this.trail.push(this.at);
        return null;
    }

    /** The place it stands in. At an edge the middle of the body is over the hole beside the block that carries it. */
    async standsOn({ x, y, z }) {
        const feet = Math.round(y); // a slab or a path is a little lower than a whole block
        const over = (v) => [...new Set([Math.floor(v), Math.floor(v - 0.3), Math.floor(v + 0.3)])];
        const places = over(x).flatMap(px => over(z).map(pz => [px, feet, pz]));
        if (places.length === 1) return places[0];
        places.sort((a, b) => Math.hypot(a[0] + 0.5 - x, a[2] + 0.5 - z) - Math.hypot(b[0] + 0.5 - x, b[2] + 0.5 - z));
        const under = (at) => [at[0], feet - 1, at[2]];
        const open = places.filter(at => {
            const inside = this.memory.get(...at);
            return !inside || isFree(inside) || !(inside.top >= 1); // else a wall it leans on
        });
        const known = open.find(at => this.memory.get(...under(at)) && carries(this.memory.get(...under(at))));
        if (known) return known;
        // something carries it. What it remembers can be from before the ground was made
        for (const at of open) {
            try {
                if (carries(await this.see(under(at)))) return at;
            } catch (error) {
                if (!(error instanceof Blocked)) throw error;
            }
        }
        throw new Blocked('nothing firm is under you');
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
        this.opened = { cell: at, liquid: found };
        throw new Blocked(`${found.name === 'lava' ? 'lava' : 'water'} at ${placeText([found.x, found.y, found.z])}`, true);
    }

    /** What is wrong with a step in a direction by what is known already, or null. */
    objection(kind, direction) {
        const { open, floor } = STEPS[kind];
        const hangs = this.hangsOver();
        if (hangs) return `${hangs.name} at ${placeText([hangs.x, hangs.y, hangs.z])}, which would come down on you`;
        for (const up of open) {
            const at = this.column(direction, up);
            const liquid = this.liquidAt(at);
            // one that broke on the way there has let it in already
            if (liquid && (this.ahead?.has(at.join()) || this.dug_at?.has(at.join()))) this.checkLiquid(at);
            if (liquid) return `${liquid.name} at ${placeText([liquid.x, liquid.y, liquid.z])}`;
            const block = this.memory.get(...at);
            if (block && !isFree(block) && !this.mayDig(block)) return this.notMine(block, at);
            const held = block && !isFree(block) && this.heldBy(at);
            if (held) return this.holds(block, at, held);
        }
        const at = this.column(direction, floor);
        const ground = this.memory.get(...at);
        return ground && !carries(ground) ? this.noGround(ground, at, kind) : null;
    }

    /** Sand or gravel over the own head, with nothing under it. It comes down when what is beside it is dug, or falls. */
    hangsOver() {
        const [x, y, z] = this.at;
        // what was seen there before something under it was dug has come down since
        const dug = Math.max(...[0, 1, 2].map(up => this.dug_at?.get([x, y + up, z].join()) ?? -Infinity));
        for (let up = 2; up <= HANGS_WITHIN; up++) {
            const block = this.memory.get(x, y + up, z);
            if (!block) return null;
            if (isFree(block)) continue;
            if (!FALLS.test(block.name)) return null;
            if (block.seen_at > dug + COMES_MS) return block;
        }
        return null;
    }

    /** Waits for what hangs over the head: what was seen up there can be on its way down, or down already. */
    async letFall() {
        for (let i = 0; i < FALLING && this.hangsOver(); i++) await this.ctx.nextState();
        const hangs = this.hangsOver();
        if (!hangs) return;
        const at = [hangs.x, hangs.y, hangs.z];
        await aim(this.ctx, wholeOf(at)); // it is remembered as it was, until one looks
        await this.ctx.nextState();
    }

    /** What was seen that would break with a block, or null. */
    heldBy([x, y, z]) {
        const above = this.memory.get(x, y + 1, z);
        if (above && !NATURAL.test(above.name) && (STANDS.test(above.name) && !/wall_/.test(above.name) || FALLS.test(above.name))) return above;
        const below = this.memory.get(x, y - 1, z);
        if (below && HANGS.test(below.name)) return below;
        for (const [way, [dx, dz]] of DIRECTIONS.entries()) {
            const beside = this.memory.get(x + dx, y, z + dz);
            // it looks away from what it is on
            if (beside && LEANS.test(beside.name) && (!beside.facing || beside.facing === SIDES[way])) return beside;
        }
        return null;
    }

    holds({ name }, at, held) {
        return `${name} at ${placeText(at)}, which holds ${held.name}`;
    }

    mayDig({ name }) {
        return NATURAL.test(name) || SOFT.test(name);
    }

    notMine({ name }, at) {
        return HURTS.has(name) ? `${name} at ${placeText(at)}` : `${name} at ${placeText(at)}, which somebody may have built`;
    }

    noGround(block, [x, y, z], kind) {
        if (!isFree(block)) return `${block.name} at ${placeText([x, y, z])}`;
        if (kind === 'up') return 'there being no wall near you that a stair could go up in';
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

    /** Whether a place that was seen once can be seen from here. */
    async shows(at) {
        if (!this.memory.get(...at)) return false;
        try {
            return !!await this.see(at);
        } catch (error) {
            if (error instanceof Blocked) return false;
            throw error;
        }
    }

    /** What is at a place, for which it looks there if need be. */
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
            if (!this.mayDig(block)) throw new Blocked(this.notMine(block, at));
            const held = this.heldBy(at);
            if (held) throw new Blocked(this.holds(block, at, held));
            blocks.push({ at, name: block.name });
        }
        return blocks;
    }

    /** Opens all places of a step, with the button down until they are, and also while sand or gravel comes down. */
    async openAll(cells, tries = 0) {
        const { ctx } = this;
        let falls = 0; // states until nothing more can have come down
        let fell = 0;
        const times = new Map(); // that each place was dug, when nothing fell into it
        const ask = async () => {
            for (;;) {
                if (this.isBuried(ctx.body.state)) await this.freeHead();
                const blocks = await this.left(cells);
                // for sand there is another limit. It can have hidden the block that was taken for dug
                for (const { at, name } of blocks) if (!FALLS.test(name) && (times.get(at.join()) ?? 0) >= MOST_AGAIN) this.comesBack(at, name);
                if (blocks.length || falls <= 0) return blocks;
                falls--;
                await ctx.nextState();
            }
        };
        let last = null;
        const highest = Math.max(...cells.map(at => at[1])) + 1;
        const free = (at) => !!this.memory.get(...at) && isFree(this.memory.get(...at));
        const empty = new Set([...cells, [cells[0][0], highest, cells[0][2]]].filter(free).map(at => at.join()));
        /** Whether sand may be coming down on a place that was dug. While it is on its way, nothing shows where it lay. */
        const mayFall = ([x, y, z]) => {
            empty.add([x, y, z].join());
            let may = false;
            for (let up = y + 1; up <= highest; up++) {
                const block = this.memory.get(x, up, z);
                if (block && !isFree(block)) return FALLS.test(block.name);
                if (empty.has([x, up, z].join())) continue;
                empty.add([x, up, z].join());
                may = true;
            }
            return may;
        };
        try {
            await digAll(ctx, async () => {
                if (last) {
                    // what lay on it or behind it was perhaps not in view before
                    for (let i = 0; i < 2; i++) await ctx.nextState();
                    this.checkLiquid(last.at);
                    const may_fall = mayFall(last.at);
                    const down = FALLS.test(last.name) || last.hidden;
                    if (down && ++fell > MOST_FALLING) throw new Blocked(`more and more comes down at ${placeText(cells[0])}`);
                    if (!down) times.set(last.at.join(), (times.get(last.at.join()) ?? 0) + 1);
                    falls = down || may_fall ? FALLING : falls - 2;
                    last = null;
                }
                return ask();
            }, { any_tool: this.any_tool, hold_on: true, broke: block => {
                last = block;
                this.ahead.set(block.at.join(), block.name);
                this.count(block.at);
                this.with_tool = block.name;
            }, fell: block => { last = { ...block, hidden: isUnderSand(this.memory, block.at) }; } });
        } catch (error) {
            // sand that came down a moment ago hides it: that goes first
            if (error instanceof CannotDig && !FALLS.test(error.block.name) && tries < MOST_TRIES) {
                for (let i = 0; i < 2; i++) await ctx.nextState(); // it may have landed just now, and not be known yet
                if (isUnderSand(this.memory, error.block.at)) return this.openAll(cells, tries + 1);
            }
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
        if (!this.was.has(key) || FALLS.test(name)) this.dug[name] = (this.dug[name] ?? 0) + 1;
        this.was.set(key, name);
        this.dug_at.set(key, Date.now());
    }

    comesBack(at, name) {
        // others that were dug with it come back too, seen or not
        for (const [key, { x, z }] of [...this.was.keys()].map(key => [key, { x: Number(key.split(',')[0]), z: Number(key.split(',')[2]) }])) {
            if (x !== at[0] || z !== at[2]) continue;
            this.dug[this.was.get(key)]--;
            this.was.delete(key);
        }
        throw new Blocked(`${name} at ${placeText(at)}, which comes back when you dig it. The place may be protected`, true);
    }

    /** Whether a block that was dug is there again, which a server does that does not let the player dig. */
    isBack(at) {
        const block = this.memory.get(...at);
        return !!block && !FALLS.test(block.name) && block.name === this.was.get(at.join()) && block.seen_at > this.dug_at.get(at.join());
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
     * @param {boolean} [careful] - stops when lava or water shows beside the way.
     */
    async walk(to, dig = null, careful = true) {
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
        let { disturbed } = ctx;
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
                if (ctx.disturbed !== disturbed) held = '?'; // a reflex came in between, and no key is held now
                ({ disturbed } = ctx);
                if (this.fellInto([to, [to[0], to[1] + 1, to[2]]]) || this.isBuried(state)) break;
                // what breaks on the way can have lava behind it
                if (careful) for (const at of [...dig ?? [], to, [to[0], to[1] + 1, to[2]]]) this.checkLiquid(at);
            }
        } finally {
            if (held && body.has_control) await body.hold(there && dig ? ['attack'] : [], dig ?? undefined);
        }
        const back = [0, 1, 2].map(up => [to[0], to[1] + up, to[2]]).find(at => this.isBack(at));
        if (back) {
            const times = (this.returned.get(back.join()) ?? 0) + 1;
            this.returned.set(back.join(), times);
            if (times >= MOST_AGAIN) this.comesBack(back, this.was.get(back.join()));
            throw Object.assign(new Blocked(`${this.was.get(back.join())} at ${placeText(back)} is in the way`, true), { stuck: true, back: true });
        }
        if (!there) throw Object.assign(new Blocked(`you could not step to ${placeText(to)}`, true), { stuck: true });
    }

    /** Whether sand or gravel lies in one of these places. */
    fellInto(cells) {
        return cells.some(at => FALLS.test(this.memory.get(...at)?.name));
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
            .filter(({ block }) => block?.top === 1 && block.bottom === 0 && this.mayDig(block) && !FALLS.test(block.name))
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
            let ground = await this.see(under);
            if (FALLS.test(ground.name)) {
                // what lay on it was dug, and with a hole below it goes down a moment later
                for (let i = 0; i < FALLING; i++) await this.ctx.nextState();
                ground = await this.see(under);
                const below = this.memory.get(under[0], under[1] - 1, under[2]);
                if (below && isFree(below)) throw new Blocked(`${ground.name} at ${placeText(under)}, which has nothing under it`, kind === 'down');
            }
            this.checkLiquid(under);
            // below is a hole into something that one does not jump into, also when another direction would do
            if (!carries(ground)) throw new Blocked(this.noGround(ground, under, kind), kind === 'down');
        };
        // it shows before anything is dug, but for a level step out of a hole
        if (kind === 'up' || kind === 'level' && await this.shows(under)) await checkGround();
        await this.openAll(cells);
        await checkGround();
        await this.light(direction, rise + 1);
        // what is over it may be sand that comes down a moment later
        const over = this.column(direction, Math.max(...open) + 1);
        if (!this.memory.get(...over)) for (let n = FALLING; n > 0; n--) await this.ctx.nextState();
        await this.openAll(cells);
        const next = this.column(direction, rise);
        try {
            for (let tries = 0; ; tries++) {
                const ahead = more ? this.aheadOf(kind, direction, next) : null;
                for (const at of ahead ?? []) this.ahead.set(at.join(), this.memory.get(...at).name);
                try {
                    await this.walk(next, ahead);
                    break;
                } catch (error) {
                    // on a busy server sand can come down later than one waits for it, and what one dug can show up again once
                    if (!error.stuck || tries >= MOST_TRIES || !error.back && !this.fellInto(cells) && !this.isBuried(this.ctx.body.state)) throw error;
                    await this.letGo();
                }
                await this.openAll(cells);
            }
        } finally {
            // it can stop on the way, and be there already
            const { x, z } = this.ctx.body.state;
            if (Math.floor(x) === next[0] && Math.floor(z) === next[2]) {
                this.at = next;
                this.direction = direction;
                this.trail.push(next);
            }
        }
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

    /** Why it has to stop when lava or water shows against something that it opened, or null. */
    async letIn() {
        for (let i = 0; i < 2; i++) await this.ctx.nextState(); // what was opened last is seen a little later
        for (const key of [...this.dug_at.keys(), ...this.ahead.keys()]) {
            const at = key.split(',').map(Number);
            const block = this.memory.get(...at);
            const liquid = block && isFree(block) && this.liquidAt(at);
            if (!liquid) continue;
            this.opened = { cell: at, liquid };
            return `${liquid.name} at ${placeText([liquid.x, liquid.y, liquid.z])}`;
        }
        return null;
    }

    /** A step in the first direction that works. @returns {Promise<string | null>} why there is none, or null. */
    async advance(kind, more = true) {
        const { yaw } = await this.ctx.nextState();
        await this.letFall();
        if (this.isBuried(this.ctx.body.state)) await this.freeHead();
        let why = null;
        for (const way of this.ways(yaw)) {
            let known;
            try {
                known = this.objection(kind, way);
            } catch (error) {
                if (!(error instanceof Blocked)) throw error;
                this.ended = true;
                return error.message;
            }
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
                await this.freeHead();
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

    /** Whether sand or gravel is in the own face, where nothing else can be seen and one chokes. */
    isBuried({ x, y, z, target }) {
        return FALLS.test(target?.name) && target.block?.join() === [Math.floor(x), Math.floor(y + 1.62), Math.floor(z)].join();
    }

    /** Digs sand or gravel out of the own face, which comes down when what is beside it is dug. */
    async freeHead() {
        const { ctx } = this;
        const { body } = ctx;
        for (let i = 0; i < MOST_FALLING * 20; i++) {
            const state = await ctx.nextState();
            const inside = this.isBuried(state);
            if (!inside && this.freeing && i - this.freeing < FALLING) continue; // more may be on its way
            if (!inside) break;
            this.freeing = i || 1;
            await body.hold(['attack'], state.target.block);
        }
        if (this.freeing) await this.letGo();
        this.freeing = 0;
    }

    /** Fills the hole through which lava or water comes, with something from the hotbar. @returns the name of it, or null. */
    async plug() {
        const { ctx } = this;
        // where it runs already is where it comes in, the highest first
        const runs = [...this.dug_at.keys(), ...this.ahead.keys()].map(key => key.split(',').map(Number))
            .filter(at => this.memory.get(...at)?.liquid || this.memory.get(...at)?.name === 'lava').sort((a, b) => b[1] - a[1]);
        const cell = runs[0] ?? this.opened.cell;
        const [x, y, z] = cell;
        const mine = [this.at, [this.at[0], this.at[1] + 1, this.at[2]]].some(at => at.join() === cell.join());
        const now = this.memory.get(...cell);
        if (mine || !now || now.top !== undefined) return null;
        const { items } = await ctx.body.inventory();
        ctx.check();
        const filler = items.find(({ slot, name }) => slot < HOTBAR && FILLS.test(name));
        if (!filler) return null;
        // nothing can be placed where a part of the body is
        const { x: px, z: pz } = await ctx.nextState();
        if (Math.abs(x + 0.5 - px) < 0.85 && Math.abs(z + 0.5 - pz) < 0.85) {
            try {
                await this.walk(this.at, null, false);
            } catch (error) {
                if (error instanceof Blocked) return null;
                throw error;
            }
        }
        let tries = 0; // it has no time for many
        const sides = [['up', [0, -1, 0]], ['west', [1, 0, 0]], ['east', [-1, 0, 0]], ['north', [0, 0, 1]], ['south', [0, 0, -1]], ['down', [0, 1, 0]]];
        for (const [side, [dx, dy, dz]] of sides) {
            const block = this.memory.get(x + dx, y + dy, z + dz);
            if (!block || block.top !== 1 || !NATURAL.test(block.name)) continue;
            if ((await ctx.body.partOf([block.x, block.y, block.z], side)).x === undefined) continue;
            ctx.check();
            const { placed } = await placeAgainst(ctx, filler, [block.x, block.y, block.z], side, cell);
            if (placed) return placed;
            if (++tries >= MOST_TRIES) break;
        }
        return null;
    }

    /**
     * After lava or water was let in: closes the hole, and when that cannot be goes to where it does not come.
     * @returns {Promise<string>} what it did and how things are, to tell.
     */
    async getSafe() {
        const { ctx } = this;
        const closed = {};
        // it does not follow up a stair, and to get out is quicker than to close the hole. Down one it does
        const up = this.at[1] < this.began[1];
        for (let i = 0; i < PLUGS && !up; i++) {
            const { liquid } = this.opened;
            const name = await this.plug();
            if (!name) break;
            closed[name] = (closed[name] ?? 0) + 1;
            this.opened = null;
            // it can come through another hole as well
            for (const key of this.dug_at.keys()) {
                const at = key.split(',').map(Number);
                const block = this.memory.get(...at);
                if (block && isFree(block) && this.liquidAt(at)) this.opened = { cell: at, liquid: this.liquidAt(at) };
            }
            if (!this.opened) return ` You closed the hole to the ${liquid.name} with ${Object.entries(closed).map(([block, count]) => `${count} ${block}`).join(', ')}.`;
        }
        const { liquid } = this.opened;
        const before = await ctx.nextState();
        await this.away(liquid);
        const state = await ctx.nextState();
        const [x, y, z] = [Math.floor(state.x), Math.floor(state.y + 0.01), Math.floor(state.z)];
        if ([0, 1].some(up => this.memory.get(x, y + up, z)?.name === 'lava')) return ' YOU ARE STANDING IN LAVA. Get out of it at once.';
        if (state.y > before.y + 0.5 && state.y > liquid.y) return ' You went back up from it.';
        const far = Math.min(...this.trail.map(([tx, , tz]) => Math.hypot(tx + 0.5 - state.x, tz + 0.5 - state.z)));
        return far >= CLEAR_OF_LAVA ? ` You went away from it, for the ${liquid.name} can come down the stair.`
            : ` The ${liquid.name} can come to where you are, so go somewhere else or close the hole.`;
    }

    /** Away from what may run in: up the stair again, or out of its foot. */
    async away(liquid) {
        const { ctx } = this;
        const down = this.at[1] < this.began[1];
        const back = this.trail.slice(down ? -1 - BACK_OFF : 0, -1).reverse();
        const [x, y, z] = back.at(-1) ?? this.at;
        if (back.length && !await travelTo(ctx, { name: 'the stair', point: { x: x + 0.5, y, z: z + 0.5 } }, 0.7, SEARCH)) {
            this.at = [x, y, z];
        } else {
            // no way is found once lava stands in it, but step by step one gets out
            try {
                for (const at of back) {
                    await this.walk(at, null, false);
                    this.at = at;
                }
            } catch (error) {
                if (!(error instanceof Blocked)) throw error;
            }
        }
        await this.letGo();
        if (down && back.length && this.at[1] > liquid.y) return;
        // the furthest place around that is known, for it flows only a few blocks where the ground is level
        const state = await ctx.nextState();
        const from = (place) => Math.min(...this.trail.map(([x, , z]) => Math.hypot(x + 0.5 - place.x, z + 0.5 - place.z)), Math.hypot(liquid.x + 0.5 - place.x, liquid.z + 0.5 - place.z));
        const places = standing(this.memory, this.at).filter(place => place.y > liquid.y || from(place) >= CLEAR_OF_LAVA)
            .sort((a, b) => distance(a, state) - distance(b, state));
        for (const place of places.slice(0, 3)) if (!await travelTo(ctx, { name: 'a place away from it', point: place }, 1, SEARCH)) break;
        await this.letGo();
    }

    /** What it did to the world, in words. */
    done() {
        for (const [key, name] of this.was) if (this.isBack(key.split(',').map(Number))) this.dug[name]--;
        for (const key of [...this.ahead.keys()]) {
            const at = key.split(',').map(Number);
            const block = this.memory.get(...at);
            if (block && isFree(block)) this.count(at);
        }
        const list = Object.entries(this.dug).filter(([, count]) => count > 0).map(([name, count]) => `${count} ${name}`).join(', ');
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
    try {
        while (!why && top[1] - stair.at[1] < blocks) why = await stair.advance('down', top[1] - stair.at[1] < blocks - 1);
    } finally {
        ctx.left({ distance: Math.max(1, blocks - (top[1] - stair.at[1])) }); // or /bot resume digs all of it again
    }
    await stair.letGo();
    if (!why) why = await stair.letIn();
    const down = top[1] - stair.at[1];
    const safe = stair.opened ? await stair.getSafe() : '';
    const fell = ctx.body.state.y < stair.at[1] - 1;
    const way = down ? ` The stair begins at ${placeText(top)}${safe || fell ? '' : ', and you can walk back up'}.` : '';
    if (why) ctx.fail(`You stopped ${blocksText(down)} down, because of ${why}.${safe} You are at ${await here(ctx)}.${way} ${stair.done()}`);
    else ctx.log(`You are ${blocksText(down)} further down, at ${await here(ctx)}.${way} ${stair.done()}`);
}

/** Places seen nearby that one can stand on. */
function standing(memory, [cx, cy, cz]) {
    const found = [];
    for (let x = cx - WALLS_WITHIN; x <= cx + WALLS_WITHIN; x++) for (let z = cz - WALLS_WITHIN; z <= cz + WALLS_WITHIN; z++) for (let y = cy - 3; y <= cy + 6; y++) {
        const ground = memory.get(x, y - 1, z);
        if (ground && carries(ground) && [0, 1].every(up => { const block = memory.get(x, y + up, z); return block && isFree(block); })) found.push({ x: x + 0.5, y, z: z + 0.5 });
    }
    return found;
}

/** Places seen nearby to stand on, from which a stair can go up into a wall, the nearest first. */
function walls(stair, state) {
    const { memory } = stair;
    const found = standing(memory, stair.at).filter(place => {
        const at = [Math.floor(place.x), place.y, Math.floor(place.z)];
        const over = memory.get(at[0], at[1] + 2, at[2]);
        if (!over || !isFree(over)) return false;
        const from = Object.assign(Object.create(Stair.prototype), { memory, at });
        return [0, 1, 2, 3].some(way => {
            const next = memory.get(...from.column(way, 0));
            const face = memory.get(...from.column(way, 1)); // else it is only a step up
            return next && carries(next) && face && !isFree(face) && !from.objection('up', way);
        });
    });
    return found.sort((a, b) => distance(a, state) - distance(b, state));
}

/** Task: get up into the open, by the way that is known or else by digging. */
export async function goToSurface(ctx) {
    const { body } = ctx;
    let state = await ctx.nextState();
    if (state.sky === undefined) return ctx.fail('The mod in the client is too old for this. The owner has to update it.');
    if (/nether|the_end/.test(state.dimension)) return ctx.fail(`There is no surface to go to in ${state.dimension}.`);
    const inPit = () => pitText(ctx, ({ name }) => NATURAL.test(name));
    /** That it is out in the open, and what it does not help with. */
    const open = async () => {
        const pit = await inPit();
        return `in the open, at ${await here(ctx)}.${pit ? ` But that is ${pit}` : ''}`;
    };
    if (isOutside(state, body.memory)) {
        const pit = await inPit();
        if (pit) return ctx.fail(`You are under the open sky already, at ${await here(ctx)}, but ${pit}`);
        return ctx.log(`You are in the open already, at ${await here(ctx)}.`);
    }

    const stair = new Stair(ctx, true);
    await stair.freeHead(); // with sand in the face it chokes while it looks for a way
    const known = body.way_out.from(state);
    let why_not = '';
    if (known && distance(known, state) < KNOWN_WAY) {
        const problem = await travelTo(ctx, { name: 'the way out', point: known }, 1, SEARCH_OUT);
        await body.hold([]);
        state = await ctx.nextState();
        if (!problem || isOutside(state, body.memory)) return ctx.log(`You went back out the way you know and are ${await open()}`);
        why_not = ` The way you came in by did not work: ${problem}.`;
    }

    const cannot = await stair.start();
    if (cannot) return ctx.fail(cannot + why_not);
    const tried = [];
    let level = 0;
    let walked = 0;
    let why = null;
    for (let steps = 0; steps < MOST_STEPS && !why && !isOutside(await ctx.nextState(), body.memory); steps++) {
        // to jump up there has to be room over the head
        await stair.freeHead();
        const over = await stair.see([stair.at[0], stair.at[1] + 2, stair.at[2]]).catch(error => {
            if (!(error instanceof Blocked)) throw error;
            why = error.message;
        });
        if (!over) break;
        const problem = isFree(over) ? await stair.advance('up') : 'a low roof';
        if (!problem) {
            level = walked = 0;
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
        const had = stair.was.size;
        const blocked = level >= MOST_LEVEL || walked >= MOST_WALKED ? problem : await stair.advance('level');
        if (stair.was.size > had) level++;
        else walked++;
        if (blocked) why = problem === 'a low roof' ? blocked : problem;
    }
    await stair.letGo();
    const safe = stair.opened ? await stair.getSafe() : '';
    // the last of it needs no digging
    for (let i = 0; i < 2 && !why && stair.isOpenUp(); i++) if (await stair.advance('up', false)) break;
    state = await ctx.nextState();
    const up = Math.round(state.y) - stair.began[1];
    if (isOutside(state, body.memory)) ctx.log(`You are ${await open()} You came up ${blocksText(up)} by a stair that begins at ${placeText(stair.began)}. ${stair.done()}${why_not}`);
    else ctx.fail(`You did not get into the open${why ? `, because of ${why}` : ''}.${safe} You are at ${await here(ctx)}, ${blocksText(up)} further up than before. ${stair.done()}${why_not}`);
}
