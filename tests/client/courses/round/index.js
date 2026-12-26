// The courses of training rounds: a few small tasks with a clear measure, each made from a seed. The agents of a round see
// those of the seeds they are given. The exam is made from fresh ones: see README.md, "The exam".
//
// The fields of a course are described at the top of tests/challenges/courses/pathfinder/index.js.

import { seeded } from '../../../challenges/lib/cell.js';
import { room, speckle } from '../../../challenges/lib/parts.js';

export const settings = { title: 'training rounds' };

const AXE = ['iron_axe', 1];
const TOOLS = [['iron_pickaxe', 1], ['iron_shovel', 1]];

/** Fills all [x, z] cells of a layer for which wanted(x, z) holds, in as few boxes as is easy. */
function layer(b, [sx, sz], y, block, wanted) {
    const done = new Set();
    const open = (x, z) => x < sx && z < sz && !done.has(x * sz + z) && wanted(x, z);
    for (let x = 0; x < sx; x++) for (let z = 0; z < sz; z++) {
        if (!open(x, z)) continue;
        let z2 = z;
        while (open(x, z2 + 1)) z2++;
        const whole = (at) => { for (let i = z; i <= z2; i++) if (!open(at, i)) return false; return true; };
        let x2 = x;
        while (whole(x2 + 1)) x2++;
        for (let i = x; i <= x2; i++) for (let j = z; j <= z2; j++) done.add(i * sz + j);
        b.fill(x, y, z, x2, y, z2, block);
    }
}

/** How high the ground is at every [x, z]: a ridge across the way, with bumps. */
function ridgeGround(rng, [sx, sz]) {
    const waves = Array.from({ length: 5 }, () => ({ x: (rng() - 0.5) * 0.9, z: (rng() - 0.5) * 0.9, at: rng() * 6.3, high: 0.3 + rng() * 0.5 }));
    const [middle, slant, top, width] = [sx / 2 + rng.int(-3, 3), (rng() - 0.5) * 0.5, 4 + rng() * 3, 4 + rng() * 2.5];
    return Array.from({ length: sx }, (_, x) => Array.from({ length: sz }, (_, z) => {
        const off = (x - middle - slant * (z - sz / 2)) / width;
        const bumps = waves.reduce((sum, wave) => sum + wave.high * Math.sin(wave.x * x + wave.z * z + wave.at), 0);
        return Math.max(1, Math.min(11, Math.round(3 + top * Math.exp(-off * off) + bumps)));
    }));
}

/** Whether one can walk there with jumps of one block and drops of up to three. */
export function walkable(ground, from, to) {
    const seen = new Set([from.join()]);
    for (const queue = [from]; queue.length;) {
        const [x, z] = queue.shift();
        if (x === to[0] && z === to[1]) return true;
        for (const [nx, nz] of [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]]) {
            const rise = ground[nx]?.[nz] - ground[x][z];
            if (!(rise <= 1 && rise >= -3) || seen.has([nx, nz].join())) continue;
            seen.add([nx, nz].join());
            queue.push([nx, nz]);
        }
    }
    return false;
}

/**
 * A way of twenty steps with two bends in it: first along x, then to one side, then along x again, the lengths, the side and the room it begins in as the numbers have it.
 * There have to be far more of them than anyone trains with, or the exam holds one that is known.
 * @returns {{cells: Array<[number, number]>, size: [number, number], room: [number, number, number, number], start: [number, number]}} room is x and z of two corners.
 */
function bentWay(rng) {
    const [side, deep, wide] = [rng.pick([-1, 1]), rng.int(3, 5), rng.int(1, 2)];
    const [ahead, across] = [rng.int(6, 11), rng.int(4, 8)];
    const [near, far] = [rng.int(0, 2), rng.int(0, 2)]; // more rock on the sides, which is seen from the room
    const x = deep + 1;
    const z = (side > 0 ? wide + 1 : across + 1 + Math.max(0, wide - 1)) + near;
    const cells = Array.from({ length: 20 }, (_, i) => i < ahead ? [x + i, z] : i < ahead + across ? [x + ahead - 1, z + side * (i - ahead + 1)] : [x + i - across, z + side * across]);
    const lowest = Math.min(z - wide, ...cells.map(([, at]) => at)), highest = Math.max(z + wide, ...cells.map(([, at]) => at));
    if (lowest < 1) throw new Error('the way leaves the rock');
    return { cells, size: [Math.max(...cells.map(([at]) => at)) + 3, highest + 2 + far], room: [1, z - wide, deep, z + wide], start: [Math.min(3, deep - 1), z] };
}

