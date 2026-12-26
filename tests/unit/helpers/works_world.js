import { GROUND } from '../../../src/body/calm/ground_way.js';
import { kindOf } from '../../../src/body/calm/kinds.js';
import { AIR, UNKNOWN } from '../../../src/body/calm/physics.js';
import { stuffOf } from '../../../src/body/works/may_dig.js';
import { priceTable } from '../../../src/body/works/prices.js';
import { WorksWay, knownBlocks } from '../../../src/body/works/search.js';

const SOFT_KIND = /^(air|short_grass|poppy|water|lava|wheat|torch)$/;
const block = (name) => name && { name, ...(SOFT_KIND.test(name) ? {} : { top: 1 }), ...(/water|lava/.test(name) && { liquid: true }) };

/** A world from a function that names the block at a place, or null for one that was not seen. Nothing is beyond its sides. */
export function made(size, name) {
    const [width, height, length] = size, cells = new Uint8Array(width * height * length), stuff = new Uint8Array(cells.length);
    for (let y = 0, i = 0; y < height; y++) for (let z = 0; z < length; z++) for (let x = 0; x < width; x++, i++) {
        const what = block(name(x, y, z));
        cells[i] = what ? kindOf(what) : UNKNOWN;
        stuff[i] = stuffOf(what);
    }
    return Object.assign(knownBlocks({ width, height, length }, cells, stuff), { outside: AIR });
}
export const HAND = priceTable([]), IRON = priceTable(['iron_pickaxe', 'iron_shovel']);
export const plan = (blocks, start, goal, table, more = {}) => new WorksWay(blocks, goal, { ...GROUND, table, ...more });
export const bestOf = (blocks, start, goal, table, more) => plan(blocks, start, goal, table, more).best(start);
