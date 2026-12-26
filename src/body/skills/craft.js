import { HOTBAR, itemCounts, middleOf, placeText, plain } from './hands.js';
import { atBlock, given, knowsOf, search } from './container.js';
import { toHotbar } from './items.js';
import { placeOnGround } from './use.js';
import { distance } from './look.js';
import { PLAYER, REFUSED, inInventory } from './screen.js';
import { FUEL, SMELTING, groups, lacking, needs, planText, recipesFor, withParts } from '../recipes.js';

// Crafting and smelting, by putting the items into the slots.

const TABLE = 'crafting_table';
const AROUND = 32; // blocks to a table it knows
const FURNACES = ['furnace', 'blast_furnace', 'smoker'];
const STACK = 64;
const RESULT_STATES = 60; // the server works out the result, and may be far away
const ONE_SMELT = 200; // ticks
const LOOK_EVERY = 10; // states between looks at a furnace
const MAX_TABLES = 3;
const APART = 4; // blocks. Tables nearer to each other are mostly behind the same wall
const CLEAR_TRIES = 3;
const COLD = 60; // states without a fire that mean that it is out

// what stays of an item when it is crafted with, and how many of that go into a slot
const REMAINS = { honey_bottle: ['glass_bottle', 64], dragon_breath: ['glass_bottle', 64], milk_bucket: ['bucket', 16], water_bucket: ['bucket', 16], lava_bucket: ['bucket', 16] };

const total = (counts) => Object.values(counts).reduce((sum, count) => sum + count, 0);

/** How to make an item from an inventory, in words. */
export function craftingPlan({ items }, item_name, num = 1) {
    const have = {};
    for (const { name, count } of items) have[name] = (have[name] ?? 0) + count;
    return planText(plain(item_name), num, have);
}

// ---- crafting ----

/**
 * Which stacks go into which cells for as many crafts at once as can be: {times, cells: [{kind, cell}]}, or null.
 * @param {Object[]} stacks - as the screen has them.
 */
export function layOut(recipe, stacks, wanted) {
    const kinds = new Map();
    for (const { kind, name, count, max, plain: ordinary } of stacks) {
        if (!kinds.has(kind)) kinds.set(kind, { kind, name, count: 0, max, plain: ordinary, cells: 0 });
        kinds.get(kind).count += count;
    }
    const cells = [];
    for (const group of groups(recipe)) {
        const fits = [...kinds.values()].filter(({ name }) => group.options.includes(name)).sort((a, b) => b.plain - a.plain);
        // one kind for all of them if there is enough of it, else whatever there is
        const enough = fits.find(({ count, cells: used }) => count >= (used + group.cells.length) * wanted) ?? fits.find(({ count, cells: used }) => count >= used + group.cells.length);
        for (const cell of group.cells) {
            const kind = enough ?? fits.filter(({ count, cells: used }) => count > used).sort((a, b) => b.plain - a.plain || (b.count - b.cells) - (a.count - a.cells))[0];
            if (!kind) return null;
            kind.cells++;
            cells.push({ kind: kind.kind, cell });
        }
    }
    const used = [...kinds.values()].filter(kind => kind.cells);
    const times = Math.min(wanted, ...used.map(({ count, cells: n, max }) => Math.min(max, Math.floor(count / n))));
    return { times, cells };
}

/** The slot of a cell of the grid. */
const slotIn = (work, { row, column }) => 1 + row * (work.screen.type === 'crafting' ? 3 : 2) + column;

