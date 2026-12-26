// Finds where the big run could be played, on the maps that survey.js made:
//   node tests/client/courses/big/search.js [--best 3]
// It looks for a stream with a level site for a house on one side, and trees and the foot of a hill on the other, each in sight of the one before.
// What it finds goes to results/land/sites.json, for land.js, and a picture of each to results/land/<seed>-<n>.png.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';

const SIDES = { east: [1, 0], south: [0, 1], west: [-1, 0], north: [0, -1] };
const WIDTH = [5, 13]; // of the stream, in blocks
const HOUSE = [16, 40]; // blocks from the stream to the house
const TREES = [8, 34]; // from the stream to the first tree
const MINE = [25, 60]; // from the trees to the mine, and as far from the stream at least
const SIGHT = 60; // the bot is told of blocks up to 64 away
const EYE = 2.6; // of who stands on a block, above that block

const flat = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const within = (value, [least, most]) => value >= least && value <= most;

/** A map with questions to it. Places are [x, z]. */
export class Land {
    constructor(map) { Object.assign(this, map); }
    index([x, z]) { return x < this.x || z < this.z || x >= this.x + this.size || z >= this.z + this.size ? -1 : (z - this.z) * this.size + x - this.x; }
    has(at) { return this.index(at) >= 0; }
    ground(at) { return this.height[this.index(at)]; }
    deep(at) { return this.water[this.index(at)]; }
    logs(at) { return this.tree[this.index(at)]; }
    kind(at) { return this.names[this.top[this.index(at)]]; }
    dry(at) { return this.has(at) && this.deep(at) === 0; }

    /** How far it is from one place to all others that take no swimming, digging or fall of more than three, up to most blocks. @returns (to) => blocks, or Infinity */
    walks(from, most) {
        const best = new Float32Array(this.size * this.size).fill(Infinity);
        best[this.index(from)] = 0;
        const rows = new Map([[0, this.dry(from) ? [from] : []]]); // the places to go on from, by the blocks walked, rounded: near enough for this
        for (let cost = 0; cost <= most; cost++) {
            for (const at of rows.get(cost) ?? []) {
                const here = this.index(at), walked = best[here];
                if (Math.round(walked) !== cost) continue;
                for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
                    const next = [at[0] + dx, at[1] + dz];
                    if (!this.dry(next) || this.logs(next)) continue;
                    const up = this.ground(next) - this.ground(at);
                    // corners only where both sides are level
                    if (up > 1 || up < -3 || dx && dz && [[at[0] + dx, at[1]], [at[0], at[1] + dz]].some(side => !this.dry(side) || this.logs(side) || this.ground(side) !== this.ground(at))) continue;
                    const much = walked + Math.hypot(dx, dz), index = this.index(next);
                    if (much >= best[index] - 0.001) continue;
                    best[index] = much;
                    const row = Math.round(much);
                    if (!rows.has(row)) rows.set(row, []);
                    rows.get(row).push(next);
                }
            }
            rows.delete(cost);
        }
        return (to) => best[this.index(to)] ?? Infinity;
    }

    /** One of the shortest ways by walks(), as places from the first to the last. Empty if there is none. */
    way(from, to, most) {
        const walked = this.walks(from, most);
        const way = [];
        for (let at = to; walked(at) < Infinity; ) {
            way.unshift(at);
            if (walked(at) === 0) return way;
            const beside = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]].map(([dx, dz]) => [at[0] + dx, at[1] + dz]).filter(next => this.has(next));
            const next = beside.sort((a, b) => walked(a) + flat(a, at) - walked(b) - flat(b, at))[0];
            if (!(walked(next) < walked(at))) return [];
            at = next;
        }
        return [];
    }

    /** Whether something, up blocks above the ground there, shows from where the bot stands. Leaves are not on the map, so a tree hides one block to each side of it too. */
    sees(from, to, up) {
        const steps = Math.ceil(flat(from, to));
        const eye = this.ground(from) + EYE, end = this.ground(to) + up;
        for (let i = 2; i < steps - 1; i++) {
            const at = [from[0] + (to[0] - from[0]) * i / steps, from[1] + (to[1] - from[1]) * i / steps].map(Math.round);
            const line = eye + (end - eye) * i / steps;
            if (this.ground(at) + 1 > line) return false;
            for (const side of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const near = [at[0] + side[0], at[1] + side[1]];
                if (this.has(near) && this.logs(near) && this.ground(near) + this.logs(near) + 2 > line && (side[0] === 0 && side[1] === 0 || this.ground(near) + this.logs(near) - 1 < line)) return false;
            }
        }
        return true;
    }

    /** Whether a square around a place is dry, without trees and nearly level. */
    level(at, reach, rough) {
        let [low, high] = [Infinity, -Infinity];
        for (let dz = -reach; dz <= reach; dz++) for (let dx = -reach; dx <= reach; dx++) {
            const one = [at[0] + dx, at[1] + dz];
            if (!this.dry(one) || this.logs(one)) return false;
            low = Math.min(low, this.ground(one));
            high = Math.max(high, this.ground(one));
        }
        return high - low <= rough;
    }

    *grid(step, [cx, cz] = [this.x + this.size / 2, this.z + this.size / 2], reach = this.size / 2 - 8) {
        for (let z = Math.ceil((cz - reach) / step) * step; z <= cz + reach; z += step) for (let x = Math.ceil((cx - reach) / step) * step; x <= cx + reach; x += step) if (this.has([x, z])) yield [x, z];
    }
}

