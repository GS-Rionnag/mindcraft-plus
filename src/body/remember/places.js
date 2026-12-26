import { oneLine } from './yours.js';

// What there is to know of a place that the owner gave a name, such as "home". See Notebook.

const KEPT = /_door$|_bed$|(^|_)furnace$|copper_chest$|^(chest|trapped_chest|ender_chest|barrel|smoker)$/;
const TOWARDS = { east: [1, 0], west: [-1, 0], south: [0, 1], north: [0, -1] };

/** Whether a block is one that is missed when it is gone from a place. */
export const isKept = (name) => KEPT.test(name);

/** Whether that is the same thing still: copper goes green, and can be waxed. */
export const sameThing = (a, b) => a === b || plainCopper(a) === plainCopper(b);
const plainCopper = (name) => name.replace(/^(waxed_)?((exposed|weathered|oxidized)_)?(?=copper_)/, '');

/**
 * The whole of a thing of which one block was seen: {name, at, other}. other is the second block of a door, bed or double
 * chest, or null when there is none or it was not seen yet.
 * @param {function(number, number, number): Object} block - what was seen at a place.
 */
export function wholeOf([x, y, z], { name, half, facing, joined }, block) {
    if (name.endsWith('_door')) return { name, at: [x, half === 'upper' ? y - 1 : y, z], other: [x, half === 'upper' ? y : y + 1, z] };
    if (joined) return { name, at: [x, y, z], other: [x + TOWARDS[joined][0], y, z + TOWARDS[joined][1]] };
    if (!name.endsWith('_bed') || !facing) return { name, at: [x, y, z], other: null };
    const [dx, dz] = TOWARDS[facing];
    const others = [[x + dx, y, z + dz], [x - dx, y, z - dz]].filter(at => {
        const next = block(...at);
        return next?.name === name && next.facing === facing;
    });
    return { name, at: [x, y, z], other: others.length === 1 ? others[0] : null }; // of beds end to end one cannot tell
}

/** What the name of a place comes down to: "My Home!" and "home" are the same one. */
export const plainPlace = (name) => oneLine(name).toLowerCase().replace(/^(the|my|our) /, '').replace(/[^\p{L}\p{N}]+/gu, '');

/** Whether this name of a place is in some words, such as "this is home". */
export function saysPlace(words, name) {
    const plain = plainPlace(name);
    return plain !== '' && words.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').includes(plain);
}