/** Puts a number of each kind into its cells of the grid. */
async function fill(work, layout, times) {
    for (const kind of new Set(layout.cells.map(cell => cell.kind))) {
        const slots = layout.cells.filter(cell => cell.kind === kind).map(({ cell }) => slotIn(work, cell));
        const lacks = () => slots.filter(slot => work.slot(slot).count < times);
        while (lacks().length) {
            const need = lacks().reduce((sum, slot) => sum + times - work.slot(slot).count, 0);
            const stacks = work.stacks(PLAYER).filter(stack => stack.kind === kind).sort((a, b) => a.count - b.count);
            const from = stacks.find(({ count }) => count >= need) ?? stacks.at(-1);
            if (!from) throw new Error('The items to craft with are not where they were.');
            await work.click(from.index);
            for (const slot of lacks()) {
                if (!work.carried) break;
                const more = times - work.slot(slot).count;
                if (work.carried.count <= more) await work.click(slot);
                else await work.click(slot, 'right', more);
            }
            if (work.carried) await work.click(from.index);
        }
    }
}

/** Puts back what is in the grid, but for what belongs to a layout. */
async function clearGrid(work, layout = { cells: [] }, times = 0) {
    const belongs = (stack) => stack.count <= times && layout.cells.some(({ kind, cell }) => kind === stack.kind && slotIn(work, cell) === stack.index);
    const wrong = () => work.stacks(['grid']).filter(stack => !belongs(stack));
    for (let i = 0; i < 3 && wrong().length; i++) {
        for (const { index } of wrong()) await work.press(index, { shift: true });
        await work.until(() => !wrong().length, 10);
    }
}

/** How many of these crafts can come out with room for the results and for what is left over, such as empty bottles. */
function roomFor(work, times) {
    const result = work.slot(0);
    const rests = work.stacks(['grid']).filter(({ name }) => REMAINS[name]).map(({ name }) => REMAINS[name]);
    const fits = (crafts) => {
        const free = work.screen.slots.filter(slot => PLAYER.includes(slot.container)).map(({ name, count, max, plain: ordinary }) => ({ name, count, max, ordinary }));
        const put = (name, count, max, same) => {
            for (const slot of free.filter(same).concat(free.filter(slot => !slot.count))) {
                const more = Math.min(count, max - slot.count);
                if (more <= 0) continue;
                Object.assign(slot, { name, count: slot.count + more, max, ordinary: true });
                count -= more;
            }
            return !count;
        };
        const like = (name) => (slot) => slot.count && slot.ordinary && slot.name === name;
        return rests.every(([name, max]) => put(name, crafts, max, like(name))) && put(result.name, crafts * result.count, result.max, like(result.name));
    };
    while (times && !fits(times)) times--;
    return times;
}

/** The stacks without a number of some items, which are kept for something else. */
function without(stacks, keep) {
    const left = { ...keep };
    return stacks.map(stack => {
        const kept = Math.min(stack.count, left[stack.name] ?? 0);
        if (kept) left[stack.name] -= kept;
        return { ...stack, count: stack.count - kept };
    }).filter(({ count }) => count);
}

/** Crafts in the open screen. keep: {item: count} not to use up. @returns {Promise<{made: number, problem: string | null}>} made counts crafts. */
async function craftIn(work, recipe, item, num, keep = {}) {
    let made = 0;
    let limit = STACK;
    let misses = 0;
    // a slip can take a result out too, so what is there counts, unless crafting uses up the item itself
    const start = work.count(PLAYER, item);
    const uses_itself = recipe.cells.some(({ options }) => options.includes(item));
    const recount = () => { if (!uses_itself) made = Math.max(made, Math.floor((work.count(PLAYER, item) - start) / recipe.count)); };
    while (made < num) {
        await clearGrid(work);
        recount();
        if (made >= num) break;
        const layout = layOut(recipe, without(work.stacks(PLAYER), keep), Math.min(num - made, limit));
        if (!layout) return { made, problem: 'missing' };
        const { times } = layout;
        await work.retry(async () => {
            await clearGrid(work, layout, times); // what is right already stays
            await fill(work, layout, times);
        });
        const right = () => work.slot(0).name === item && work.slot(0).count === recipe.count;
        if (!await work.until(right, RESULT_STATES)) {
            await clearGrid(work);
            if (++misses < 5) continue;
            return { made, problem: `The game shows ${work.slot(0).name ?? 'no result'} for it` };
        }
        // what does not fit when it is taken out with shift would be dropped
        const room = roomFor(work, times);
        if (room < times) {
            await clearGrid(work);
            if (times === 1) return { made, problem: 'Your inventory is full, so there is no room for what comes out' };
            limit = Math.max(1, Math.min(room, times - 1));
            continue;
        }
        const before = work.count(PLAYER, item);
        await work.press(0, { shift: true });
        const got = () => Math.floor((work.count(PLAYER, item) - before) / recipe.count);
        await work.until(() => got() >= times, RESULT_STATES);
        made += got();
        recount();
        if (got() < times && ++misses >= 5) return { made, problem: 'The result does not come out' };
    }
    await clearGrid(work);
    return { made, problem: null };
}

