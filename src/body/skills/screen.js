// Working in an inventory screen: every click is checked against what the game's rules make of it, and nothing stays on
// the cursor. The numbers of slots are those of the open screen.

export const OUTSIDE = -999; // beside the window: a click there throws away what is on the cursor
export const PLAYER = ['hotbar', 'inventory'];

const SETTLE_STATES = 10; // how long the server may take to set right what a click did
const SERVER_STATES = 20; // a second, which is a slow server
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

    /** The parts of the screen that are not the player's inventory. */
    get beyond() {
        return [...new Set(this.screen.slots.map(({ container }) => container))].filter(part => !PLAYER.includes(part));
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
        if (screen) this.screen = screen; // also when it ends here: what was moved is told by it
        this.ctx.check();
        if (!screen) throw new Error('The screen closed while you were using it.');
    }

    /**
     * Waits until the server has had time to take back clicks it did not allow, as in a protected place. It says nothing
     * when it allows them, and once the screen is closed the game takes no corrections for it and goes on showing what the
     * clicks should have done. What came back onto the cursor is put down, so that it counts as the player's.
     */
    async settle() {
        for (let i = 0; i < SERVER_STATES; i++) await this.ctx.nextState();
        await this.read();
        await this.putDown();
    }

    /** Reads until something is so, for a while. @returns {Promise<boolean>} */
    async until(so, states = 40) {
        for (let i = 0; !so(); i++) {
            if (i >= states) return false;
            await this.read();
        }
        return true;
    }

    /** Something else can have to be done before the next click, which closes the screen. */
    async _attend() {
        const { ctx } = this;
        const { disturbed } = ctx;
        await ctx.attend?.();
        if (ctx.disturbed !== disturbed) throw new Error('The screen closed while you were using it.');
    }

    /** Clicks a slot of which it is not known what comes of it, or the place outside. */
    async press(index, options) {
        await this._attend();
        this._take(await this.ctx.body.clickSlot(index, options));
    }

    /** Clicks a row of a trader's list. */
    async pressOffer(offer) {
        await this._attend();
        this._take(await this.ctx.body.clickOffer(offer));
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
            const slot = this.place(parts.filter(part => PLAYER.includes(part)), this.carried) ?? this.place(parts, this.carried);
            if (!slot) return false;
            await this.press(slot.index);
        }
        return !this.carried;
    }

    /** What there is in some parts of the screen, the player's if not given, as {name: count}. */
    owned(parts = PLAYER) {
        const counts = {};
        for (const { name, count } of this.stacks(parts)) counts[name] = (counts[name] ?? 0) + count;
        return counts;
    }

    /** Shift-clicks a stack over to the other side. If the click hit another one, that is brought back. Throws Misclick. */
    async _quick(index) {
        const { name } = this.slot(index);
        const beyond = this.beyond;
        const before = this.owned();
        const there = this.owned(beyond);
        const gain = (item) => this.count(PLAYER, item) - (before[item] ?? 0);
        // what only the player's side got was picked up meanwhile, and is no slip
        const slipped = () => Object.keys({ ...before, ...this.owned() }).map(item => [item, gain(item)])
            .filter(([item, more]) => item !== name && more && this.count(beyond, item) - (there[item] ?? 0) === -more);
        await this.press(index, { shift: true });
        await this.until(() => gain(name) || slipped().length, SETTLE_STATES);
        const wrong = slipped();
        for (const [item, more] of wrong) await this.transfer(item, Math.abs(more), ...(more > 0 ? [PLAYER, beyond] : [beyond, PLAYER]));
        if (wrong.length || !gain(name)) throw new Misclick();
    }

    /**
     * Moves a number of an item from some parts of the screen to others.
     * @param {boolean} [quick] - whether a shift-click goes to the right place. It does between a container and the player.
     * @returns {Promise<number>} how many got there. Fewer when there are no more, or no more room. The server may still take
     *     them back: see settle().
     */
    async transfer(name, count, from, to, quick = false) {
        // counted on the player's side: a furnace uses up what is put in, and a hopper empties a chest
        const gains = to.some(part => PLAYER.includes(part));
        const own = () => gains ? this.count(to, name) : -this.count(from, name);
        const before = own();
        const moved = () => own() - before;
        let best = 0;
        let stuck = 0; // tries without getting further than before. The server may take back each click while the next is made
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
                // nothing can be put back into the output of a furnace, and a shift-click leaves there what does not fit
                if (quick && (fits === now.count || now.container === 'output')) {
                    await this._quick(source.index);
                } else {
                    const target = this.place(to, now);
                    await this.move(source.index, target.index, Math.min(fits, now.count, roomIn(target, now)));
                }
            });
            stuck = moved() > best ? 0 : stuck + 1;
            best = Math.max(best, moved());
        }
        // a slip took more. From a furnace it is one that got done meanwhile
        if (quick && moved() > count && [...from, ...to].includes('container')) await this.transfer(name, moved() - count, to, from);
        return moved();
    }
}

export const REFUSED = 'The server did not allow it, perhaps because the place is protected.';

/**
 * Waits for the server's word on moved items, {name: count}, with the screen still open, and corrects the numbers.
 * @param {Set<string>} refused - gets the items of which the server took some back.
 * @param {function(string): number} really - how many moved, by what the screen shows then.
 */
export async function settleMoved(work, moved, refused, really) {
    if (!Object.values(moved).some(count => count)) return;
    await work.settle();
    for (const [name, count] of Object.entries(moved)) {
        const kept = Math.max(0, really(name));
        if (kept >= count) continue; // more is what was picked up meanwhile
        moved[name] = kept;
        refused.add(name);
    }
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
        const held = work.carried || work.stacks(['grid']).length;
        if (body.has_control) {
            const closing = body.closeScreen();
            if (done) await closing;
            else await closing.catch(() => {});
        }
        if (done) for (let i = 0; i < 40 && (await ctx.nextState()).screen; i++);
        // the next task reads the inventory, and the server has yet to put back there what was on the cursor. After a stop there
        // is no next task, and the owner waits for the controls
        else if (held) for (let i = 0; i < SERVER_STATES && body.has_control && !ctx.run.stopped; i++) await body.nextState().catch(() => {});
    }
}

/** Opens the player's own inventory for some work. */
export async function inInventory(ctx, fn) {
    const { gamemode } = await ctx.nextState();
    if (gamemode === 'creative' || gamemode === 'spectator') throw new Error(`You are in ${gamemode} mode, and can use the inventory only in survival.`);
    return inScreen(ctx, () => ctx.body.openInventory(), fn);
}
