// Working in an inventory screen: every click is checked against what the game's rules make of it, and nothing stays on
// the cursor. The numbers of slots are those of the open screen.

import { itemCounts } from './hands.js';

export const OUTSIDE = -999; // beside the window: a click there throws away what is on the cursor
export const PLAYER = ['hotbar', 'inventory'];

const SETTLE_STATES = 10; // how long the server may take to set right what a click did
const SERVER_STATES = 20; // a second
const TRIES = 6;

const none = (stack) => !stack || !stack.count;
export const alike = (a, b) => !none(a) && !none(b) && a.kind === b.kind;
const same = (a, b) => none(a) ? none(b) : alike(a, b) && a.count === b.count;

/** How many more of a stack a slot takes. */
export const roomIn = (slot, stack) => none(slot) ? stack.max : alike(slot, stack) ? Math.max(0, stack.max - slot.count) : 0;

/**
 * What a click makes of a slot and the cursor, by the game's rules for slots that take anything.
 * @returns {{slot, carried}}
 */
export function afterClick(slot, carried, button, times = 1) {
    for (let i = 0; i < times; i++) {
        if (none(carried)) {
            if (none(slot)) break;
            const taken = button === 'left' ? slot.count : Math.ceil(slot.count / 2);
            [carried, slot] = [{ ...slot, count: taken }, { ...slot, count: slot.count - taken }];
        } else if (none(slot) || alike(slot, carried)) {
            const put = Math.min(button === 'left' ? carried.count : 1, roomIn(slot, carried));
            slot = { ...carried, count: (slot?.count ?? 0) + put };
            carried = { ...carried, count: carried.count - put };
        } else {
            [slot, carried] = [carried, slot];
        }
    }
    return { slot, carried };
}

/** A click did not do what it should have, again and again. */
export class Misclick extends Error {
    constructor() {
        super('The items did not go where you clicked, several times in a row. Nothing is lost: look at your inventory and try again.');
    }
}

/** The bot's open screen, and its hands in it. */
export class Work {
    constructor(ctx, screen) {
        this.ctx = ctx;
        this.screen = screen;
        this.off_hand = this.inOffHand()?.name; // what belongs there
    }

    /** The slot of the off hand when it holds something. It is next to the hotbar, so a slip can put things there. */
    inOffHand() {
        return this.stacks(['offhand'])[0];
    }

    get carried() {
        return none(this.screen.carried) ? null : this.screen.carried;
    }

    slot(index) {
        return this.screen.slots[index];
    }

    /** The slots of some parts of the screen that hold something. */
    stacks(parts, name) {
        return this.screen.slots.filter(slot => parts.includes(slot.container) && slot.count && (name === undefined || slot.name === name));
    }

    count(parts, name) {
        return this.stacks(parts, name).reduce((sum, slot) => sum + slot.count, 0);
    }

    /** How many more of a stack fit in some parts of the screen. */
    room(parts, stack) {
        return this.screen.slots.filter(slot => parts.includes(slot.container)).reduce((sum, slot) => sum + roomIn(slot, stack), 0);
    }

    /** A slot that takes some of a stack: one with the same in it, else an empty one. */
    place(parts, stack) {
        const slots = this.screen.slots.filter(slot => parts.includes(slot.container) && roomIn(slot, stack));
        return slots.find(slot => slot.count) ?? slots[0] ?? null;
    }

    async read() {
        await this.ctx.nextState();
        this._take(await this.ctx.body.screen());
        this.ctx.check();
        return this.screen;
    }

    _take(screen) {
        this.ctx.check();
        if (!screen) throw new Error('The screen closed while you were using it.');
        this.screen = screen;
    }

    /** Reads until something is so, for a while. @returns {Promise<boolean>} */
    async until(so, states = 40) {
        for (let i = 0; !so(); i++) {
            if (i >= states) return false;
            await this.read();
        }
        return true;
    }

    /** Clicks a slot of which it is not known what comes of it, or the place outside. */
    async press(index, options) {
        this._take(await this.ctx.body.clickSlot(index, options));
    }

    /** Clicks a slot that takes anything, and sees that it holds what it then should. Throws Misclick. */
    async click(index, button = 'left', times = 1) {
        const expected = afterClick(this.slot(index), this.carried, button, times);
        await this.press(index, { button, times });
        const right = () => same(this.slot(index), expected.slot) && same(this.carried, expected.carried);
        if (!await this.until(right, SETTLE_STATES)) throw new Misclick();
    }

    /** Moves some of what is in a slot to another that is empty or has the same in it. Nothing is on the cursor before and after. */
    async move(from, to, count) {
        const { count: has } = this.slot(from);
        if (count === Math.ceil(has / 2) && count < has) {
            await this.click(from, 'right');
            return this.click(to);
        }
        await this.click(from);
        if (count === has) return this.click(to);
        if (count <= has - count) {
            await this.click(to, 'right', count);
            return this.click(from);
        }
        await this.click(from, 'right', has - count);
        return this.click(to);
    }

    /** Does some work that reads the screen anew each time, again after a misclick. */
    async retry(work) {
        for (let i = 1; ; i++) {
            try {
                return await work();
            } catch (error) {
                if (!(error instanceof Misclick)) throw error;
                await this.read();
                await this.putDown();
                if (i >= TRIES) throw error;
            }
        }
    }