/** What each makes from a source of random numbers: a course without its name. */
export const families = {
    // 20 steps from the room at the top to the gold. One block wide of play to each side leaves only one way to go
    stair_down(rng) {
        const [rock, z] = [rng.pick(['stone', 'stone', 'andesite', 'granite']), rng.int(2, 4)];
        const ores = rng.int(0, 1 << 30);
        return {
            tags: ['dig'], timeout: 150, about: 'Dig a stair of 20 steps down through rock',
            size: [27, 26, 7], start: [2, 21, z], goal: { reach: [22, 1, z], radius: 1.5, command: { name: 'digDown', params: { distance: 20 } } }, kit: TOOLS,
            build(b) {
                b.fill(0, 0, 0, 26, 0, 6, 'bedrock');
                b.fill(0, 1, 0, 26, 25, 6, rock);
                speckle(b, seeded(ores), [0, 2, 0, 25, 19, 5], 45, ['dirt', 'andesite', 'granite', 'diorite', 'coal_ore', 'tuff'], rock);
                b.carve(1, 21, 1, 4, 23, 5);
            },
        };
    },
    // a seam two high through stone, so that digging all of it leaves a tunnel. There is no command to dig a tunnel by itself
    tunnel_dig(rng) {
        const { cells, size: [sx, sz], room: [x1, z1, x2, z2], start: [x, z] } = bentWay(rng);
        return {
            tags: ['dig'], timeout: 180, about: 'Dig out a seam of coal two high and 20 long with two bends in it, and pick all of it up',
            size: [sx, 8, sz], start: [x, 1, z], goal: { item: 'coal', count: 40, command: { name: 'collectBlocks', params: { type: 'coal_ore', num: 40 } } }, kit: TOOLS,
            build(b) {
                b.fill(0, 0, 0, sx - 1, 0, sz - 1, 'bedrock');
                b.fill(0, 1, 0, sx - 1, 7, sz - 1, 'stone');
                b.carve(x1, 1, z1, x2, 3, z2);
                for (const [cx, cz] of cells) b.fill(cx, 1, cz, cx, 2, cz, 'coal_ore');
            },
        };
    },
    // the same shape, open: the roof is right over the head, and the goal behind the corners
    tunnel_run(rng) {
        const { cells, size: [sx, sz], room: [x1, z1, x2, z2], start: [x, z] } = bentWay(rng);
        const [ex, ez] = cells.at(-1);
        return {
            tags: ['walk'], timeout: 40, about: 'Through a tunnel two high and 20 long with two bends in it',
            size: [sx, 6, sz], start: [x, 1, z], goal: { reach: [ex, 1, ez], radius: 1 }, kit: [],
            build(b) {
                b.fill(0, 0, 0, sx - 1, 5, sz - 1, 'stone');
                b.carve(x1, 1, z1, x2, 3, z2);
                for (const [cx, cz] of cells) b.carve(cx, 1, cz, cx, 2, cz);
            },
        };
    },
    trunk(rng) {
        const [wood, x, z] = [rng.pick(['oak', 'birch', 'spruce']), rng.int(8, 11), rng.int(4, 8)];
        return {
            tags: ['dig'], timeout: 90, about: 'Cut a trunk of six logs and pick all of them up',
            size: [17, 11, 13], start: [3, 1, 6], goal: { item: `${wood}_log`, count: 6, command: { name: 'collectBlocks', params: { type: `${wood}_log`, num: 6 } } }, kit: [AXE],
            build(b) {
                room(b, 16, 10, 12, 'grass_block');
                b.fill(x - 1, 6, z - 1, x + 1, 7, z + 1, `${wood}_leaves[persistent=true]`);
                b.fill(x, 1, z, x, 6, z, `${wood}_log`);
            },
        };
    },
    ridge(rng) {
        const [sx, sz] = [40, 21];
        const [from, to] = [[2, 10], [37, rng.int(6, 14)]];
        let ground;
        do ground = ridgeGround(rng, [sx, sz]); while (!walkable(ground, from, to));
        const plants = rng.int(0, 1 << 30);
        const highest = Math.max(...ground.flat());
        return {
            tags: ['walk', 'jump'], timeout: 60, about: 'Over a ridge of natural ground, 35 blocks away on the other side',
            size: [sx, highest + 5, sz], start: [from[0], ground[from[0]][from[1]] + 1, from[1]],
            goal: { reach: [to[0], ground[to[0]][to[1]] + 1, to[1]] }, kit: [],
            build(b) {
                b.fill(0, 0, 0, sx - 1, 0, sz - 1, 'stone');
                for (let y = 1; y <= highest; y++) {
                    layer(b, [sx, sz], y, 'stone', (x, z) => ground[x][z] - 3 >= y);
                    layer(b, [sx, sz], y, 'dirt', (x, z) => ground[x][z] > y && ground[x][z] - 3 < y);
                    layer(b, [sx, sz], y, 'grass_block', (x, z) => ground[x][z] === y);
                }
                const some = seeded(plants);
                for (let i = 0; i < 50; i++) {
                    const [x, z] = [some.int(0, sx - 1), some.int(0, sz - 1)];
                    b.set(x, ground[x][z] + 1, z, some.pick(['short_grass', 'short_grass', 'dandelion', 'fern']));
                }
            },
        };
    },
};

/** A course of every family for every seed. The same seed always gives the same courses. */
export const courses = (seeds) => seeds.flatMap(seed => Object.entries(families).map(([family, make]) => {
    // apart for each family, so that a change of one does not change the others
    const rng = seeded([...family].reduce((sum, letter) => Math.imul(sum, 31) + letter.charCodeAt(0) | 0, seed));
    const course = make(rng);
    return { ...course, name: `${family}.${seed}`, family, tags: [family, ...course.tags] };
}));
