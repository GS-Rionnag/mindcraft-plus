import { distance, settle } from './look.js';
import { lookAround } from './look_around.js';
import { HOTBAR, itemCounts, middleOf, placeText, plain, selectSlot } from './hands.js';
import { NEAR, roughly, when } from '../remember/notebook.js';
import { BY_TYPE, travelTo } from './walk.js';
import { atBlock, given, goBack, search } from './container.js';
import { Misclick, OUTSIDE, PLAYER, REFUSED, inInventory, roomIn, settleMoved } from './screen.js';

// Items in the player's own inventory and in chests.

export const CHESTS = ['chest', 'trapped_chest', 'barrel'];
const CHEST_SCREENS = [/^generic_9x\d$/];
const MAX_CHESTS = 6; // looked into for one request
const FAR = 3 * NEAR; // blocks from itself to a chest that is near where it was asked: looking for a way to another can lead it far off
const AWAY = 5; // blocks from where it was asked. From there it looks around once more, since a house it went into hides what is outside
const MAX_FAILED = 4; // chests that did not open. One it found no way to counts as two, since that takes far longer
export const PICKED_UP_AFTER = 50; // states. What was thrown can be picked up again after 40 ticks
const THROW = 4.5; // blocks. With something nearer in front, what is thrown bounces back or lands at the feet
const ROOM = 12; // degrees to keep from the edge of an opening, or half of it when it is narrower
const BESIDE = 1.5; // blocks from where it was asked, when it goes back there
const SLIT = 4; // degrees. Narrower than this nothing gets through
const BEHIND = 140; // degrees to each side of straight behind: all that is not on the screen
const WORN = { helmet: 5, chestplate: 6, elytra: 6, leggings: 7, boots: 8, shield: 45 }; // slots of the inventory screen
const HELD = 36; // the first slot of the hotbar in the inventory screen

export const entries = (items) => Object.entries(items).map(([name, count]) => [plain(name), count]);
const quoted = (label) => `, named ${JSON.stringify(label)} by someone`;
export const listed = (counts) => Object.entries(counts).filter(([, count]) => count).map(([name, count]) => `${count} ${name}`).join(', ');

// ---- equip ----

/**
 * Moves an item to the hotbar, in the open inventory.
 * @param {boolean} [ordinary] - one without a name or the like, if there is one. For what gets placed, which can lose its name.
 * @returns {Promise<number | null>} the slot of the hotbar, or null when it is gone.
 */
export function toHotbar(work, name, selected, ordinary = false) {
    return work.retry(async () => {
        const [from, there] = [['inventory', 'offhand', 'armor'], ['hotbar']].map(parts => {
            const stacks = work.stacks(parts, name);
            return ordinary && stacks.find(stack => stack.plain) || stacks[0];
        });
        if (!from || ordinary && there?.plain) return there ? there.index - HELD : null;
        const hotbar = work.screen.slots.filter(({ container }) => container === 'hotbar');
        // a bundle would swallow what it is swapped with
        const to = hotbar.find(({ count }) => !count) ?? [hotbar[selected], ...hotbar].find(({ name: held }) => !held.endsWith('bundle')) ?? hotbar[selected];
        await work.click(from.index);
        await work.click(to.index);
        if (work.carried) await work.click(from.index);
        return to.index - HELD;
    });
}

/** Has an item from the inventory in the hotbar and selects it. @returns {Promise<string | null>} why not. */
export async function takeInHand(ctx, name) {
    const { items, selected } = await ctx.body.inventory();
    ctx.check();
    const all = items.filter(item => item.name === name);
    if (!all.length) return `You have no ${name}.`;
    const ready = all.find(item => item.slot === selected) ?? all.find(item => item.slot < HOTBAR);
    if (ready) {
        await selectSlot(ctx, ready.slot);
        return null;
    }
    const slot = await inInventory(ctx, work => toHotbar(work, name, selected));
    if (slot === null) return `The ${name} is not where it was.`;
    await selectSlot(ctx, slot);
    return null;
}