    /** Puts what is on the cursor into the inventory, or where there is room, and what a slip put in the off hand too. */
    async putDown(parts = [...PLAYER, 'container']) {
        const strayed = () => this.inOffHand() && this.inOffHand().name !== this.off_hand;
        for (let i = 0; (this.carried || strayed()) && i < 12; i++) {
            if (!this.carried) {
                await this.press(this.inOffHand().index);
                continue;
            }
            const slot = this.place(parts, this.carried);
            if (!slot) return false;
            await this.press(slot.index);
        }
        return !this.carried;
    }

    _owned() {
        const counts = {};
        for (const { name, count } of this.stacks(PLAYER)) counts[name] = (counts[name] ?? 0) + count;
        return counts;
    }

    /** Shift-clicks a stack over to the other side. If the click hit another one, that is brought back. Throws Misclick. */
    async _quick(index) {
        const { name } = this.slot(index);
        const before = this._owned();
        const changed = () => {
            const now = this._owned();
            return Object.keys({ ...before, ...now }).map(item => [item, (now[item] ?? 0) - (before[item] ?? 0)]).filter(([, more]) => more);
        };
        await this.press(index, { shift: true });
        await this.until(() => changed().length, SETTLE_STATES);
        const wrong = changed().filter(([item]) => item !== name);
        const beyond = [...new Set(this.screen.slots.map(({ container }) => container))].filter(part => !PLAYER.includes(part));
        for (const [item, more] of wrong) await this.transfer(item, Math.abs(more), ...(more > 0 ? [PLAYER, beyond] : [beyond, PLAYER]));
        if (wrong.length || !changed().length) throw new Misclick();
    }

    /**
     * Moves a number of an item from some parts of the screen to others.
     * @param {boolean} [quick] - whether a shift-click goes to the right place. It does between a container and the player.
     * @returns {Promise<number>} how many got there. Fewer when there are no more, or no more room. The server may still take
     *     them back: settled() tells, after closing.
     */
    async transfer(name, count, from, to, quick = false) {
        // counted on the player's side: a furnace uses up what is put in, and a hopper empties a chest
        const gains = to.some(part => PLAYER.includes(part));
        const own = () => gains ? this.count(to, name) : -this.count(from, name);
        const before = own();
        const moved = () => own() - before;
        let stuck = 0;
        while (moved() < count && stuck < TRIES) {
            const left = count - moved();
            const last = moved();
            const stacks = this.stacks(from, name);
            // things that are named, enchanted or worn go last
            const source = stacks.sort((a, b) => b.plain - a.plain || (b.count <= left) - (a.count <= left) || b.count - a.count)[0];
            if (!source) break;
            const fits = Math.min(left, source.count, this.room(to, source));
            if (!fits) break;
            await this.retry(async () => {
                const now = this.slot(source.index);
                if (moved() !== last || !alike(now, source)) return; // the try before did more than it seemed
                if (quick && fits === now.count) {
                    await this._quick(source.index);
                } else {
                    const target = this.place(to, now);
                    await this.move(source.index, target.index, Math.min(fits, now.count, roomIn(target, now)));
                }
            });
            stuck = moved() > last ? 0 : stuck + 1;
        }
        if (quick && moved() > count) await this.transfer(name, moved() - count, to, from); // a slip took more
        return moved();
    }
}

/**
 * The player's items by name, once the server has had time to take back clicks it did not allow, as in a protected place.
 * Until then the game shows what the clicks should have done.
 */
export async function settled(ctx) {
    for (let i = 0; i < SERVER_STATES; i++) await ctx.nextState();
    return itemCounts(ctx);
}

/**
 * Works in a screen, and closes it whatever happens.
 * @param {function(): Promise<Object>} open - opens it, and resolves to the screen.
 * @param {function(Work): Promise} fn
 */
export async function inScreen(ctx, open, fn) {
    const { body } = ctx;
    const work = new Work(ctx, await open());
    let done = false;
    try {
        ctx.check();
        const result = await fn(work);
        await work.putDown();
        done = true;
        return result;
    } finally {
        // the mod has closed it already when the owner took over. When another driver did, or something went wrong, the mod
        // still sees to it that nothing drops
        if (body.has_control) {
            const closing = body.closeScreen();
            if (done) await closing;
            else await closing.catch(() => {});
        }
        if (done) for (let i = 0; i < 40 && (await ctx.nextState()).screen; i++);
    }
}

/** Closes a screen that is still open from before, which is so when closing it would have dropped something. */
export async function closeLeft(ctx) {
    if ((await ctx.nextState()).screen) await ctx.body.closeScreen();
}

/** Opens the player's own inventory for some work. */
export async function inInventory(ctx, fn) {
    await closeLeft(ctx);
    const { gamemode } = await ctx.nextState();
    if (gamemode === 'creative' || gamemode === 'spectator') throw new Error(`You are in ${gamemode} mode, and can use the inventory only in survival.`);
    return inScreen(ctx, () => ctx.body.openInventory(), fn);
}
