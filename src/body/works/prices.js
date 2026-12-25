import minecraftData from 'minecraft-data';
import { NATURAL, nameOf, STUFF } from './may_dig.js';

// What digging costs in ticks, by the game's own numbers. What cannot be known here (enchantments, effects) only makes it
// quicker than reckoned.

const { blocksByName, itemsByName, materials } = minecraftData('26.1');

export const PRICES = {
    unevenness: 1.25, // digging takes this much longer than its sum, measured on stairs in the real client
    between: 6, // ticks the game waits after a block before the next one cracks
    standing: 15, // ticks for stopping, the nod, and running again
    pace: 0.3, // blocks a tick that it walks
    climb: 2, // ticks a step up takes on top
    // Only for choosing, and never told as time:
    habit: 30, // for each job. A person walks round unless digging is clearly better. Not to be lowered to see more digging
    unseen: 1.5, // times the price of the block before it, for one that was not seen
};
/** What one block takes off a tool, in ticks, only for choosing. */
const WEAR = { wooden: 1, stone: 1, golden: 1, copper: 1, iron: 3, diamond: 5, netherite: 5 };
const TOOL = /^(\w+)_(pickaxe|axe|shovel|hoe|sword)$/;

/** How quick an item is on a block. In the data, what needs a better tool than wood has no other speeds than those of wood. */
function speedOf({ material }, id) {
    return materials[material.startsWith('incorrect_for_') ? 'mineable/pickaxe' : material]?.[id] ?? 1;
}

/** Ticks to crack a block with an item in hand, or with none. Infinity for one that is not in the data. */
export function breakTicks(name, item = null) {
    const block = blocksByName[name], id = itemsByName[item]?.id;
    if (!block || !(block.hardness >= 0)) return Infinity;
    const right = !block.harvestTools || !!block.harvestTools[id];
    return Math.ceil(block.hardness * (right ? 30 : 100) / speedOf(block, id) - 1e-9);
}

/**
 * What each natural block takes with the tool that digAll takes for it (bestTool in skills/mine.js): the quickest in the
 * hotbar, and of equal ones what does not wear.
 * @param {string[]} hotbar - the names of the items in it
 * @returns {Object<string, {ticks: number, wear: number}>}
 */
export function priceTable(hotbar) {
    const table = {}, tools = [null, ...hotbar.filter(name => TOOL.test(name))];
    for (const name of [...NATURAL, nameOf(STUFF.LEAVES)]) {
        const block = blocksByName[name];
        if (!block) continue; // it is not dug
        let best = null, quickest = 0;
        for (const tool of tools) {
            const speed = speedOf(block, itemsByName[tool]?.id);
            if (speed > quickest) [best, quickest] = [tool, speed];
        }
        table[name] = { ticks: breakTicks(name, best), wear: best ? WEAR[TOOL.exec(best)[1]] ?? 5 : 0 };
    }
    return table;
}

/** Ticks for digging blocks that take so long each, with the button down from the first to the last. */
export const diggingTicks = (each) => PRICES.unevenness * each.reduce((sum, ticks) => sum + ticks + PRICES.between, 0);