/** Has nothing in hand. @returns {Promise<string | null>} why not. */
export async function freeHand(ctx) {
    const { items, selected } = await ctx.body.inventory();
    ctx.check();
    if (!items.some(item => item.slot === selected)) return null;
    const free = Array.from({ length: HOTBAR }, (_, slot) => slot).find(slot => !items.some(item => item.slot === slot));
    if (free !== undefined) {
        await selectSlot(ctx, free);
    } else {
        await inInventory(ctx, work => work.retry(async () => {
            const from = work.slot(HELD + selected);
            const to = from.count && work.place(['inventory'], from);
            if (to) await work.move(from.index, to.index, Math.min(from.count, roomIn(to, from)));
        }));
        if ((await ctx.body.inventory()).items.some(item => item.slot === selected)) return 'Your hand cannot be emptied: the inventory is full.';
    }
    return null;
}

/** Task: wear armour, or take something in hand. Params: item_name. */
export async function equip(ctx, { item_name }) {
    const name = plain(item_name);
    if (name === 'hand') {
        const problem = await freeHand(ctx);
        return problem ? ctx.fail(problem) : ctx.log('You hold nothing now.');
    }
    const { items } = await ctx.body.inventory();
    ctx.check();
    if (!items.some(item => item.name === name)) return ctx.fail(`You have no ${name} to equip.`);
    const slot = Object.entries(WORN).find(([kind]) => name === kind || name.endsWith('_' + kind))?.[1];
    if (!slot) {
        const problem = await takeInHand(ctx, name);
        if (problem) return ctx.fail(problem);
        return ctx.log(`You hold ${name} now.`);
    }
    const old = await inInventory(ctx, work => work.retry(async () => {
        const worn = work.slot(slot);
        if (worn.name === name) return { name };
        const from = work.stacks(PLAYER, name)[0];
        if (!from) return null;
        if (!worn.count && slot !== WORN.shield) {
            await work.press(from.index, { shift: true });
        } else {
            await work.click(from.index);
            await work.press(slot);
            // what was worn comes back to where the new one was
            if (work.carried) await work.click(from.index);
        }
        const on = await work.until(() => work.slot(slot).name === name, 10);
        if (!on) throw new Misclick();
        if (slot === WORN.shield) work.off_hand = name;
        return { name, was: worn.name };
    }).catch(error => {
        if (error instanceof Misclick) return null;
        throw error;
    }));
    if (!old) return ctx.fail(`The ${name} did not go on. What you wear now may be cursed, so that it cannot be taken off.`);
    ctx.log(`You ${slot === WORN.shield ? 'have the shield in your off hand' : `wear ${name}`} now.${old.was ? ` The ${old.was} is in your inventory.` : ''}`);
}

// ---- discard ----

/** Turns if something within reach is in front, the ground too: what is thrown would bounce back or land at the feet. */
export async function faceOpenSpace(ctx) {
    const { body } = ctx;
    let state = await ctx.nextState();
    if (!state.target) return;
    const tried = []; // looked free, but something is there
    const look = async (yaw) => {
        await body.aimAlong(yaw, 0);
        await settle(ctx);
        state = await ctx.nextState();
        if (state.target) tried.push(state.yaw);
        return !state.target;
    };
    if (await look(openWay(body.memory, state, state.yaw) ?? state.yaw)) return; // mostly it was only the ground
    // the way one came in by is mostly out of view, and remembered
    const known = () => openWay(body.memory, state, state.yaw, tried) ?? openWay(body.memory, { ...state, yaw: state.yaw + 180, half_view: BEHIND }, state.yaw, tried, true);
    for (let i = 0; i < 2; i++) {
        const yaw = known();
        if (yaw === null) break;
        if (await look(yaw)) return;
    }
    const notice = (now, rests_at) => {
        const yaw = openWay(body.memory, now, rests_at, tried);
        return yaw === null ? null : { yaw, pitch: 0 };
    };
    if (await lookAround(ctx, { notice, height: [0, 0], way: airySide(body.memory, state) })) return settle(ctx);
    // a narrow doorway can be told only when it is off the screen again
    state = await ctx.nextState();
    const missed = known();
    if (missed !== null) await look(missed);
}

/**
 * The direction on the screen with free space in front of the eyes that is the least turning from another one, or null. By
 * what was seen there: what is not known is not free.
 * @param {number[]} [not] - directions that will not do.
 * @param {boolean} [remembered] - an opening will do also when it is not known where it ends, as no more of it comes on the screen.
 */
