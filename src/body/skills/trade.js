import { itemCounts, selectSlot } from './hands.js';
import { listed } from './items.js';
import { clickOpen } from './container.js';
import { PLAYER, alike, inScreen } from './screen.js';
import { visit } from './creature.js';

// Trading, by clicking the offer and taking what comes of it.

const TRADERS = ['villager', 'wandering_trader'];
const NAMES = /spawn_egg$|^(name_tag|lead)$/; // would be used on the villager instead
const OFFER_STATES = 40; // the offers come after the screen
const TAKES = 20; // states for the server to fill the slots
const TRIES = 3;

const stackText = ({ name, count, enchantments }) => `${count} ${name}${enchantments ? ` (${Object.entries(enchantments).map(([what, level]) => `${what} ${level}`).join(', ')})` : ''}`;
const offerText = ({ costs, result, out_of_stock }, i) => `${i + 1}. ${stackText(result)} for ${costs.map(stackText).join(' and ')}${out_of_stock ? ' (sold out for now)' : ''}`;

/** Opens the screen of a trader and works in it. @returns {Promise<*>} what fn gives, or undefined when the task has failed. */
async function atTrader(ctx, target, fn) {
    const known = ctx.body.memory.entity(target.entity_id);
    if (known && !TRADERS.includes(known.type)) return void ctx.fail(`Entity ${target.entity_id} is a ${known.player ? 'player' : known.type}, not a villager.`);
    const { items, selected } = await ctx.body.inventory();
    ctx.check();
    const named = (slot) => NAMES.test(items.find(item => item.slot === slot)?.name ?? '');
    if (named(selected)) await selectSlot(ctx, [0, 1, 2, 3, 4, 5, 6, 7, 8].find(slot => !named(slot)) ?? selected);
    const visitor = await visit(ctx, target);
    if (!visitor) return undefined;
    const { type } = visitor.track.at;
    if (!TRADERS.includes(type)) return void ctx.fail(`Entity ${target.entity_id} is a ${type}, not a villager.`);
    let screen = await clickOpen(ctx);
    if (!screen) {
        const problem = await visitor.reach(); // it may have walked on
        if (problem) return void ctx.fail(`You did not get to ${visitor.track.name}: ${problem}.`);
        screen = await clickOpen(ctx);
    }
    if (!screen) return void ctx.fail(`${visitor.track.name} does not trade: no screen opened, though you clicked twice. Villagers without a profession, children and those asleep do not.`);
    return inScreen(ctx, () => Promise.resolve(screen), async work => {
        if (screen.type !== 'merchant') return void ctx.fail('Something else opened, which you closed again.');
        if (!await work.until(() => work.screen.offers?.length, OFFER_STATES)) return void ctx.fail(`${visitor.track.name} has nothing to trade.`);
        return fn(work, visitor.track.name);
    });
}

/** Task: see what a villager offers. Params: villager. */
export async function showVillagerTrades(ctx, { villager }) {
    await atTrader(ctx, villager, (work, name) => {
        ctx.log(`${name} gives:\n${work.screen.offers.map(offerText).join('\n')}`);
        return Promise.resolve();
    });
}

/** Task: make a trade some number of times. Params: villager, index, num. */
export async function tradeWithVillager(ctx, { villager, index, num = 1 }) {
    const before = await itemCounts(ctx);
    const made = await atTrader(ctx, villager, async work => {
        const offer = work.screen.offers[index - 1];
        if (!offer) return void ctx.fail(`There is no trade ${index}. There are ${work.screen.offers.length}:\n${work.screen.offers.map(offerText).join('\n')}`);
        const trades = new Trades(ctx, work, index - 1);
        const problem = await trades.make(num);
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
    if (got || gave) ctx.log(`You traded ${done === 1 ? 'once' : `${done} times`}: you gave ${gave || 'nothing'} and got ${got || 'nothing'}.`);
    if (problem) ctx.fail(`${done ? `That was ${done} of ${num} trades` : 'You traded nothing'}: ${problem}.`);
    else if (!got) ctx.fail('The server did not allow it.');
}

class Trades {
    constructor(ctx, work, index) {
        Object.assign(this, { ctx, work, index, done: 0 });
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
            await work.press(ready.index);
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