/** The least work to craft in this way: what is made before it, and the walk to a table. */
const effort = ({ recipe, steps }) => steps.length + (recipe.size === 3 ? 1 : 0);

/** The recipe with the fewest steps that can be made, else the one that lacks the least: {recipe, steps, missing}. own: whether it takes a table of the player's own. */
function choose(recipes, have, num, own) {
    const total_of = (lacks) => lacks.reduce((sum, { count }) => sum + count, 0);
    const rated = recipes.map(recipe => {
        if (!own || recipe.size === 2) return { recipe, ...withParts(recipe, num, have) };
        // the one that is placed is no ingredient
        return { recipe, ...have[TABLE] ? withParts(recipe, num, { ...have, [TABLE]: have[TABLE] - 1 }) : withParts(recipe, num, have, true) };
    });
    return rated.sort((a, b) => !!a.missing.length - !!b.missing.length || total_of(a.missing) - total_of(b.missing) || effort(a) - effort(b) || a.recipe.size - b.recipe.size)[0];
}

/** How many times it could be crafted, for num that is too many. */
function mostTimes(recipes, have, num, own) {
    let [can, cannot] = [0, num];
    while (cannot - can > 1) {
        const half = Math.floor((can + cannot) / 2);
        if (choose(recipes, have, half, own).missing.length) cannot = half;
        else can = half;
    }
    return can;
}

/** What can be put into the slots of a recipe: neither what is worn nor what is in the off hand. */
async function bag(ctx, slots = 36) {
    const { items } = await ctx.body.inventory();
    ctx.check();
    const have = {};
    for (const { slot, name, count } of items) if (slot < slots) have[name] = (have[name] ?? 0) + count;
    return have;
}

/** Crafting one thing, with the planks, sticks and table it takes. */
class Craft {
    constructor(ctx, item, num) {
        this.ctx = ctx;
        this.item = item;
        this.num = num;
        this.recipes = recipesFor(item);
        this.parts = {}; // what was made on the way, as {name: count}
        this.table = null; // the one it was crafted at: {block, own}
        this.crafts = 0;
        this.had = 0; // of the item, before
        this.placing = null; // where it is about to place its own table
    }

    /** Says why not, with nothing touched, when something is missing. @returns {Promise<{recipe, steps} | null>} */
    async plan() {
        const { ctx, item, num, recipes } = this;
        const have = await bag(ctx);
        // the head turns for a table only once there is something to craft at it
        this.known = recipes.some(({ size }) => size === 3) && await knowsOf(ctx, [TABLE], AROUND);
        const makes = () => !this.known && !have[TABLE];
        let best = choose(recipes, have, num, !this.known);
        let looked = '';
        if (best.missing.length && makes() && !choose(recipes, have, num, false).missing.length) {
            this.known = (await search(ctx, [TABLE], AROUND)).length > 0;
            looked = this.known ? '' : ' You looked around and see no crafting table.';
            best = choose(recipes, have, num, !this.known);
        }
        if (!best.missing.length) return best;
        if (!choose(recipes, await bag(ctx, 41), num, !this.known).missing.length) {
            ctx.fail(`You could not craft ${item}: some of what it takes is in your off hand. Take it in hand with equip first.`);
            return null;
        }
        const most = mostTimes(recipes, have, num, !this.known);
        const at = best.recipe.size === 2 ? '' : makes() ? ', at a crafting table, which takes 4 planks of any kind' : ', at a crafting table';
        ctx.fail(`You cannot craft ${item}${num > 1 ? ` ${num} times` : ''}, and made nothing. It takes ${needs(best.recipe)}${num > 1 ? ' each time' : ''}${at}.${looked} ` +
            `You still need ${lacking(best.missing)}.${most ? ` What you have is enough for ${most} times.` : ''}`);
        return null;
    }