export function openWay(memory, state, from, not = [], remembered = false) {
    const { x, z, eye, yaw, half_view } = state;
    const near = memory.entities.filter(entity => Date.now() - entity.seen_at < 3000 && Math.hypot(entity.x - x, entity.z - z) < THROW && entity.y < eye && entity.y + entity.height > eye - 1);
    const FREE = 1, BLOCKED = 2, UNKNOWN = 3;
    const ahead = (way) => {
        const [dx, dz] = [-Math.sin(way * Math.PI / 180), Math.cos(way * Math.PI / 180)];
        if (not.some(other => Math.abs(turn(way, other)) < ROOM)) return BLOCKED;
        for (const entity of near) {
            const along = (entity.x - x) * dx + (entity.z - z) * dz;
            if (along > 0 && Math.abs((entity.x - x) * dz - (entity.z - z) * dx) < 0.8) return BLOCKED;
        }
        for (let away = 0; away <= THROW; away += 0.1) {
            const block = memory.get(Math.floor(x + dx * away), Math.floor(eye), Math.floor(z + dz * away));
            if (!block) return UNKNOWN;
            if (block.top !== undefined) return BLOCKED;
        }
        return FREE;
    };
    const edge = Math.floor(half_view);
    let best = null;
    for (let side = -edge, begin = null, before = UNKNOWN; side <= edge + 1; side++) {
        const what = side > edge ? UNKNOWN : ahead(yaw + side);
        if (what === FREE) begin ??= { side, whole: before === BLOCKED };
        else if (begin) {
            const wide = side - begin.side;
            // one that is not whole on the screen may be the beginning of a wider one
            if (wide >= 2 * ROOM || wide >= SLIT && (remembered || begin.whole && what === BLOCKED)) {
                const room = Math.min(ROOM, wide / 2);
                const [first, last] = [begin.side + room - 0.5, side - room - 0.5];
                // both ends too, for either can be the nearer one when all this is behind
                for (const way of [Math.min(Math.max(turn(from, yaw), first), last), first, last])
                    if (best === null || Math.abs(turn(yaw + way, from)) < Math.abs(turn(best, from))) best = yaw + way;
            }
            begin = null;
        }
        before = what;
    }
    return best;
}

/** The side on which more air is known near the eyes, as 1 or -1, or undefined. That is where an opening is, and not where nothing was seen yet. */
function airySide(memory, { x, z, eye, yaw }) {
    const known = (side) => {
        let air = 0;
        for (let off = 50; off < 180; off += 10) {
            const way = (yaw + side * off) * Math.PI / 180;
            for (let away = 1; away <= THROW; away += 0.5) {
                const block = memory.get(Math.floor(x - Math.sin(way) * away), Math.floor(eye), Math.floor(z + Math.cos(way) * away));
                if (!block || block.top !== undefined) break;
                air++;
            }
        }
        return air;
    };
    return Math.sign(known(1) - known(-1)) || undefined;
}

/** How many degrees it is to a yaw from another, the short way. */
const turn = (to, from) => ((to - from + 180) % 360 + 360) % 360 - 180;

/**
 * What went out of the inventory, counted press by press by what left the cursor. The whole inventory before and after does not
 * tell it: with 3 more picked up while the screen was open, somebody who was to get 5 got 8.
 */
export class Thrown {
    constructor() {
        this.counts = {};
        this.pressing = null; // the press that is going on: {name, carried, had}
    }

    of(name) {
        return this.counts[name] ?? 0;
    }

    /** Presses beside the window with something on the cursor. */
    async press(work, options) {
        const { name, count } = work.carried;
        const held = () => work.carried?.name === name ? work.carried.count : 0;
        this.pressing = { name, carried: count, had: work.count(PLAYER, name) + count };
        await work.press(OUTSIDE, options);
        this.pressing = null;
        // by the cursor alone: as many could be picked up in the same moment. The mod presses only with it beside the slots
        this._add(name, count - held());
    }

    /** Counts a press whose end was not seen, since the owner took over in it. @param {Object} has - what there is after it, as {name: count} */
    settle(has) {
        if (!this.pressing) return;
        const { name, carried, had } = this.pressing;
        this.pressing = null;
        this._add(name, Math.min(carried, had - (has[name] ?? 0)));
    }

