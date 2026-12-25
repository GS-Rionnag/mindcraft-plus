import { readFileSync } from 'fs';

// What can be crafted and smelted in Minecraft 26.1.2, from the game's own files (tests/make_recipes.js). minecraft-data
// has crafting recipes too, but knows only the first of several items that would do, such as logs for planks and not
// stripped logs, and it has nothing on smelting.

const data = JSON.parse(readFileSync(new URL('./recipes-26.1.2.json', import.meta.url), 'utf8'));

/** Item: what comes of it in a furnace. */
export const SMELTING = data.smelting;
/** Item: how many items one of it smelts as fuel. */
export const FUEL = data.fuel;

const known = new Map();
/** What will do for an ingredient, an item or "#tag" or a list of them, as names. */
function options(ingredient) {
    const key = String(ingredient);
    if (!known.has(key)) known.set(key, [ingredient].flat().flatMap(name => name.startsWith('#') ? data.tags[name.slice(1)] : [name]));
    return known.get(key);
}

/** A tag in words. Its name is the game's own and often says little, like wooden_tool_materials for planks. */
function tagWords(tag) {
    const names = data.tags[tag];
    if (names.length <= 3) return names.join(' or ');
    const ends = new Set(names.map(name => name.split('_').at(-1)));
    return `${ends.size === 1 ? [...ends][0] : tag} of any kind`;
}

/** An ingredient in words. */
function wording(ingredient) {
    const names = [ingredient].flat();
    if (names.length > 3) return `${names.slice(0, 2).join(' or ')} or the like`;
    return names.map(name => name.startsWith('#') ? tagWords(name.slice(1)) : name).join(' or ');
}

/**
 * The ways to craft an item: [{count, size, cells: [{row, column, options, words}]}]. count is how many one craft gives,
 * and size the grid it needs, 2 or 3. Empty when there is none.
 */
export function recipesFor(item) {
    const recipes = Object.hasOwn(data.crafting, item) ? data.crafting[item] : [];
    return recipes.map(({ count, shape, any }) => {
        const size = shape ? Math.max(shape.length, shape[0].length) : any.length > 4 ? 3 : 2;
        const cell = (ingredient, row, column) => ({ row, column, options: options(ingredient), words: wording(ingredient) });
        const cells = shape ? shape.flatMap((row, y) => row.flatMap((ingredient, x) => ingredient === null ? [] : [cell(ingredient, y, x)]))
            : any.map((ingredient, i) => cell(ingredient, Math.floor(i / Math.max(size, 2)), i % Math.max(size, 2)));
        return { count, size: Math.max(size, 2), cells };
    });
}

/** The cells of a recipe that take the same things: [{options, words, cells}], the choosiest first. */
export function groups(recipe) {
    const found = new Map();
    for (const cell of recipe.cells) {
        if (!found.has(cell.options)) found.set(cell.options, { options: cell.options, words: cell.words, cells: [] });
        found.get(cell.options).cells.push(cell);
    }
    return [...found.values()].sort((a, b) => a.options.length - b.options.length);
}

/** What one craft needs, in words: "3 planks of any kind and 2 stick". */
export const needs = (recipe) => groups(recipe).map(({ words, cells }) => `${cells.length} ${words}`).join(' and ');

/** What a number of crafts lacks: [{words, count}], from {item: count}. */
export function missing(recipe, have, times = 1) {
    const left = { ...have };
    return groups(recipe).flatMap(({ options: fits, words, cells }) => {
        let need = cells.length * times;
        for (const name of fits) {
            const used = Math.min(need, left[name] ?? 0);
            if (used) left[name] -= used;
            need -= used;
        }
        return need ? [{ words, count: need }] : [];
    });
}

// ---- plans ----

// got from the world, though there is also a recipe for them, such as from the block of nine
const GATHERED = new Set(['coal', 'diamond', 'emerald', 'redstone', 'lapis_lazuli', 'quartz', 'raw_iron', 'raw_gold', 'raw_copper', 'wheat', 'string', 'slime_ball',
    'clay_ball', 'leather', 'white_wool', 'snowball', 'glowstone_dust', 'amethyst_shard', 'honey_bottle', 'melon_slice', 'resin_clump', 'sand', 'red_sand', 'gravel',
    'cobblestone', 'cobbled_deepslate', 'nether_wart', 'bone', 'gunpowder', 'red_mushroom', 'brown_mushroom']);
const WORKED = /_(sword|pickaxe|axe|shovel|hoe|spear|helmet|chestplate|leggings|boots|horse_armor|nautilus_armor)$/;

const smelted_from = {};
for (const [from, to] of Object.entries(SMELTING)) if (!WORKED.test(from)) (smelted_from[to] ??= []).push(from);
const ways = new Map();
/** How an item is made: [{count, groups, smelt, size}] */
function waysTo(item) {
    if (!ways.has(item)) {
        const from = smelted_from[item];
        ways.set(item, [
            ...recipesFor(item).map(recipe => ({ count: recipe.count, size: recipe.size, groups: groups(recipe).map(group => ({ options: group.options, need: group.cells.length })) })),
            // raw iron before the ore, which has to be dug with silk touch
            ...from ? [{ count: 1, smelt: true, groups: [{ options: from.toSorted((a, b) => b.startsWith('raw_') - a.startsWith('raw_')), need: 1 }] }] : [],
        ]);
    }
    return ways.get(item);
}

const all_made = [...new Set([...Object.keys(data.crafting), ...Object.keys(smelted_from)])];

