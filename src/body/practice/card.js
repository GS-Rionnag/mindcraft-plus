import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// A card is a trick written down: when it fits, what the fingers do, and what it costs. It names no place.

const TECHNIQUES = path.join(path.dirname(fileURLToPath(import.meta.url)), '../techniques');
const KEYS = new Set(['jump', 'sneak']);

const number = (text) => {
    const value = Number(text.match(/\d+(\.\d+)?/)?.[0]);
    if (!Number.isFinite(value)) throw new Error(`no number in "${text}"`);
    return value;
};
const words = (text) => text;
const READ = {
    name: words, about: words, stop: words, cost: words, 'made for': words, 'made under': words,
    roof: number, // how many blocks above the floor it is, exactly
    ahead: number, // blocks of the way that have to be as the card says
    'roof ahead': number, // and for how many of them the roof has to go on, when fewer will do
    'wall ahead': number, // a wall this far away is no hindrance: it stops nothing but the run
    food: number, // it takes more than this
    'not in': (text) => text.split(/,\s*/),
    key: (text) => {
        if (!KEYS.has(text)) throw new Error(`a card cannot press "${text}"`);
        return text;
    },
    // ticks, as quick as the world lets it be of use. Hands that cannot do that do it slower
    down: number,
    every: number,
};
const NEEDED = ['name', 'roof', 'ahead', 'key', 'down', 'every'];

/** Reads a card. Throws with what is wrong when it is not one. */
export function readCard(text) {
    const card = { food: 6, 'not in': [] };
    for (const line of text.split(/\r?\n/)) {
        if (!line.trim() || line.startsWith('#')) continue;
        const [, name, value] = line.match(/^([^:]+):\s*(.*)$/) ?? [];
        if (!Object.hasOwn(READ, name ?? '')) throw new Error(`A card has no line "${line}".`);
        card[name] = READ[name](value.trim());
    }
    const missing = NEEDED.filter(name => card[name] === undefined);
    if (missing.length) throw new Error(`The card does not say: ${missing.join(', ')}.`);
    return card;
}

/** The cards in a folder. One that cannot be read is left out, and said in the log: the bot walks without it. */
export function readCards(folder = TECHNIQUES) {
    return readdirSync(folder).filter(file => file.endsWith('.txt')).sort().flatMap(file => {
        try {
            return [readCard(readFileSync(path.join(folder, file), 'utf8'))];
        } catch (error) {
            console.error(`The card ${file} is left out: ${error.message}`);
            return [];
        }
    });
}
