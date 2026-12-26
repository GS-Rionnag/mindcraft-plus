import { classify } from '../path/blocks.js';
import { AIR, FULL, ICE, NOT_FOR_FEET, upTo } from './physics.js';

/** What the simulator makes of a block, by what the mod tells about it. */
export function kindOf(block) {
    const { liquid, top, name } = block;
    if (/^(packed_|frosted_)?ice$/.test(name)) return ICE;
    if (liquid || classify(block).hurts) return NOT_FOR_FEET;
    if (top === undefined) return AIR;
    return top >= 1 ? top > 1 ? upTo(24) : FULL : upTo(Math.round(top * 16));
}