    _add(name, count) {
        this.counts[name] = this.of(name) + Math.max(0, count);
    }
}

/**
 * Throws items out of the inventory, to where the player looks.
 * @param {Array} some - as [[name, count], ...], no more than there are.
 * @param {function(): boolean} [go_on] - asked before each stack. The rest is kept once it says no.
 * @param {Thrown} [thrown] - where what goes out is counted.
 */
export async function throwOut(ctx, some, go_on = () => true, thrown = new Thrown()) {
    await inInventory(ctx, async work => {
        for (const [name, count] of some) {
            const start = thrown.of(name);
            const left = () => count - (thrown.of(name) - start);
            for (let i = 0; left() > 0 && go_on() && i < 50; i++) {
                await work.retry(async () => {
                    const from = work.stacks(PLAYER, name).sort((a, b) => b.plain - a.plain || a.count - b.count)[0];
                    if (!from || left() <= 0) return;
                    const out = Math.min(left(), from.count);
                    const keep = from.count - out;
                    await work.click(from.index);
                    if (keep && keep < out) await work.click(from.index, 'right', keep);
                    // only as many as are to go, however the clicks went
                    if (keep >= out && keep) await thrown.press(work, { button: 'right', times: out });
                    else if (work.carried?.count === out) await thrown.press(work);
                    if (work.carried) await work.click(from.index);
                });
            }
        }
    });
}

/** Task: throw items away. Params: items, as {name: count}. */
export async function discard(ctx, { items }) {
    const before = await itemCounts(ctx);
    const wanted = entries(items).map(([name, count]) => [name, Math.min(count, before[name] ?? 0), count]);
    for (const [name, count] of wanted) if (!count) ctx.fail(`You have no ${name} to discard.`);
    const some = wanted.filter(([, count]) => count);
    if (!some.length) return;
    await faceOpenSpace(ctx);
    await throwOut(ctx, some);
    for (let i = 0; i < PICKED_UP_AFTER; i++) await ctx.nextState();
    const after = await itemCounts(ctx);
    for (const [name, count, asked] of some) {
        const gone = before[name] - (after[name] ?? 0);
        const rest = `You have ${after[name] ?? 0} left.`;
        if (gone < count) ctx.fail(`You threw away ${count} ${name}, but ${count - gone} came back or did not go. Go to an open place and try again. ${rest}`);
        else if (count < asked) ctx.fail(`You discarded ${gone} ${name}, which is all you had of the ${asked} asked for.`);
        else ctx.log(`You discarded ${gone} ${name}. ${rest}`);
    }
}

// ---- chests ----

/** The chests to try, the nearest first: the one given, or those in view, and only when there are none those around. */
async function chests(ctx, chest) {
    if (chest) {
        const { place, problem } = await given(ctx, chest, CHESTS, 'a chest or barrel');
        if (problem) ctx.fail(problem);
        return place ? [place] : [];
    }
    const found = await search(ctx, CHESTS, NEAR);
    if (!found.length) ctx.fail([NO_CHEST, ...ctx.body.notes.shutNear(ctx.body.state)].join('\n'));
    return found;
}

const NO_CHEST = 'You looked all around and see no chest or barrel.';

/**
 * All chests near a place, one after the other: those in view, then those around, and when it was led away from there, those
 * around that place too.
 * @param {{x, y, z}} start - where it was asked.
 * @param {function(string, number[]): boolean} [leave] - says which of them not to give.
 */
async function* near(ctx, start, leave = () => false) {
    const known = [];
    for (let back = false; ;) {
        const found = await search(ctx, CHESTS, FAR, known, (name, at) => !isNear(start, at) || leave(name, at));
        known.push(...found);
        yield* found;
        if (found.length) continue;
        if (back || distance(start, ctx.body.state) < AWAY) return;
        back = true;
        await travelTo(ctx, { point: start }, BESIDE, BY_TYPE);
        await ctx.body.hold([]);
    }
}

