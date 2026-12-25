import { plain } from './hands.js';

// What a person means by the name of something to collect. Models and owners write "wood" and "grass", which are no blocks.

const ORES = { coal: 'coal', iron: 'iron', raw_iron: 'iron', gold: 'gold', raw_gold: 'gold', copper: 'copper', raw_copper: 'copper', diamond: 'diamond',
    emerald: 'emerald', redstone: 'redstone', redstone_dust: 'redstone', lapis: 'lapis', lapis_lazuli: 'lapis' };
const TREES = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'pale_oak', 'mangrove', 'cherry'];
const SAME = {
    // the block of earth with grass on it, which gives dirt. The plant is short_grass
    grass: ['grass_block'],
    dirt: ['dirt', 'grass_block'],
    earth: ['dirt', 'grass_block'],
    soil: ['dirt', 'grass_block'],
    cobblestone: ['cobblestone', 'stone'],
    cobble: ['cobblestone', 'stone'],
    rock: ['stone', 'andesite', 'diorite', 'granite', 'deepslate', 'tuff'],
    cobbled_deepslate: ['cobbled_deepslate', 'deepslate'],
    tall_grass: ['tall_grass', 'short_grass'],
    flint: ['gravel'],
    clay_ball: ['clay'],
};

export const isLog = (name) => /_(log|stem|hyphae)$/.test(name) && !/^stripped_|mushroom/.test(name);
export const isLeaves = (name) => /_leaves$/.test(name);

/** @returns {function(string): boolean} whether a block of this name is what was meant. */
export function meant(type) {
    const name = plain(type);
    const candidates = [name, name.replace(/_blocks?$/, ''), name.replace(/s$/, '')];
    for (const word of candidates) {
        if (['wood', 'log', 'tree', 'trunk'].includes(word)) return isLog;
        if (['leaves', 'leave', 'leaf'].includes(word)) return isLeaves;
        const tree = TREES.find(kind => [kind, `${kind}_tree`, `${kind}_wood`, `${kind}_log`].includes(word));
        if (tree) return found => found === `${tree}_log` || found === word;
        // coal_block and iron_block are blocks of their own
        if (word in ORES && word === (name.endsWith('s') ? name.slice(0, -1) : name)) return oreOf(ORES[word]);
        if (/_ore$/.test(word)) return oreOf(word.replace(/^(deepslate|nether)_/, '').slice(0, -4));
        if (word in SAME) return found => SAME[word].includes(found);
    }
    // the plural of a block that has none
    return found => found === name || found === name.replace(/s$/, '');
}

const oreOf = (metal) => found => [`${metal}_ore`, `deepslate_${metal}_ore`, `nether_${metal}_ore`].includes(found);
