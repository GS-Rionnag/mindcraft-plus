import { itemCounts, selectSlot } from './hands.js';
import { freeHand, listed } from './items.js';
import { clickOpen } from './container.js';
import { PLAYER, alike, inScreen } from './screen.js';
import { visit } from './creature.js';

// Trading, by clicking the offer and taking what comes of it.

const TRADERS = ['villager', 'wandering_trader'];
// By a click that the villager does not take the game uses, throws or puts on what is in hand: it threw pearls and poured lava. One
// that sleeps takes none, and one that somebody else trades with
const USED = new RegExp('(spawn_egg|bucket|potion|_book|boat|raft)$|(^|_)(egg|bow|crossbow|map|bundle|helmet|chestplate|leggings|boots)$|' +
    '^(name_tag|lead|ender_pearl|ender_eye|snowball|wind_charge|experience_bottle|trident|fishing_rod|elytra|golden_dandelion|lily_pad|frogspawn)$');
const OFF_HAND = 40; // slot
const ASLEEP = 'The villager is asleep in bed. It trades again when it is up, in the morning.';
const LATELY = 3000; // ms
const OFFER_STATES = 40; // the offers come after the screen
const TAKES = 20; // states for the server to fill the slots
const TRIES = 3;
const COMES_BACK = 10; // states until what was on the cursor is in the inventory again

const stackText = ({ name, count, enchantments }) => `${count} ${name}${enchantments ? ` (${Object.entries(enchantments).map(([what, level]) => `${what} ${level}`).join(', ')})` : ''}`;
const offerText = ({ costs, result, out_of_stock }, i) => `${i + 1}. ${stackText(result)} for ${costs.map(stackText).join(' and ')}${out_of_stock ? ' (sold out for now)' : ''}`;

const shown = new WeakMap(); // by body: {id of the villager: its offers as they were last told}
const tell = (ctx, { entity_id }, offers) => {
    if (!shown.has(ctx.body)) shown.set(ctx.body, new Map());
    shown.get(ctx.body).set(entity_id, offers);
};
/** Whether an offer costs more than it did, gives less, or is another one. */
const isWorse = (now, was) => now.result.name !== was.result.name || now.result.count < was.result.count || now.costs.length > was.costs.length ||
    now.costs.some(({ name, count }, i) => name !== was.costs[i].name || count > was.costs[i].count);

/** Has nothing in hand that a click could use up. @returns {Promise<string | null>} why not. */
async function safeHand(ctx) {
    await ctx.nextState(); // right after it took control the cursor of the game may be free still, and no slot can be chosen
    const { items, selected } = await ctx.body.inventory();
    ctx.check();
    const held = (slot) => items.find(item => item.slot === slot)?.name;
    if (USED.test(held(OFF_HAND) ?? '')) return `The ${held(OFF_HAND)} in your off hand could be used up by the click. Take it out of there with equip first.`;
    const slots = [selected, 0, 1, 2, 3, 4, 5, 6, 7, 8];
    const idle = slots.find(slot => !held(slot)) ?? slots.find(slot => !USED.test(held(slot)));
    if (idle !== undefined) await selectSlot(ctx, idle);
    else if (await freeHand(ctx)) return `Everything in your hotbar could be used up by the click, such as the ${held(selected)}, and your inventory is full.`;
    return null;
}