    /** Does the steps before the craft, and the craft too when it needs no table, in one opening of the inventory. @returns {Promise<string | null>} why it stopped. */
    async byHand({ recipe, steps }) {
        const { ctx, item, num } = this;
        const here = recipe.size === 2;
        const { items, selected } = await ctx.body.inventory();
        ctx.check();
        const tables = items.filter(({ name, slot }) => name === TABLE && slot < 36).sort((a, b) => a.slot - b.slot);
        const carried = tables.find(({ plain: ordinary }) => ordinary) ?? tables[0];
        const takes_up = !here && !this.known && !(carried?.slot < HOTBAR); // the table to be placed, which has to be in the hotbar
        if (!here && !steps.length && !takes_up) return null;
        return inInventory(ctx, async work => {
            for (const step of steps) {
                const { made, problem } = await craftIn(work, step.recipe, step.item, step.times, step.keep);
                if (made) this.parts[step.item] = (this.parts[step.item] ?? 0) + made * step.recipe.count;
                if (made < step.times) return `the ${step.item} for it did not get made: ${this.why(problem)}`;
            }
            if (takes_up && await toHotbar(work, TABLE, selected, true) === null) return `the ${TABLE} is not where it was`;
            return here ? this.take(await craftIn(work, recipe, item, num)) : null;
        });
    }

    why(problem) {
        return problem === 'missing' ? 'what it takes is not there any more' : problem;
    }

    take({ made, problem }) {
        this.crafts = made;
        return made < this.num ? this.why(problem) : null;
    }

    /** Crafts at a table: one it knows, else its own, which it places. */
    async atTable(recipe) {
        const { ctx, item, num } = this;
        const work = (screen) => craftIn(screen, recipe, item, num);
        const problems = [];
        // when the one it knows is gone it looks round for another only if it cannot make one
        const needed = this.known && choose([recipe], await bag(ctx), num, true).missing.length > 0;
        for (let tables = this.known ? await search(ctx, [TABLE], AROUND, [], undefined, needed) : []; tables.length && problems.length < MAX_TABLES;) {
            const [table] = tables;
            const { problem, result } = await atBlock(ctx, table, ['crafting'], work);
            if (result) {
                this.table = { block: table.block };
                return this.take(result);
            }
            problems.push(problem);
            tables = tables.filter(({ point }) => distance(point, table.point) > APART);
        }
        if (this.known) { // it was gone, or could not be used
            this.known = false;
            const again = choose([recipe], await bag(ctx), num, true);
            if (again.missing.length) return [...problems, `To make one of your own you still need ${lacking(again.missing)}`].join(' ');
            const problem = await this.byHand(again);
            if (problem) return problem;
        }
        const { problem: unplaced, spot } = await placeOnGround(ctx, TABLE, at => { this.placing = at; });
        if (unplaced) return [...problems, unplaced].join(' ');
        this.table = { block: spot, own: true };
        const { problem, result } = await atBlock(ctx, { name: TABLE, block: spot, point: middleOf(spot), named: true }, ['crafting'], work);
        return result ? this.take(result) : problem;
    }

