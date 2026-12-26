// Natural ground for the lab: pieces copied out of a world the game made (client/survey.js), and ridges made here with one low
// tunnel. Its mouth is mostly in sight from the start, and what is inside is not. The truth is a Blocks; what a bot has seen of it is another one, full of UNKNOWN.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { kindOf } from '../../src/body/calm/kinds.js';
import { random } from './learn.js';
import { AIR, Blocks, FULL, ICE, LEAVES, NOT_FOR_FEET, UNKNOWN } from './physics.js';
import { RESULTS } from './train.js';

const EVEN = { name: 'stone', bottom: 0, top: 1 }, NOTHING = { name: 'air' };

/** A piece of world: what each block is by name, as SimBody (tests/unit/helpers) wants it, and as Blocks for the simulator. */
export class Terrain {
    /** @param {Object} piece - {x, y, z: its low corner, width, height, length, types, cells} */
    constructor({ x, y, z, width, height, length, types, cells }) {
        this.low = { x, y, z };
        this.cells = cells;
        this.blocks = new Blocks(width, height, length);
        const kinds = types.map(kindOf);
        for (let i = 0; i < cells.length; i++) this.blocks.cells[i] = kinds[cells[i]];
        this.blocks.icy = kinds.includes(ICE);
        this.shown = types.map(type => {
            const { clear, odd, ...seen } = type, solid = type.top !== undefined;
            return { seen, boxes: solid ? [[0, 0, 0, 1, type.top, 1]] : [], opaque: solid && type.top === 1 && !clear && !odd, type: 1 };
        });
        this.outside = { seen: { name: 'air' }, boxes: [], opaque: false, type: 0 };
    }

    /** For SimBody: the block at a place, counted from the piece's own corner. */
    kind(x, y, z) {
        const { width, height, length } = this.blocks;
        if (x < 0 || y < 0 || z < 0 || x >= width || y >= height || z >= length) return this.outside;
        return this.shown[this.cells[(y * length + z) * width + x]];
    }

    /** The same place with nothing known about it. */
    unknown() {
        const { width, height, length } = this.blocks, blocks = new Blocks(width, height, length);
        blocks.cells.fill(UNKNOWN);
        return blocks;
    }
}

/** The seeds of the worlds the pieces come from. */
export const PRACTICE = 11, HELD_OUT = 7, SECOND = 29;
/** The made ridges that go with each. The first two sets were looked at before the calm planner was made, the last was not. */
export const RIDGES = { [PRACTICE]: [1, 2, 3, 4, 5, 6, 7, 8], [HELD_OUT]: [21, 22, 23, 24, 25, 26, 27, 28], [SECOND]: [41, 42, 43, 44, 45, 46, 47, 48] };

export function surveyed(name) {
    const file = path.join(RESULTS, 'ground', `${name}.json.gz`);
    if (!existsSync(file)) throw new Error(`${file} is not there. Make it with client/survey.js.`);
    return unpacked(JSON.parse(gunzipSync(readFileSync(file))));
}

/** A piece as the client gives it, with `runs` for its blocks. */
export function unpacked({ runs, ...piece }) {
    const cells = new Uint16Array(piece.width * piece.height * piece.length);
    for (let i = 0, at = 0; i < runs.length; i += 2) cells.fill(runs[i], at, at += runs[i + 1]);
    return new Terrain({ ...piece, cells });
}

/**
 * Hilly ground with a ridge right across it, and one tunnel through the ridge, two blocks high, that has a bend.
 * The mouth is in sight from most starts, the bend and the roof inside are not.
 */
export function tunnel({ seed, long = 24, bend = 5, wide = 2 }) {
    const width = 48, height = 32, length = long + 44, chance = random(seed);
    const types = [NOTHING, EVEN, { name: 'oak_log', bottom: 0, top: 1 }, { name: 'oak_leaves', bottom: 0, top: 1, clear: true }], cells = new Uint16Array(width * height * length);
    const put = (x, y, z, id) => { if (x >= 0 && z >= 0 && x < width && z < length && y < height) cells[(y * length + z) * width + x] = id; };
    const [a, b, c] = [chance() * 6, chance() * 6, chance() * 6];
    const hill = (x, z) => Math.round(8 + 1.6 * Math.sin(x / 7 + a) + 1.6 * Math.sin(z / 6 + b) + 0.8 * Math.sin((x + z) / 4 + c));
    const from = 20, to = from + long, door = 14 + Math.floor(chance() * 14), other = door + (chance() < 0.5 ? -bend : bend), turn = from + Math.floor(long / 2), floor = 9;
    for (let x = 0; x < width; x++) for (let z = 0; z < length; z++) {
        const near = Math.max(0, 1 - Math.min(Math.abs(z - from), Math.abs(z - to)) / 6); // level with the tunnel at its ends
        const edge = x === 0 || z === 0 || x === width - 1 || z === length - 1; // a wall, or a search along the edge ends in a fall
        const ground = edge || z >= from && z < to ? 24 : Math.round(hill(x, z) * (1 - near) + floor * near);
        for (let y = 0; y < ground; y++) put(x, y, z, 1);
    }
    const dig = (x, z) => { for (let i = 0; i < wide; i++) for (let y = floor; y < floor + 2; y++) put(x + i, y, z, 0); };
    for (let z = from; z < to; z++) dig(z < turn ? door : other, z);
    for (let x = Math.min(door, other); x <= Math.max(door, other); x++) for (let j = 0; j < wide; j++) dig(x, turn + j - 1);
    for (let i = 0; i < 14; i++) {
        const x = 2 + Math.floor(chance() * (width - 4)), z = [3, to + 3][i % 2] + Math.floor(chance() * 14), ground = hill(x, z) + 1;
        if (Math.abs(x - door) < 3 || Math.abs(x - other) < 3) continue;
        for (let y = ground - 2; y < ground + 4; y++) put(x, y, z, 2);
        for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) for (let y = ground + 3; y < ground + 5; y++) if (dx || dz) put(x + dx, y, z + dz, 3);
    }
    const terrain = new Terrain({ x: 0, y: 0, z: 0, width, height, length, types, cells });
    const side = chance() < 0.5 ? -6 : 6, inside = [from, to];
    for (let i = 0; i < 9; i++) {
        const one = walk(terrain, [door + side, 4 + i], [other + 4, length - 5 - i]);
        if (one) return { terrain, walks: [{ ...one, inside }] };
    }
    return { terrain, walks: [] };
}