/** The chests to put something into: the one given, or those near where it was asked. */
async function* open(ctx, chest, start) {
    if (chest) return yield* await chests(ctx, chest);
    let any = false;
    for await (const place of near(ctx, start)) {
        any = true;
        yield place;
    }
    if (!any) ctx.fail([NO_CHEST, ...ctx.body.notes.shutNear(ctx.body.state)].join('\n'));
}

/**
 * The chests to look into for some items, one after the other: those that had them when it last looked, then those it never
 * looked into, and at last those where it was so long ago that they may be there by now.
 * @param {function(): string[]} wanted - the items still to be found.
 * @param {{x, y, z}} start - where it was asked. All are near there, or it would go from one to the next and end far away.
 */
async function* likely(ctx, wanted, start) {
    const { notes } = ctx.body;
    const gone_to = new Set();
    const next = (fits) => notes.near(ctx.body.state).find(note => isNear(start, note.at) && !gone_to.has(note.at.join()) && !notes.banOn(note.at, note.name) && fits(note));
    async function* again(fits) {
        for (let note = next(fits); note; note = next(fits)) {
            gone_to.add(note.at.join());
            const place = await goBack(ctx, note.name, note.at);
            if (place) yield place;
        }
    }
    yield* again(({ items }) => wanted().some(name => items[name]));
    yield* near(ctx, start, (name, at) => notes.chest(at) !== null);
    yield* again(note => !notes.isFresh(note));
}

/** Writes down what is in an open chest. */
function note({ body }, place, work) {
    // nothing that was found with see-all is kept
    if (!body.sees_all) body.notes.noteChest(place, work.owned(['container']), work.screen.type === 'generic_9x6');
}

const isNear = ({ x, y, z }, at) => distance({ x, y, z }, middleOf(at)) <= NEAR;
const beside = (a, b) => a[1] === b[1] && Math.abs(a[0] - b[0]) + Math.abs(a[2] - b[2]) === 1;

/**
 * Opens one chest after the other until the work is done.
 * @param {Object[] | AsyncIterable<Object>} places
 * @param {function(Work, Object): Promise<boolean>} fn - returns whether that was all.
 * @returns {Promise<Object[]>} the chests that did not open, {place, problem}, when others did. When none did it says so itself.
 */
async function eachChest(ctx, places, fn) {
    let opened = 0, failed = 0, gone = 0;
    const { notes } = ctx.body;
    const done = [];
    const not_opened = []; // {place, problem}, a double chest once
    let gave_up = null;
    for await (const place of places) {
        // the other half of a double chest that was looked into
        if (done.some(({ big, name, block, half }) => big && name === place.name && (half ? half.join() === place.block.join() : beside(block, place.block)))) continue;
        const { problem, no_way, in_the_way, gone: is_gone, result } = await atBlock(ctx, place, CHEST_SCREENS, async work => {
            done.push({ ...place, big: work.screen.type === 'generic_9x6', half: notes.halfOf(place.block, place.name) });
            try {
                return { finished: await fn(work, place) };
            } finally {
                note(ctx, place, work); // also when it is cut off, as it saw what there is
            }
        });
        if (is_gone) { // no chest that would not open
            gone++;
            ctx.log(problem);
            continue;
        }
        if (problem) {
            const half = notes.halfOf(place.block, place.name);
            // what is before one half need not be before the other
            if (half && !in_the_way) done.push({ ...place, big: true, half });
            if (half && not_opened.some(other => other.place.block.join() === half.join())) continue;
            not_opened.push({ place, problem });
            failed += no_way ? 2 : 1;
            if (failed < MAX_FAILED) continue;
            gave_up = `You did not try any others, after ${not_opened.length} chests that you could not open.`;
            break;
        }
        opened++;
        if (result.finished || opened >= MAX_CHESTS) break;
    }
    if (!opened) not_opened.forEach(({ problem }) => ctx.fail(problem));
    if (!opened && !not_opened.length && gone) ctx.fail('You found no other chest or barrel to open.');
    if (gave_up) ctx.log(gave_up);
    return opened ? not_opened : [];
}

/** What went from one side to the other, in all chests of a task. */
class Haul {
    constructor(ctx, names, tell) {
        this.ctx = ctx;
        this.names = names;
        this.tell = tell; // (counts, how many chests) => string
        this.counts = {};
        this.chests = 0;
        this.open = null; // how many of an item went in the chest that is open, as its screen shows it
    }

