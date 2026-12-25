import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// How long it took over the same blocks, each way it was tried. One file for each dimension of a world, on this PC only.

export const PLAIN = 'plain';
const TRIES = 3; // clean runs of each way before one is chosen
const AGAIN = 20; // every so many runs another way gets a try, since the place or the bot may have changed
const CLEARLY = 0.98; // a trick costs food and attention, so it has to be faster by more than nothing
const KEPT = 60; // runs of a stretch
const MOST = 400; // stretches of a world
const ASIDE = 2; // blocks to the side that are still the same way
const BEFORE = 3; // blocks before its beginning from which a stretch is known

const middle = (list) => {
    const sorted = [...list].sort((a, b) => a - b);
    const half = sorted.length >> 1;
    return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
};
// what other hands did says nothing about these
const clean = (stretch, way, hands) => stretch.runs.filter(run => run.way === way && !run.disturbed && run.hands === hands);
const lastHands = (stretch) => stretch.runs.at(-1)?.hands;

/** How long a way took there with these limits of the hands, the middle of its last clean runs, or null when it was not tried. */
export function timeOf(stretch, way, hands = lastHands(stretch)) {
    const runs = clean(stretch, way, hands).slice(-7);
    return runs.length ? middle(runs.map(run => run.ticks)) : null;
}

/** The way to go over a stretch this time. ways: plain first, then the cards that fit there. hands: the limits in use, in words. */
export function choose(stretch, ways, hands) {
    const open = ways.filter(way => !stretch.out.includes(way));
    const counts = open.map(way => clean(stretch, way, hands).length);
    const fewest = Math.min(...counts);
    if (fewest < TRIES) return open[counts.indexOf(fewest)]; // they take turns
    const best = bestOf(stretch, open, hands);
    const runs = stretch.runs.filter(run => run.hands === hands);
    const since = open.filter(way => way !== best).map(way => ({ way, ago: runs.length - 1 - runs.findLastIndex(run => run.way === way) }));
    const longest = since.sort((a, b) => b.ago - a.ago)[0];
    return longest?.ago >= AGAIN - 1 ? longest.way : best;
}

function bestOf(stretch, ways, hands) {
    const cards = ways.filter(way => way !== PLAIN).sort((a, b) => timeOf(stretch, a, hands) - timeOf(stretch, b, hands));
    return cards.length && timeOf(stretch, cards[0], hands) < timeOf(stretch, PLAIN, hands) * CLEARLY ? cards[0] : PLAIN;
}

/** What it settled on for a stretch, or null while it is still trying. */
export function settled(stretch, hands = lastHands(stretch)) {
    const ways = [...new Set([PLAIN, ...stretch.runs.filter(run => run.hands === hands).map(run => run.way)])].filter(way => !stretch.out.includes(way));
    if (stretch.out.length && ways.length === 1) return PLAIN;
    return ways.length > 1 && ways.every(way => clean(stretch, way, hands).length >= TRIES) ? bestOf(stretch, ways, hands) : null;
}

export class Notes {
    /** @param {string | null} folder - where they are kept. Without one they last until the program ends. */
    constructor(folder = null) {
        this.folder = folder;
        this.places = new Map();
    }

    /** The stretches of a dimension of a world. */
    place(world, dimension) {
        const name = JSON.stringify([world, dimension]);
        if (!this.places.has(name)) this.places.set(name, this._read(name) ?? { world, dimension, stretches: [] });
        return this.places.get(name);
    }

    // a server is another world at every visit, so notes about it would never be read again
    _file(name) {
        if (!this.folder || JSON.parse(name)[0]?.startsWith('server:')) return null;
        return path.join(this.folder, `${createHash('sha256').update(name).digest('hex').slice(0, 16)}.json`);
    }

    _read(name) {
        const file = this._file(name);
        if (!file) return null;
        try {
            return JSON.parse(readFileSync(file, 'utf8'));
        } catch (error) {
            if (error.code !== 'ENOENT') console.error(`The notes in ${file} cannot be read, and begin anew: ${error.message}`);
            return null;
        }
    }

    save(place) {
        const file = this._file(JSON.stringify([place.world, place.dimension]));
        if (!file) return;
        mkdirSync(this.folder, { recursive: true });
        // whole or not at all: the program can be ended at any moment
        writeFileSync(`${file}.new`, JSON.stringify(place));
        renameSync(`${file}.new`, file);
    }

    /** The stretch one is on or just before, going one way. */
    find(place, { x, y, z }, { axis, sign }) {
        const along = axis === 'x' ? x : z, side = axis === 'x' ? z : x;
        return place.stretches.find(stretch => stretch.axis === axis && stretch.sign === sign && Math.abs(stretch.y - y) < 1 && Math.abs(stretch.side - side) <= ASIDE &&
            (along - stretch.from) * sign >= -BEFORE && (stretch.to - along) * sign > 0);
    }

    add(place, stretch) {
        place.stretches.push({ ...stretch, out: [], runs: [] });
        if (place.stretches.length > MOST) place.stretches.shift();
        return place.stretches.at(-1);
    }

    /** @param {{way, ticks, disturbed?: string, hands: string, at: number}} run - ticks is null when it did not get to the end */
    write(stretch, run) {
        stretch.runs.push(run);
        if (stretch.runs.length > KEPT) stretch.runs.shift();
    }
}
