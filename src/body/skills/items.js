import { settle } from './look.js';
import { HOTBAR, itemCounts, placeText, plain, selectSlot } from './hands.js';
import { atBlock, given, search } from './container.js';
import { Misclick, OUTSIDE, PLAYER, REFUSED, inInventory, roomIn, settleMoved } from './screen.js';

// Items in the player's own inventory and in chests.

export const CHESTS = ['chest', 'trapped_chest', 'barrel'];
const CHEST_SCREENS = [/^generic_9x\d$/];
const MAX_CHESTS = 6; // looked into for one request
export const PICKED_UP_AFTER = 50; // states. What was thrown can be picked up again after 40 ticks
const WORN = { helmet: 5, chestplate: 6, elytra: 6, leggings: 7, boots: 8, shield: 45 }; // slots of the inventory screen
const HELD = 36; // the first slot of the hotbar in the inventory screen

export const entries = (items) => Object.entries(items).map(([name, count]) => [plain(name), count]);
const quoted = (label) => `, named ${JSON.stringify(label)} by someone`;
export const listed = (counts) => Object.entries(counts).filter(([, count]) => count).map(([name, count]) => `${count} ${name}`).join(', ');

// ---- equip ----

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
    const slot = await inInventory(ctx, work => work.retry(async () => {
        const parts = ['inventory', 'offhand', 'armor'];
        const from = work.stacks(parts, name)[0];
        const there = work.stacks(['hotbar'], name)[0];
        if (!from) return there ? there.index - HELD : null;
        const hotbar = work.screen.slots.filter(({ container }) => container === 'hotbar');
        // a bundle would swallow what it is swapped with
        const to = hotbar.find(({ count }) => !count) ?? [hotbar[selected], ...hotbar].find(({ name: held }) => !held.endsWith('bundle')) ?? hotbar[selected];
        await work.click(from.index);
        await work.click(to.index);
        if (work.carried) await work.click(from.index);
        return to.index - HELD;
    }));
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
async function faceOpenSpace(ctx) {
    const { yaw, target } = await ctx.nextState();
    for (let turn = 0, blocked = target; blocked && turn < 4; turn++) {
        await ctx.body.aimAlong(yaw + turn * 90, 0);
        await settle(ctx);
        blocked = (await ctx.nextState()).target;
    }
}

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
        const had = work.count(PLAYER, name) + count;
        this.pressing = { name, carried: count, had };
        await work.press(OUTSIDE, options);
        this.pressing = null;
        // when there are as many as before, the press slipped into a slot
        if (work.count(PLAYER, name) + held() !== had) this._add(name, count - held());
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
    const found = await search(ctx, CHESTS, 32);
    if (!found.length) ctx.fail('You looked all around and see no chest or barrel.');
    return found.slice(0, MAX_CHESTS);
}

const beside = (a, b) => a[1] === b[1] && Math.abs(a[0] - b[0]) + Math.abs(a[2] - b[2]) === 1;

/**
 * Opens one chest after the other until the work is done.
 * @param {function(Work, Object): Promise<boolean>} fn - returns whether that was all.
 * @param {boolean} [others] - whether to look around for other chests when these were not enough.
 */
async function eachChest(ctx, places, fn, others = false) {
    let opened = 0;
    const done = [];
    const problems = [];
    const queue = [...places];
    for (let place = queue.shift(); place; place = queue.shift() ?? (others && opened < MAX_CHESTS ? await more() : undefined)) {
        // the other half of a double chest that was looked into
        if (done.some(other => other.big && other.name === place.name && beside(other.block, place.block))) continue;
        const { problem, result } = await atBlock(ctx, place, CHEST_SCREENS, async work => {
            done.push({ ...place, big: work.screen.type === 'generic_9x6' });
            return { finished: await fn(work, place) };
        });
        if (problem) {
            problems.push(problem);
            continue;
        }
        opened++;
        if (result.finished) break;
    }

    async function more() {
        others = false;
        queue.push(...(await search(ctx, CHESTS, 32, places)).slice(0, MAX_CHESTS - opened));
        return queue.shift();
    }
    if (!opened) problems.forEach(problem => ctx.fail(problem));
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
    const places = await chests(ctx, chest);
    await got.during(() => eachChest(ctx, places, async (work) => {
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
    }, !chest));
    if (!got.chests) return;
    const where = got.chests > 1 ? `the ${got.chests} chests you looked into` : 'the chest';
    got.report();
    for (const [name, count] of wanted) {
        const has = got.of(name);
        if (has >= count) continue;
        if (refused.has(name)) ctx.fail(`${REFUSED} ${name} stayed in ${where}.`);
        else if (full && seen[name]) ctx.fail(`Your inventory is full: ${seen[name]} ${name} stayed in ${where}.`);
        else ctx.fail(has ? `There were only ${has} of the ${count} ${name} in ${where}.` : `There is no ${name} in ${where}.`);
    }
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
    const places = await chests(ctx, chest);
    await put.during(() => eachChest(ctx, places, async (work) => {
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
        else if (left[name] && full) ctx.fail(`${put.chests > 1 ? 'The chests in view are' : 'The chest is'} full: you still have ${left[name]} ${name}.`);
        else ctx.fail(`You had only ${done} of the ${count} ${name}.`);
    }
}
