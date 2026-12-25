import { HURTS } from './ground.js';

// Where a swimmer finds air, and land, judged by what was seen. What was not seen is no air: it can only be looked at.

/** States for one block of swimming, with some for turning. */
export const SWIM_STATES = 12;
const MAX_CELLS = 5000;
const NEXT = [];
for (const dx of [-1, 0, 1]) for (const dy of [1, 0, -1]) for (const dz of [-1, 0, 1]) if (dx || dy || dz) NEXT.push({ dx, dy, dz, length: Math.hypot(dx, dz) || 1 });

const free = (block) => !!block && block.top === undefined && !HURTS.has(block.name);
const wet = (block) => free(block) && !!block.liquid;
const airy = (block) => free(block) && !block.liquid;

/** Goes through places for the feet from the nearest on, until ends(place) says so. @returns {{length, cells} | null} the way, without the first place. */
function nearest(from, most, ways, ends) {
    const keyOf = ([x, y, z]) => `${x},${y},${z}`;
    const best = new Map([[keyOf(from), 0]]);
    // by length in tenths of a block, which spares a heap
    const queue = [[{ at: from, length: 0, before: null }]];
    for (let i = 0, count = 0; i < queue.length; i++) {
        for (const node of queue[i] ?? []) {
            if (node.length > best.get(keyOf(node.at))) continue;
            if (ends(node.at)) {
                const cells = [];
                for (let step = node; step.before; step = step.before) cells.unshift(step.at);
                return { length: node.length, cells };
            }
            if (++count > MAX_CELLS) return null;
            for (const { at, length } of ways(node.at)) {
                const whole = node.length + length;
                const key = keyOf(at);
                if (whole > most || best.get(key) <= whole) continue;
                best.set(key, whole);
                (queue[Math.max(i, Math.round(whole * 10))] ??= []).push({ at, length: whole, before: node });
            }
        }
    }
    return null;
}

/** The places beside one that a body can swim to. fits(x, y, z) tells whether it has room with the feet there. */
function* around([x, y, z], fits) {
    for (const { dx, dy, dz, length } of NEXT) {
        if (!fits(x + dx, y + dy, z + dz)) continue;
        // not through corners
        if (dx && dz && !(fits(x + dx, y, z) && fits(x, y, z + dz) && fits(x + dx, y + dy, z) && fits(x, y + dy, z + dz))) continue;
        if (dy && (dx || dz) && !(fits(x, y + dy, z) && fits(x + dx, y, z + dz))) continue;
        yield { at: [x + dx, y + dy, z + dz], length };
    }
}

/**
 * The shortest way under water to where the head is in the air.
 * @param {{get}} world
 * @param {number[]} from - the block of the feet.
 * @param {number} [most] - blocks.
 * @returns {{length: number, cells: number[][]} | null}
 */
export function wayToAir(world, from, most = 40) {
    const fits = (x, y, z) => free(world.get(x, y, z)) && free(world.get(x, y + 1, z));
    const done = ([x, y, z]) => airy(world.get(x, y + 1, z));
    // mostly it is right above
    const [x, y, z] = from;
    const up = [];
    for (let at = y; at - y <= most && (at === y || fits(x, at, z)); at++) {
        if (at > y) up.push([x, at, z]);
        if (done([x, at, z])) return { length: up.length, cells: up };
    }
    return nearest(from, most, at => around(at, fits), done);
}

/** The way to the nearest place under water that was not seen, rather one further up, since air is there. */
export function wayToUnseen(world, from, most = 40) {
    const unseen = (x, y, z) => !world.get(x, y, z);
    const fits = (x, y, z) => (unseen(x, y, z) || free(world.get(x, y, z))) && (unseen(x, y + 1, z) || free(world.get(x, y + 1, z)));
    const ends = ([x, y, z]) => unseen(x, y, z) || unseen(x, y + 1, z);
    // swimming down costs three times as much as it is long
    const ways = function* (at) {
        if (ends(at)) return;
        for (const way of around(at, fits)) yield { at: way.at, length: way.length + (way.at[1] < at[1] ? 2 : 0) };
    };
    return nearest(from, most, ways, ends);
}

/** The nearest place on land, or in water so low that one stands with the head out of it, got to with the head in the air. */
export function wayToLand(world, from, most) {
    const stands = (x, y, z) => {
        const floor = world.get(x, y - 1, z);
        return free(world.get(x, y, z)) && airy(world.get(x, y + 1, z)) && floor?.top >= 0.9 && floor.top <= 1 && !HURTS.has(floor.name);
    };
    const swims = (x, y, z) => wet(world.get(x, y, z)) && airy(world.get(x, y + 1, z));
    const fits = (x, y, z) => swims(x, y, z) || stands(x, y, z);
    const ways = function* ([x, y, z]) {
        for (const { dx, dy, dz, length } of NEXT) {
            if (dx && dz || !(dx || dz) || !fits(x + dx, y + dy, z + dz)) continue;
            // up onto the bank, and down only where the water goes down
            if (dy > 0 && !airy(world.get(x, y + 2, z)) || dy < 0 && !free(world.get(x + dx, y + 1, z + dz))) continue;
            yield { at: [x + dx, y + dy, z + dz], length };
        }
    };
    return nearest(from, most, ways, ([x, y, z]) => stands(x, y, z));
}