const step = (at, [dx, dz], count) => [at[0] + dx * count, at[1] + dz * count];

/** Where a stream is narrow, with low banks and no dry way round: {near, far, side, width}, once for each way over it. */
function crossings(land) {
    const found = [];
    for (const at of land.grid(3)) {
        if (!land.deep(at)) continue;
        for (const [side, way] of Object.entries(SIDES)) {
            let [back, on] = [1, 1];
            while (land.has(step(at, way, -back)) && land.deep(step(at, way, -back)) && back < 20) back++;
            while (land.has(step(at, way, on)) && land.deep(step(at, way, on)) && on < 20) on++;
            const near = step(at, way, -back), far = step(at, way, on), width = back + on - 1;
            if (!within(width, WIDTH) || ![step(near, way, -2), step(far, way, 2)].every(bank => land.level(bank, 1, 1)) || !land.dry(near) || !land.dry(far)) continue;
            const surface = land.ground(at) + land.deep(at);
            if (![near, far].every(bank => within(land.ground(bank) - surface, [0, 1])) || land.ground(near) !== land.ground(far)) continue;
            if (found.some(one => one.side === side && flat(one.near, near) < 9)) continue;
            found.push({ near, far, side, width, round: land.walks(near, 90)(far) });
        }
    }
    return found.filter(({ round }) => round === Infinity);
}

/** The foot of a hill, where a tunnel can go in level with four blocks of ground over it: {at, side, rise}. */
function mines(land, around) {
    const found = [];
    for (const at of land.grid(3, around, MINE[1])) {
        if (!within(flat(at, around), MINE) || !land.level(at, 1, 1)) continue;
        for (const [side, way] of Object.entries(SIDES)) {
            const across = [way[1], way[0]];
            const base = land.ground(at);
            const covered = [4, 6, 8, 10, 12, 14].every(far => [-3, 0, 3].every(aside => { const one = step(step(at, way, far), across, aside); return land.dry(one) && land.ground(one) - base >= (far < 6 ? 2 : 4); }));
            if (covered) found.push({ at, side, rise: Math.max(...[8, 12, 16, 20].map(far => land.has(step(at, way, far)) ? land.ground(step(at, way, far)) - base : 0)) });
        }
    }
    return found;
}

/** Everywhere the day could be played on one map, the best first. */
export function sites(land, best = 3) {
    const found = [];
    for (const cross of crossings(land)) {
        const [from_near, from_far] = [land.walks(cross.near, 60), land.walks(cross.far, 60)];
        const houses = [...land.grid(4, cross.near, HOUSE[1])].filter(at => within(flat(at, cross.near), HOUSE) && flat(at, cross.near) < flat(at, cross.far) && from_near(at) < 60 && land.level(at, 5, 2)
            && land.sees(at, cross.near, 2)).map(at => ({ at, walk: from_near(at) })).sort((a, b) => a.walk - b.walk);
        if (!houses.length) continue;
        const trees = [...land.grid(1, cross.far, TREES[1])].filter(at => land.logs(at) >= 3 && within(flat(at, cross.far), TREES) && flat(at, cross.far) < flat(at, cross.near)).sort((a, b) => flat(a, cross.far) - flat(b, cross.far));
        const wood = trees.find(at => trees.filter(one => flat(one, at) < 14).length >= 5);
        if (!wood) continue;
        const clear = [...land.grid(1, wood, 4)].filter(at => land.level(at, 0, 0)).map(at => ({ at, walk: from_far(at) })).sort((a, b) => a.walk - b.walk)[0];
        if (!(clear?.walk < 60)) continue;
        const from_wood = land.walks(clear.at, 110);
        const hills = mines(land, clear.at).filter(({ at }) => flat(at, cross.far) >= MINE[0] && flat(at, cross.near) > flat(at, cross.far))
            .map(mine => ({ ...mine, seen: land.sees(clear.at, mine.at, 3) && flat(clear.at, mine.at) <= SIGHT }))
            .map(mine => ({ ...mine, walk: from_wood(mine.at) })).filter(({ walk }) => walk < 110)
            .sort((a, b) => b.seen - a.seen || b.rise - a.rise);
        if (!hills.length) continue;
        const [mine] = hills;
        const [house] = houses;
        const straight = flat(house.at, cross.near) + flat(cross.far, clear.at) + flat(clear.at, mine.at);
        const walked = house.walk + clear.walk + mine.walk;
        // straight ways, each place in sight of the one before, and a real hill
        const score = (mine.seen ? 4 : 0) + Math.min(mine.rise, 16) / 4 + Math.min(trees.length, 12) / 6 - 4 * (walked / straight - 1) - Math.abs(cross.width - 8) / 4;
        found.push({ seed: land.seed, score: Math.round(score * 100) / 100, house: house.at, near: cross.near, far: cross.far, over: cross.side, width: cross.width, wood: clear.at, trees: trees.length,
            mine: mine.at, into: mine.side, rise: mine.rise, seen: mine.seen, walk: [house.walk, clear.walk, mine.walk].map(Math.round) });
    }
    const apart = [];
    for (const site of found.sort((a, b) => b.score - a.score)) if (apart.length < best && !apart.some(one => flat(one.mine, site.mine) < 40 && flat(one.house, site.house) < 40)) apart.push(site);
    return apart;
}