/** Opens the screen of a trader and works in it. @returns {Promise<*>} what fn gives, or undefined when the task has failed. */
async function atTrader(ctx, target, fn) {
    const known = ctx.body.memory.entity(target.entity_id);
    if (known && !TRADERS.includes(known.type)) return void ctx.fail(`Entity ${target.entity_id} is a ${known.player ? 'player' : known.type}, not a villager.`);
    if (known?.sleeping && Date.now() - known.seen_at < LATELY) return void ctx.fail(ASLEEP); // a click on the bed would be the next thing
    const unsafe = await safeHand(ctx);
    if (unsafe) return void ctx.fail(unsafe);
    const visitor = await visit(ctx, target);
    if (!visitor) return undefined;
    const { type } = visitor.track.at;
    if (!TRADERS.includes(type)) return void ctx.fail(`Entity ${target.entity_id} is a ${type}, not a villager.`);
    if (visitor.track.at.sleeping) return void ctx.fail(ASLEEP);
    let screen = await clickOpen(ctx);
    if (!screen) {
        const problem = await visitor.reach(); // it may have walked on
        if (problem) return void ctx.fail(`You did not get to ${visitor.track.name}: ${problem}.`);
        if (visitor.track.at.sleeping) return void ctx.fail(ASLEEP);
        screen = await clickOpen(ctx);
    }
    if (!screen) return void ctx.fail(`${visitor.track.name} does not trade: no screen opened, though you clicked twice. Villagers without a profession and children do not, nor one that somebody else trades with.`);
    return inScreen(ctx, () => Promise.resolve(screen), async work => {
        if (screen.type !== 'merchant') return void ctx.fail('Something else opened, which you closed again.');
        if (!await work.until(() => work.screen.offers?.length, OFFER_STATES)) return void ctx.fail(`${visitor.track.name} has nothing to trade.`);
        return fn(work, visitor.track.name);
    });
}

/** Task: see what a villager offers. Params: villager. */
export async function showVillagerTrades(ctx, { villager }) {
    await atTrader(ctx, villager, (work, name) => {
        tell(ctx, villager, work.screen.offers);
        ctx.log(`${name} gives:\n${work.screen.offers.map(offerText).join('\n')}`);
        return Promise.resolve();
    });
}

/** Task: make a trade some number of times. Params: villager, index, num. */
export async function tradeWithVillager(ctx, { villager, index, num = 1 }) {
    if (num < 1) return ctx.log('You had made all of these trades already when it was cut off.');
    const before = await itemCounts(ctx);
    const deal = { trades: null };
    try {
        await trade(ctx, { villager, index, num }, before, deal);
    } catch (error) {
        const done = deal.trades ? await deal.trades.cut(before) : 0;
        if (done) {
            ctx.log(`You made ${done} of ${num} trades before it ended.`);
            ctx.left({ num: num - done }); // or /bot resume makes them all again
        }
        throw error;
    }
}

/** @param {Object} deal - gets the trades that are being made. */
async function trade(ctx, { villager, index, num }, before, deal) {
    const made = await atTrader(ctx, villager, async work => {
        const { offers } = work.screen;
        const offer = offers[index - 1];
        const told = shown.get(ctx.body)?.get(villager.entity_id)?.[index - 1] ?? offer;
        tell(ctx, villager, offers);
        if (!offer) return void ctx.fail(`There is no trade ${index}. There are ${work.screen.offers.length}:\n${work.screen.offers.map(offerText).join('\n')}`);
        const trades = deal.trades = new Trades(ctx, work, index - 1, told);
        const problem = await trades.make(num);
        tell(ctx, villager, work.screen.offers);
        await work.settle(); // the server may take them back
        return { offer, problem, done: trades.done };
    });
    if (!made) return;
    const { offer, problem, done } = made;
    // what was left of the payment comes back when the screen closes
    let changed = {};
    const paid = offer.costs.reduce((sum, { name, count }) => ({ ...sum, [name]: (sum[name] ?? 0) + count * done }), {});
    for (let i = 0; i < TAKES; i++) {
        const now = await itemCounts(ctx);
        changed = Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(now)])].map(name => [name, (now[name] ?? 0) - (before[name] ?? 0)]));
        // the price can go up in between, and never by what is still on its way back
        if (Object.entries(paid).every(([name, count]) => name === offer.result.name || -(changed[name] ?? 0) <= count)) break;
        await ctx.nextState();
    }
    const got = listed(Object.fromEntries(Object.entries(changed).filter(([, count]) => count > 0)));
    const gave = listed(Object.fromEntries(Object.entries(changed).filter(([, count]) => count < 0).map(([name, count]) => [name, -count])));
    // something else that was picked up meanwhile is no sign of a trade
    const kept = (changed[offer.result.name] ?? 0) > 0;
    if (kept) ctx.log(`You traded ${done === 1 ? 'once' : `${done} times`}: you gave ${gave || 'nothing'} and got ${got || 'nothing'}.`);
    if (problem) ctx.fail(`${done ? `That was ${done} of ${num} trades` : 'You traded nothing'}: ${problem}.`);
    else if (!kept) ctx.fail('The server did not allow it.');
}