    /** Tells what there is when it was cut off at any point, by a stop or an error. Nothing here may wait for the controls. */
    async cutOff({ count }) {
        const { ctx: { body }, item } = this;
        if (!this.table && this.placing) { // the table can stand there though it did not come to see that it does
            const [there] = await body.blocksAt([this.placing]).catch(() => []);
            if ((there ?? body.memory.get(...this.placing))?.name === TABLE) this.table = { block: this.placing, own: true };
        }
        const has = await body.inventory().then(({ items }) => items.reduce((sum, { name, count }) => sum + (name === item ? count : 0), 0), () => null);
        if (has > this.had) this.ctx.left({ num: this.num - Math.floor((has - this.had) / count) }); // or what goes on with it makes them all again
        if (!(has > this.had) && !this.table && !Object.keys(this.parts).length) return;
        const now = has === null ? '' : ` You had ${this.had} ${item} before, and have ${has} now.`;
        this.ctx.log(`Crafting ${item} was cut off.${now}${this.onTheWay({})}`); // what is there now is not all there was: some may be on its way back
    }

    /** What it made on the way, what is left of that, and where the table stands. have: what there is now. */
    onTheWay(have) {
        const parts = Object.entries(this.parts);
        const left = parts.map(([name]) => [name, have[name] ?? 0]).filter(([name, count]) => count && name !== this.item);
        const words = (some) => some.map(([name, count]) => `${count} ${name}`).join(', ');
        return [
            parts.length ? ` Made for it: ${words(parts)}.` : '',
            left.length ? ` Of these you have left: ${words(left)}.` : '',
            this.table ? ` ${this.table.own ? 'You placed a crafting table, and it stands' : 'The crafting table you used stands'} at ${placeText(this.table.block)}.` : '',
        ].join('');
    }
}

/** Task: craft something a number of times, with the planks, sticks and table that takes. Params: recipe_name, num. */
export async function craftRecipe(ctx, { recipe_name, num = 1 }) {
    const item = plain(recipe_name);
    if (num < 1) return ctx.log(`You had crafted all the ${item} already when it was cut off.`);
    const craft = new Craft(ctx, item, num);
    if (!craft.recipes.length) return ctx.fail(`There is no crafting recipe for ${item}.`);
    const plan = await craft.plan();
    if (!plan) return;
    craft.had = (await itemCounts(ctx))[item] ?? 0;
    let problem;
    try {
        problem = await craft.byHand(plan) ?? (plan.recipe.size === 3 ? await craft.atTable(plan.recipe) : null);
    } catch (error) {
        await craft.cutOff(plan.recipe);
        throw error;
    }
    const have = await itemCounts(ctx);
    const text = `You crafted ${craft.crafts * plan.recipe.count} ${item}, and have ${have[item] ?? 0} now.`;
    if (!problem) return ctx.log(text + craft.onTheWay(have));
    ctx.fail(`${craft.crafts ? text : `You could not craft ${item}.`} It stopped there: ${problem.replace(/\.$/, '')}.${craft.onTheWay(have)}`);
}

// ---- smelting ----

// the best to burn first. Things with a better use are not burned, and lava only when nothing else is there
const BURN = [/^(coal|charcoal)$/, /^dried_kelp_block$/, /_planks$/, /(_log|_wood)$/, /^bamboo_block$/, /_slab$/, /^stick$/, /^bamboo$/, /_sapling$/, /^coal_block$/, /^blaze_rod$/, /^lava_bucket$/];

/** What to burn to smelt a number of items: {name, count}, or null. kept: {item: count} not to burn. */
export function chooseFuel(have, smelts, kept = {}) {
    for (const kind of BURN) {
        for (const [name, count] of Object.entries(have)) {
            if (!kind.test(name) || !FUEL[name]) continue;
            const need = Math.ceil(smelts / FUEL[name]);
            if (need <= STACK && count - (kept[name] ?? 0) >= need) return { name, count: need };
        }
    }
    return null;
}