const COLOURS = { grass_block: [96, 146, 66], sand: [219, 207, 163], stone: [128, 128, 128], snow_block: [240, 240, 240], gravel: [140, 130, 126], dirt: [134, 96, 67], podzol: [100, 75, 40] };

/** The map from above around a site, north up, four pixels to a block, with its places marked. */
function picture(createCanvas, land, site) {
    const places = Object.entries({ house: site.house, near: site.near, far: site.far, wood: site.wood, mine: site.mine });
    const [x, z] = [0, 1].map(i => Math.min(...places.map(([, at]) => at[i])) - 24);
    const [width, height] = [0, 1].map(i => Math.max(...places.map(([, at]) => at[i])) + 24 - (i ? z : x));
    const canvas = createCanvas(width * 4, height * 4);
    const draw = canvas.getContext('2d');
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
        const at = [x + i, z + j];
        if (!land.has(at)) continue;
        const north = [at[0], at[1] - 1];
        const lit = (1 + 0.08 * Math.max(-4, Math.min(4, land.has(north) ? land.ground(at) - land.ground(north) : 0))) * (0.7 + (land.ground(at) - 60) / 120);
        const colour = land.logs(at) ? [40, 74, 26] : land.deep(at) ? [50, 90, 200] : (COLOURS[land.kind(at)] ?? [170, 120, 170]).map(part => Math.min(255, Math.round(part * lit)));
        draw.fillStyle = `rgb(${colour.join()})`;
        draw.fillRect(i * 4, j * 4, 4, 4);
    }
    Object.assign(draw, { fillStyle: 'red', strokeStyle: 'red', lineWidth: 3, font: '18px sans-serif' });
    for (const [name, at] of places) {
        const [px, py] = [(at[0] - x) * 4 + 2, (at[1] - z) * 4 + 2];
        draw.beginPath();
        draw.arc(px, py, 7, 0, 2 * Math.PI);
        draw.stroke();
        draw.fillText(name, px + 12, py + 6);
    }
    return canvas.toBuffer('image/png');
}

async function main() {
    const argv = yargs(hideBin(process.argv)).option('best', { type: 'number', default: 3, describe: 'Sites from each map' }).strict().parse();
    const folder = path.join(path.dirname(fileURLToPath(import.meta.url)), '../results/land');
    const all = [];
    const draws = await import('canvas').catch(() => null); // which not every machine can have
    for (const file of readdirSync(folder).filter(name => name.endsWith('.json.gz'))) {
        const land = new Land(JSON.parse(gunzipSync(readFileSync(path.join(folder, file)))));
        const found = sites(land, argv.best);
        if (draws) for (const [i, site] of found.entries()) writeFileSync(path.join(folder, `${land.seed}-${i + 1}.png`), picture(draws.createCanvas, land, site));
        console.log(`seed ${land.seed}: ${found.length ? '' : 'nothing'}`);
        for (const site of found) console.log(' ', JSON.stringify(site));
        all.push(...found);
    }
    writeFileSync(path.join(folder, 'sites.json'), JSON.stringify(all.sort((a, b) => b.score - a.score), null, 2));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
