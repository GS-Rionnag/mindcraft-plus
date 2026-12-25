// Makes src/body/recipes-26.1.2.json from the recipe files in the game itself.
//
// Usage: node tests/make_recipes.js <folder with the game's data/minecraft>
//
// Unpack recipe/ and tags/item/ from the Minecraft jar first. Tags are kept as such, since most recipes use a few.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const folder = process.argv[2];
const read = (...parts) => JSON.parse(readFileSync(path.join(folder, ...parts), 'utf8'));
const plain = (id) => id.replace('minecraft:', '');

const tags = {};
function tag(name) {
    tags[name] ??= [...new Set(read('tags/item', `${name}.json`).values.map(value => value.id ?? value)
        .flatMap(id => id.startsWith('#') ? tag(plain(id.slice(1))) : [plain(id)]))];
    return tags[name];
}

/** "stick", "#planks", or a list of those. */
function ingredient(given) {
    const names = [given].flat().map(id => id.startsWith('#') ? '#' + plain(id.slice(1)) : plain(id));
    names.filter(name => name.startsWith('#')).forEach(name => tag(name.slice(1)));
    return names.length === 1 ? names[0] : names;
}

const crafting = {}; // result: [{count, shape: [[ingredient | null]]} | {count, any: [ingredient]}]
const smelting = {}; // ingredient: result
for (const file of readdirSync(path.join(folder, 'recipe')).sort()) {
    const recipe = read('recipe', file);
    const type = plain(recipe.type);
    const result = recipe.result && plain(recipe.result.id ?? recipe.result);
    const add = (how) => (crafting[result] ??= []).push({ count: recipe.result.count ?? 1, ...how });
    if (type === 'crafting_shaped') {
        const width = Math.max(...recipe.pattern.map(row => row.length));
        add({ shape: recipe.pattern.map(row => [...row.padEnd(width)].map(key => key === ' ' ? null : ingredient(recipe.key[key]))) });
    } else if (type === 'crafting_shapeless') {
        add({ any: recipe.ingredients.map(ingredient) });
    } else if (type === 'crafting_transmute' && result !== 'filled_map') { // a map is copied, not made
        add({ any: [ingredient(recipe.input), ingredient(recipe.material)] });
    } else if (type === 'smelting') {
        for (const name of [ingredient(recipe.ingredient)].flat().flatMap(name => name.startsWith('#') ? tag(name.slice(1)) : [name])) smelting[name] = result;
    }
}

// how many items one of each smelts, from FuelValues in the game, in its order: a later one counts
const FUEL = [['lava_bucket', 100], ['coal_block', 80], ['blaze_rod', 12], ['coal', 8], ['charcoal', 8], ['#logs', 1.5], ['#bamboo_blocks', 1.5], ['#planks', 1.5],
    ['#wooden_stairs', 1.5], ['#wooden_slabs', 0.75], ['#wooden_trapdoors', 1.5], ['#wooden_pressure_plates', 1.5], ['#wooden_fences', 1.5], ['#fence_gates', 1.5],
    ['ladder', 1.5], ['#signs', 1], ['#wooden_doors', 1], ['#wool', 0.5], ['#wooden_buttons', 0.5], ['stick', 0.5], ['#saplings', 0.5], ['bowl', 0.5],
    ['dried_kelp_block', 20], ['bamboo', 0.25], ['dead_bush', 0.5]];
const fuel = {};
for (const [name, smelts] of FUEL) for (const item of name.startsWith('#') ? tag(name.slice(1)) : [name]) fuel[item] = smelts;
for (const item of tag('non_flammable_wood')) delete fuel[item];

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/body/recipes-26.1.2.json');
const lines = (object) => '{\n' + Object.entries(object).map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`).join(',\n') + '\n}';
const used = JSON.stringify(crafting);
const kept = Object.fromEntries(Object.entries(tags).filter(([name]) => used.includes(`"#${name}"`)));
writeFileSync(out, `{"tags":${lines(kept)},\n"crafting":${lines(crafting)},\n"smelting":${JSON.stringify(smelting)},\n"fuel":${JSON.stringify(fuel)}}\n`);
console.log(`${Object.keys(crafting).length} results, ${Object.keys(smelting).length} smelted, ${Object.keys(fuel).length} fuels`);