async function furnaceFor(ctx, furnace) {
    if (furnace) return given(ctx, furnace, FURNACES, 'a furnace');
    const [place] = await search(ctx, ['furnace'], 32);
    if (place) return { place };
    const { furnace: own } = await itemCounts(ctx);
    return { problem: `You looked around and see no furnace. ${own ? 'You have one: place it with placeHere.' : 'Craft one from 8 cobblestone and place it with placeHere.'}` };
}

const inFurnace = (work, part) => work.screen.slots.find(slot => slot.container === part);

/** Takes everything out of one slot of a furnace. @returns {Promise<Object>} what came out, as {name: count} */
async function takeOut(work, part) {
    const { name, count } = inFurnace(work, part);
    if (!count) return {};
    const taken = await work.transfer(name, count, [part], PLAYER, true);
    return taken ? { [name]: taken } : {};
}

/** Waits for a number of smelted items. @returns {Promise<string | null>} why it ended early. */
async function waitForSmelting(ctx, work, result, num) {
    let cold = 0;
    const slowest = num * ONE_SMELT * 1.5 + 200;
    for (let i = 0; i < slowest; i += LOOK_EVERY) {
        const output = inFurnace(work, 'output');
        if (output.name === result && output.count >= num) return null;
        cold = work.screen.lit ? 0 : cold + LOOK_EVERY;
        if (cold > COLD) return 'The fire went out';
        for (let j = 0; j < LOOK_EVERY; j++) await ctx.nextState();
        await work.read();
    }
    return 'It took too long';
}

/** Task: smelt items and wait for them. Params: item_name, num, furnace. */
export async function smeltItem(ctx, { item_name, num = 1, furnace }) {
    const item = plain(item_name);
    const result = Object.hasOwn(SMELTING, item) ? SMELTING[item] : null;
    if (!result) {
        const raw = SMELTING[`raw_${item.replace(/_ingot$/, '')}`] ? ` Smelt raw_${item.replace(/_ingot$/, '')}.` : '';
        return ctx.fail(`${item} cannot be smelted.${raw}`);
    }
    const have = await itemCounts(ctx);
    if ((have[item] ?? 0) < num) return ctx.fail(`You have ${have[item] ?? 0} ${item}, not ${num}.`);
    const { place, problem: none } = await furnaceFor(ctx, furnace);
    if (none) return ctx.fail(none);
    const where = `the ${place.name} at ${placeText(place.block)}`;

    const { problem, result: end } = await atBlock(ctx, place, FURNACES, async work => {
        const left = await takeOut(work, 'output');
        if (total(left)) ctx.log(`You took ${total(left)} ${Object.keys(left)[0]} that lay ready in ${where}.`);
        const input = inFurnace(work, 'input');
        if (input.count && work.screen.lit) return { problem: `The furnace is busy with ${input.count} ${input.name}. Wait for it, use another, or empty it with clearFurnace` };
        const cold = await takeOut(work, 'input');
        if (total(cold)) ctx.log(`You took ${total(cold)} ${Object.keys(cold)[0]} that lay in the cold furnace.`);
        if (inFurnace(work, 'input').count || inFurnace(work, 'output').count) return { problem: 'Your inventory is full, so the furnace cannot be emptied' };

        let made = 0;
        while (made < num) {
            const batch = Math.min(STACK, num - made);
            const fuel = inFurnace(work, 'fuel');
            const lacks = batch - fuel.count * (FUEL[fuel.name] ?? 0);
            if (lacks > 0) {
                const own = {};
                for (const { name, count } of work.stacks(PLAYER)) own[name] = (own[name] ?? 0) + count;
                if (fuel.count) own[fuel.name] = (own[fuel.name] ?? 0) + fuel.count;
                const burn = chooseFuel(own, batch, { [item]: batch });
                if (!burn) return { made, problem: `You have not enough fuel for ${batch} ${item}. ${Math.ceil(batch / 8)} coal or charcoal would do, or ${Math.ceil(batch / 1.5)} planks` };
                if (fuel.count && fuel.name !== burn.name) await takeOut(work, 'fuel');
                const more = burn.count - inFurnace(work, 'fuel').count;
                if (more > 0 && await work.transfer(burn.name, more, PLAYER, ['fuel']) < more) return { made, problem: `The ${burn.name} did not go into the furnace` };
                ctx.log(`You put ${more} ${burn.name} in ${where} as fuel.`);
            }
            const put = await work.transfer(item, batch, PLAYER, ['input']);
            // told now, so that it is known where they are if the owner takes over
            ctx.log(`You put ${put} ${item} in ${where}.`);
            if (put < batch) return { made, problem: `Only ${put} ${item} went into the furnace` };
            const early = await waitForSmelting(ctx, work, result, batch);
            const got = await takeOut(work, 'output');
            if (inFurnace(work, 'fuel').name === 'bucket') {
                const back = total(await takeOut(work, 'fuel'));
                ctx.log(back ? 'You took the empty bucket back.' : 'The empty bucket is still in the furnace, because your inventory is full.');
            }
            made += got[result] ?? 0;
            if (early) {
                const back = await takeOut(work, 'input');
                return { made, problem: `${early}${total(back) ? `. You took the other ${total(back)} ${item} back` : ''}` };
            }
            if (total(got) < batch) return { made, problem: 'Your inventory is full, and the rest is still in the furnace' };
        }
        return { made, problem: null };
    });
    if (problem) return ctx.fail(problem);
    const text = `You smelted ${end.made ?? 0} ${result}, and have ${(await itemCounts(ctx))[result] ?? 0} now.`;
    if (end.problem) ctx.fail(`${end.made ? text + ' ' : ''}${end.problem}.`);
    else ctx.log(text);
}