class Trades {
    /** @param {Object} told - the offer as the driver knows it. */
    constructor(ctx, work, index, told) {
        Object.assign(this, { ctx, work, index, told, done: 0, pressing: false });
    }

    /** How many were made when it was cut off, also when that was in the middle of a press. */
    async cut(before) {
        const { body } = this.ctx;
        for (let i = 0; !body.has_control && i < COMES_BACK; i++) await body.nextState().catch(() => {});
        if (!this.pressing) return this.done;
        const { result: { name, count }, costs } = this.offer;
        const each = count - costs.reduce((sum, cost) => sum + (cost.name === name ? cost.count : 0), 0);
        const got = await body.inventory().then(({ items }) => items.reduce((sum, item) => sum + (item.name === name ? item.count : 0), 0) - (before[name] ?? 0), () => 0);
        return this.done + (got >= (this.done + 1) * each ? 1 : 0);
    }

    get offer() {
        return this.work.screen.offers[this.index];
    }

    /** What is ready to be taken. It shows only once enough is paid. */
    get ready() {
        const { work, offer } = this;
        const [result] = work.stacks(['result']);
        const paid = work.stacks(['payment']);
        const enough = offer.costs.every(({ name, count }) => paid.some(stack => stack.name === name && stack.count >= count));
        return enough && result && result.kind === offer.result.kind ? result : null;
    }

    /** @returns {Promise<string | null>} why it made fewer than asked for. */
    async make(num) {
        const { work } = this;
        for (let misses = 0; this.done < num;) {
            const { offer } = this;
            if (isWorse(offer, this.told)) return `it is not the trade you know any more, but ${offerText(offer, this.index)}. Ask for it again if that is what you want`;
            if (offer.out_of_stock) return 'it is sold out for now';
            if (misses >= TRIES) return 'the trade did not go through';
            if (!this.ready) {
                const short = this._short();
                if (short) return `you have not enough: it takes ${offer.costs.map(stackText).join(' and ')}, and you have ${short}`;
                if (!await work.putDown(PLAYER)) return 'your inventory is full';
                await work.pressOffer(this.index);
                if (!await work.until(() => this.ready, TAKES)) {
                    misses++;
                    continue;
                }
            }
            const { ready } = this;
            if (work.carried && !(alike(work.carried, ready) && work.carried.count + ready.count <= work.carried.max) && !await work.putDown(PLAYER)) return 'your inventory is full';
            const had = work.carried?.count ?? 0;
            if (!this._fits({ ...ready, count: had + ready.count })) return 'your inventory is full';
            this.pressing = true;
            await work.press(ready.index);
            this.pressing = false;
            if (await work.until(() => work.carried?.kind === ready.kind && work.carried.count === had + ready.count, TAKES)) {
                this.done++;
                misses = 0;
            } else {
                misses++;
            }
        }
        return null;
    }

    /** What one has of the price, when that is not enough. */
    _short() {
        const { work, offer } = this;
        const has = (name) => work.count([...PLAYER, 'payment'], name);
        const names = [...new Set(offer.costs.map(({ name }) => name))];
        const takes = (name) => offer.costs.filter(cost => cost.name === name).reduce((sum, { count }) => sum + count, 0);
        return names.every(name => has(name) >= takes(name)) ? null : names.map(name => `${has(name)} ${name}`).join(' and ');
    }

    /** Whether the inventory has room for a stack and for what is left of the payment, which comes back at the end. */
    _fits(stack) {
        const slots = this.work.screen.slots.filter(({ container }) => PLAYER.includes(container)).map(slot => ({ ...slot }));
        for (const { ...back } of [stack, ...this.work.stacks(['payment'])]) {
            for (const slot of slots) {
                if (!slot.count || !alike(slot, back)) continue;
                const put = Math.min(back.count, slot.max - slot.count);
                slot.count += put;
                back.count -= put;
            }
            if (!back.count) continue;
            const free = slots.find(slot => !slot.count);
            if (!free) return false;
            Object.assign(free, back);
        }
        return true;
    }
}