    of(name) {
        return this.counts[name] ?? 0;
    }

    /** A chest was opened. */
    start(open) {
        this.chests++;
        this.open = open;
    }

    /** The work in a chest is done, and moved this. */
    add(moved) {
        for (const [name, count] of Object.entries(moved)) this.counts[name] = this.of(name) + count;
        this.open = null;
    }

    report(note = '') {
        if (Object.values(this.counts).some(count => count)) this.ctx.log(`${this.tell(listed(this.counts), this.chests)}${note}.`);
    }

    /** Does the work. When the chest closes meanwhile, or the owner stops the bot, it is still told what was moved. */
    async during(work) {
        try {
            await work();
        } catch (error) {
            const last = this.open ? Object.fromEntries(this.names.map(name => [name, Math.max(0, this.open(name))])) : {};
            this.add(last);
            this.report(Object.values(last).some(count => count) ? ', as far as you saw before it ended' : '');
            throw error;
        }
    }
}

const onCursor = (work, name) => work.carried?.name === name ? work.carried.count : 0;

/** Task: say what is in a chest. Params: chest. */
export async function viewChest(ctx, { chest }) {
    await eachChest(ctx, await chests(ctx, chest), (work, place) => {
        const { title, named } = work.screen;
        const counts = {};
        const special = [];
        for (const { name, count, label } of work.stacks(['container'])) {
            if (label === undefined) counts[name] = (counts[name] ?? 0) + count;
            else special.push(`\n- ${count} ${name}${quoted(label)}`);
        }
        const free = work.screen.slots.filter(slot => slot.container === 'container' && !slot.count).length;
        const what = `The ${place.name} at ${placeText(place.block)}${named ? quoted(title) + ',' : ''}`;
        const lines = Object.entries(counts).map(([name, count]) => `\n- ${count} ${name}`).concat(special);
        ctx.log(lines.length ? `${what} contains:${lines.join('')}\nIt has ${free} free slots.` : `${what} is empty.`);
        return Promise.resolve(true);
    });
}

/** Whether some of an item could not go to the other side for want of room. When it had room, the server did not let it. */
const noRoom = (work, name, from, to) => !work.stacks(from, name).some(stack => work.room(to, stack));

/** Task: take items out of a chest. Params: items, chest. */
export async function takeFromChest(ctx, { items, chest }) {
    const wanted = new Map(entries(items));
    const names = [...wanted.keys()];
    const got = new Haul(ctx, names, counts => `You took ${counts}`);
    const seen = {};
    let full = false;
    const refused = new Set();
    const { notes } = ctx.body;
    const { x, y, z } = ctx.body.state;
    const start = { x, y, z };
    let not_opened = [];
    let tried = false; // a chest that did not open is told by eachChest
    async function* each() {
        for await (const place of chest ? await chests(ctx, chest) : likely(ctx, () => names.filter(name => got.of(name) < wanted.get(name)), start)) {
            tried = true;
            yield place;
        }
    }
    await got.during(async () => { not_opened = await eachChest(ctx, each(), async (work, place) => {
        const thought = notes.chest(place.block);
        for (const name of names) {
            if (thought?.items[name] && !work.count(['container'], name))
                ctx.log(`There is no ${name} in the ${place.name} at ${placeText(place.block)} any more. You saw ${roughly(thought.items[name])} there ${when(thought.seen_at)}.`);
        }
        const taken = {};
        const before = work.owned();
        const gained = (name) => work.count(PLAYER, name) - (before[name] ?? 0);
        // what is on the cursor goes to the player when the chest closes
        got.start(name => gained(name) + onCursor(work, name));
        for (const [name, count] of wanted) {
            const want = Math.min(count - got.of(name), work.count(['container'], name));
            if (want <= 0) continue;
            taken[name] = await work.transfer(name, want, ['container'], PLAYER, true);
            // a hopper or another player may have emptied the chest
            if (taken[name] >= want || !work.count(['container'], name)) continue;
            if (noRoom(work, name, ['container'], PLAYER)) full = true;
            else refused.add(name);
        }
        await settleMoved(work, taken, refused, gained);
        got.add(taken);
        for (const name of names) seen[name] = (seen[name] ?? 0) + work.count(['container'], name);
        return full || refused.size > 0 || [...wanted].every(([name, count]) => got.of(name) >= count);
    }); });
    const lacking = names.filter(name => got.of(name) < wanted.get(name));
    // what else it knows of, which the driver may want to go to or ask about
    const known = () => chest || full || refused.size || !lacking.length ? [] : [...notes.shutNear(ctx.body.state), notes.farther(lacking, ctx.body.state, start)].filter(text => text);
    if (!got.chests) {
        const looked = notes.near(start, NEAR).filter(note => notes.isFresh(note) && !notes.banOn(note.at, note.name));
        if (!tried && !chest) ctx.fail(looked.length ? `There is no ${lacking.join(' or ')} in the ${looked.length === 1 ? 'chest' : `${looked.length} chests`} near here that you looked into a few minutes ago, and you see no others.` : NO_CHEST);
        known().forEach(text => ctx.log(text));
        return;
    }
    const where = got.chests > 1 ? `the ${got.chests} chests you looked into` : 'the chest';
    got.report();
    for (const [name, count] of wanted) {
        const has = got.of(name);
        if (has >= count) continue;
        if (refused.has(name)) ctx.fail(`${REFUSED} ${name} stayed in ${where}.`);
        else if (full && seen[name]) ctx.fail(`Your inventory is full: ${seen[name]} ${name} stayed in ${where}.`);
        else ctx.fail(has ? `There were only ${has} of the ${count} ${name} in ${where}.` : `There is no ${name} in ${where}.`);
    }
    for (const { place, problem } of not_opened) {
        const held = lacking.filter(name => notes.chest(place.block)?.items[name]);
        if (held.length) ctx.log(`You remember ${held.join(' and ')} in one that you did not get open. ${problem}`);
    }
    known().forEach(text => ctx.log(text));
}