/** Degrees off the axis of straight lines over open ground. The walker of main swayed on such lines, and not along an axis or a diagonal. */
export const SLANTS = [0, 10, 22, 33, 60, 75];

/** Flat open ground, and one line over it. It looks along the line from the start, so there is no reason to turn at all. */
export function slanted(angle, far = 40) {
    const width = 56, length = 56, height = 12, cells = new Uint16Array(width * height * length).fill(1, 0, 4 * width * length);
    const terrain = new Terrain({ x: 0, y: 0, z: 0, width, height, length, types: [NOTHING, EVEN], cells }), way = angle * Math.PI / 180;
    const goal = { x: Math.floor(50 - Math.sin(way) * far) + 0.5, y: 4, z: Math.floor(5 + Math.cos(way) * far) + 0.5 }, start = { x: 50.5, y: 4, z: 5.5 };
    return { terrain, walks: [{ start: { ...start, yaw: Math.atan2(start.x - goal.x, goal.z - start.z) * 180 / Math.PI }, goal }] };
}

/** A ridge too high to climb across the straight line, open only at one end, with niches in its front whose corners one does not see into from the side. */
export function niches(seed) {
    const width = 60, length = 56, height = 20, cells = new Uint16Array(width * height * length).fill(1, 0, 4 * width * length), chance = random(seed);
    const put = (x, z, id) => { for (let y = 4; y < 12; y++) cells[(y * length + z) * width + x] = id; };
    for (let x = 0; x < 50; x++) for (let z = 26; z < 34; z++) put(x, z, 1);
    for (let x = 3 + Math.floor(chance() * 3); x < 46; x += 5 + Math.floor(chance() * 3)) {
        const wide = 2 + Math.floor(chance() * 2), deep = 2 + Math.floor(chance() * 3);
        for (let i = 0; i < wide; i++) for (let z = 26; z < 26 + deep; z++) put(x + i, z, 0);
    }
    const terrain = new Terrain({ x: 0, y: 0, z: 0, width, height, length, types: [NOTHING, EVEN], cells }), x = 18 + Math.floor(chance() * 12);
    return { terrain, walks: [{ start: { x: x + 0.5, y: 4, z: 8.5, yaw: 0 }, goal: { x: x + 0.5, y: 4, z: 48.5 } }] };
}

/** The top of the ground under the open sky, or null if feet should not be there. */
export function surface({ blocks }, x, z) {
    for (let y = blocks.height - 1; y > 0; y--) {
        const kind = blocks.get(x, y, z);
        if (kind === AIR) continue;
        return kind === FULL || kind === ICE || kind === LEAVES ? y + 1 : null;
    }
    return null;
}

/** From one column to another: {start, goal}, or null if one is no place to stand. */
export function walk(terrain, [x1, z1], [x2, z2]) {
    const y1 = surface(terrain, x1, z1), y2 = surface(terrain, x2, z2);
    if (y1 === null || y2 === null) return null;
    // not up in a tree
    if ([[x1, y1, z1], [x2, y2, z2]].some(([x, y, z]) => /_(leaves|log)$/.test(terrain.kind(x, y - 1, z).seen.name))) return null;
    const yaw = Math.atan2(-(x2 - x1), z2 - z1) * 180 / Math.PI;
    return { start: { x: x1 + 0.5, y: y1, z: z1 + 0.5, yaw: Math.round(yaw / 15) * 15 }, goal: { x: x2 + 0.5, y: y2, z: z2 + 0.5 } };
}

/** Walks of 45 to 70 blocks over a piece, with no water near the straight line. Chosen by chance, not by how they go. */
export function walksOver(terrain, seed, count, fits = () => true) {
    const chance = random(seed), { width, length, height } = terrain.blocks, walks = [];
    const dry = (x, z) => {
        for (let y = height - 1; y > 0; y--) {
            const kind = terrain.blocks.get(x, y, z);
            if (kind === NOT_FOR_FEET) return false;
            if (kind !== AIR && !terrain.kind(x, y, z).seen.name.endsWith('_leaves')) return true;
        }
        return false;
    };
    for (let i = 0; i < 400 && walks.length < count; i++) {
        const [x1, z1, x2, z2] = [width, length, width, length].map(size => 4 + Math.floor(chance() * (size - 8)));
        const far = Math.hypot(x2 - x1, z2 - z1);
        if (far < 45 || far > 70) continue;
        const one = walk(terrain, [x1, z1], [x2, z2]);
        if (!one) continue;
        let wet = false;
        for (let s = 0; s <= far && !wet; s += 2) for (let side = -8; side <= 8 && !wet; side += 2) {
            const x = Math.floor(x1 + (x2 - x1) * s / far + (z2 - z1) / far * side), z = Math.floor(z1 + (z2 - z1) * s / far - (x2 - x1) / far * side);
            if (x >= 0 && z >= 0 && x < width && z < length) wet = !dry(x, z);
        }
        if (!wet && fits(one)) walks.push(one);
    }
    return walks;
}