/** How many steps each item is away from the ones to start with, at the least. later: items that are to count as so far. */
function steps(start, later = {}) {
    const rank = new Map([...start].map(name => [name, later[name] ?? 0]).filter(([, at]) => at === 0));
    const last = Math.max(0, ...Object.values(later));
    for (let round = 1, more = true; more || round <= last; round++) {
        const reached = all_made.filter(item => !rank.has(item) && waysTo(item).some(way => way.groups.every(group => group.options.some(name => rank.has(name)))));
        for (const item of reached) rank.set(item, round);
        more = reached.length > 0;
        for (const [name, at] of Object.entries(later)) if (at === round) rank.set(name, at);
    }
    return rank;
}

let from_world = null;
function stepsFromWorld() {
    if (!from_world) {
        const ingredients = all_made.flatMap(item => waysTo(item).flatMap(way => way.groups.flatMap(group => group.options)));
        from_world = steps(new Set([...GATHERED, ...ingredients.filter(name => !waysTo(name).length)]), { bamboo: 3 }); // sticks are made from wood
    }
    return from_world;
}

/**
 * How to make a number of an item from {item: count}.
 * @returns {{missing: Object, steps: [{smelt, from: Object, item, count, table}], left: Object}}
 */
export function plan(item, count, have) {
    let stock = Object.fromEntries(Object.entries(have).filter(([, n]) => n > 0));
    const ranks = { have: steps(Object.keys(stock)), world: stepsFromWorld() };
    let result = { missing: {}, steps: [], left: {} };
    const far = (rank, name) => rank.get(name) ?? Infinity;

    const use = (name, need) => {
        const used = Math.min(need, stock[name] ?? 0);
        if (used) stock[name] -= used;
        return used;
    };
    /** Makes some more of an item that is not in stock. by: which ranks lead the way. path: what it is for, not to go in circles. */
    const make = (name, need, by, path = []) => {
        if (by === 'world' || !(far(ranks.have, name) > 0 && far(ranks.have, name) < Infinity)) return makeBy(name, need, 'world', path);
        // a few nuggets in stock are a poor beginning for a block of iron, so see what lacks less
        const before = structuredClone({ stock, result });
        const tried = ['have', 'world'].map(way => {
            ({ stock, result } = structuredClone(before));
            makeBy(name, need, way, path);
            return { stock, result, worse: Object.values(result.missing).reduce((sum, n) => sum + n, 0) * 100 + result.steps.length };
        });
        ({ stock, result } = tried[1].worse < tried[0].worse ? tried[1] : tried[0]);
    };
    const makeBy = (name, need, by, path) => {
        const rank = ranks[by];
        const own = far(rank, name);
        const nearer = (options) => options.filter(option => far(rank, option) < own);
        const cost = (way) => Math.max(...way.groups.map(group => Math.min(...nearer(group.options).map(option => far(rank, option)), Infinity)));
        const way = own > 0 && own < Infinity ? waysTo(name).toSorted((a, b) => cost(a) - cost(b))[0] : null;
        if (!way) {
            result.missing[name] = (result.missing[name] ?? 0) + need;
            return;
        }
        const times = Math.ceil(need / way.count);
        const from = {};
        for (const group of way.groups) {
            let left = group.need * times;
            const spend = (option, amount) => {
                if (amount) from[option] = (from[option] ?? 0) + amount;
                left -= amount;
            };
            for (const option of group.options.toSorted((a, b) => (stock[b] ?? 0) - (stock[a] ?? 0))) spend(option, use(option, left));
            if (!left) continue;
            const near = group.options.filter(option => !path.includes(option) && option !== name &&
                (far(rank, option) < own || far(ranks.world, option) < far(ranks.world, name)));
            const makeable = (option) => far(ranks.have, option) || Infinity; // 0: there was some, which is used up
            const best = near.toSorted((a, b) => (makeable(a) === makeable(b) ? 0 : makeable(a) - makeable(b)) || far(rank, a) - far(rank, b))[0];
            const amount = left;
            if (!best) {
                result.missing[group.options[0]] = (result.missing[group.options[0]] ?? 0) + amount;
                spend(group.options[0], amount);
                continue;
            }
            make(best, amount, by, [...path, name]);
            spend(best, amount);
            // what one craft gives beyond the need is there for the next
        }
        result.steps.push({ smelt: !!way.smelt, from, item: name, count: times * way.count, table: way.size === 3 });
        const extra = times * way.count - need;
        if (extra) stock[name] = (stock[name] ?? 0) + extra;
        if (extra) result.left[name] = true;
    };
    make(item, count, 'have');
    result.left = Object.fromEntries(Object.keys(result.left).filter(name => stock[name] > (have[name] ?? 0)).map(name => [name, stock[name] - (have[name] ?? 0)]));
    return result;
}

const list = (counts, join) => Object.entries(counts).map(([name, count]) => `${count} ${name}`).join(join);

/** A plan in words, for !getCraftingPlan. */
export function planText(item, count, have) {
    if (!waysTo(item).length) return `${item} cannot be crafted or smelted: it has to be found.`;
    const had = have[item] ?? 0;
    const { missing: lacking, steps: how, left } = plan(item, count, { ...have, [item]: 0 });
    const lines = [];
    if (had) lines.push(`You already have ${had} ${item}. To make ${count} more:`);
    if (!how.length) return [...lines, `${item} is best gathered in the world. You need ${list(lacking, ', ')}.`].join('\n');
    if (Object.keys(lacking).length) lines.push(`You are missing:\n- ${list(lacking, '\n- ')}\n\nOnce you have these:`);
    else lines.push('You have all that is needed:');
    lines.push(...how.map(step => `- ${step.smelt ? 'Smelt' : 'Craft'} ${list(step.from, ' + ')} -> ${step.count} ${step.item}${step.table ? ' (at a crafting table)' : step.smelt ? ' (in a furnace, with fuel)' : ''}`));
    if (Object.keys(left).length) lines.push(`\nLeft over: ${list(left, ', ')}`);
    return lines.join('\n');
}
