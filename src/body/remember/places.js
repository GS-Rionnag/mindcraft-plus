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

const MOST_LETTERS = 40;
/** A name as it is kept. A long one ends with a whole word, since names are compared by those. */
export function placeName(given) {
    const name = oneLine(given).normalize('NFC').replaceAll('"', '').trim();
    return name.length <= MOST_LETTERS ? name : name.slice(0, MOST_LETTERS + 1).replace(/ [^ ]*$/, '').slice(0, MOST_LETTERS);
}

const wordsOf = (text) => text.normalize('NFC').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(word => word);
/** What the name of a place comes down to: "My Home!" and "home" are the same one. */
export const plainPlace = (name) => wordsOf(placeName(name).replace(/^(the|my|our) /i, '')).join('');

// written without spaces, or with endings on the word
const JOINED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** Whether this name of a place is in some words, such as "this is home". Whole words count: "who messed" has no "home" in it. */
export function saysPlace(text, name) {
    const plain = plainPlace(name), words = wordsOf(text);
    if (!plain) return false;
    if (JOINED.test(plain)) return words.join('').includes(plain);
    return words.some((_, i) => {
        let some = '';
        for (let j = i; j < words.length && some.length < plain.length; j++) some += words[j];
        return some === plain;
    });
}