/** Task: put items into a chest. Params: items, chest. */
export async function putInChest(ctx, { items, chest }) {
    const have = await itemCounts(ctx);
    const wanted = new Map();
    for (const [name, count] of entries(items)) {
        if (!have[name]) ctx.fail(`You have no ${name} to put in a chest.`);
        else wanted.set(name, count);
    }
    if (!wanted.size) return;
    const names = [...wanted.keys()];
    const put = new Haul(ctx, names, (counts, opened) => `You put ${counts} in ${opened > 1 ? `${opened} chests` : 'the chest'}`);
    let left = {};
    let full = false;
    const refused = new Set();
    const { x, y, z } = ctx.body.state;
    await put.during(() => eachChest(ctx, open(ctx, chest, { x, y, z }), async (work) => {
        const moved = {};
        const before = work.owned();
        const inside = Object.fromEntries(names.map(name => [name, work.count(['container'], name)]));
        // by both sides: what is picked up meanwhile hides some of what went out, and a hopper takes some of what went in
        const gone = (name) => Math.max((before[name] ?? 0) - work.count(PLAYER, name) - onCursor(work, name), work.count(['container'], name) - inside[name]);
        put.start(gone);
        for (const [name, count] of wanted) {
            const want = Math.min(count - put.of(name), work.count(PLAYER, name));
            if (want <= 0) continue;
            moved[name] = await work.transfer(name, want, PLAYER, ['container'], true);
            if (moved[name] >= want || !work.count(PLAYER, name)) continue;
            if (noRoom(work, name, PLAYER, ['container'])) full = true;
            else refused.add(name);
        }
        await settleMoved(work, moved, refused, gone);
        put.add(moved);
        left = Object.fromEntries(names.map(name => [name, work.count(PLAYER, name)]));
        return refused.size > 0 || [...wanted].every(([name, count]) => put.of(name) >= count || !left[name]);
    }));
    if (!put.chests) return;
    put.report();
    for (const [name, count] of wanted) {
        const done = put.of(name);
        if (done >= count) continue;
        if (refused.has(name)) ctx.fail(`${REFUSED} You still have ${left[name]} ${name}.`);
        else if (left[name] && full) ctx.fail(`${put.chests > 1 ? `The ${put.chests} chests you opened are` : 'The chest is'} full: you still have ${left[name]} ${name}.`);
        else ctx.fail(`You had only ${done} of the ${count} ${name}.`);
    }
}