/** Task: take everything out of a furnace. Params: furnace. */
export async function clearFurnace(ctx, { furnace }) {
    const { place, problem: none } = furnace ? await given(ctx, furnace, FURNACES, 'a furnace') : { place: (await search(ctx, FURNACES, 32))[0] };
    if (none || !place) return ctx.fail(none ?? 'You looked around and see no furnace.');
    const { problem, result } = await atBlock(ctx, place, FURNACES, async work => {
        const parts = ['output', 'input', 'fuel'];
        const before = work.owned();
        const names = new Set();
        const left = () => work.stacks(parts);
        const fits = () => left().some(stack => work.room(PLAYER, stack));
        // more than once, because something may get done between a look and a click. The server's word is waited for each time
        for (let i = 0; i < CLEAR_TRIES && fits(); i++) {
            for (const part of parts) {
                names.add(inFurnace(work, part).name);
                await takeOut(work, part);
            }
            await work.settle();
        }
        const taken = Object.fromEntries([...names].filter(name => name).map(name => [name, work.count(PLAYER, name) - (before[name] ?? 0)]));
        return { taken, left: left().map(stack => ({ ...stack, fits: work.room(PLAYER, stack) > 0 })) };
    });
    if (problem) return ctx.fail(problem);
    const where = `the ${place.name} at ${placeText(place.block)}`;
    const what = Object.entries(result.taken).filter(([, count]) => count > 0).map(([name, count]) => `${count} ${name}`).join(', ');
    ctx.log(what ? `You took ${what} out of ${where}.` : `There was nothing ${result.left.length ? 'taken out of' : 'in'} ${where}.`);
    const rest = (some) => result.left.filter(some).map(({ name, count }) => `${count} ${name}`).join(', ');
    const refused = rest(({ name, fits }) => fits && result.taken[name] <= 0);
    const more = rest(({ name, fits }) => fits && !(result.taken[name] <= 0)); // from a hopper, or it got done after the last look
    const full = rest(({ fits }) => !fits);
    if (refused) ctx.fail(`${REFUSED} ${refused} stayed in the furnace.`);
    if (more) ctx.fail(`More came in meanwhile: ${more} is in the furnace.`);
    if (full) ctx.fail(`Your inventory is full: ${full} stayed in the furnace.`);
}
