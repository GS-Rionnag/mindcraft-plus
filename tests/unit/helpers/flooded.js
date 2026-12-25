import { SimWorld } from './sim_body.js';

// Random places under water. Single scenes made by hand missed what killed the player in these.

/** The same numbers for the same seed. */
export function random(seed) {
    let state = seed * 7919 % 2147483646 + 1;
    const next = () => (state = state * 16807 % 2147483647) / 2147483647;
    for (let i = 0; i < 5; i++) next();
    return { next, between: (low, high) => low + Math.floor(next() * (high - low + 1)) };
}

const BANK = { y: 64 };

/** Rooms and tunnels two blocks high, all flooded, with one shaft up to the ground. @returns {{world, start, goal}} */
export function cave(seed) {
    const { next, between } = random(seed);
    const world = new SimWorld();
    const bottom = between(50, 57);
    world.fill(-2, bottom, 4, 2, 63, 7, 'water');
    let at = [0, bottom, 7];
    const ends = [];
    for (let i = between(3, 6); i > 0; i--) {
        const [x, y, z] = next() < 0.3 && ends.length ? ends[between(0, ends.length - 1)] : at;
        const length = between(3, 9);
        const [dx, dz] = i % 2 ? [next() < 0.5 ? 1 : -1, 0] : [0, 1];
        const to = [x + dx * length, y, z + dz * length];
        // the middle of the way in may be cut through once more, which does no harm
        world.fill(Math.min(x, to[0]), y, Math.min(z, to[2]), Math.max(x, to[0]), y + 1, Math.max(z, to[2]), 'water');
        const deep = between(0, 2);
        world.fill(to[0] - between(1, 2), y - deep, to[2] - 1, to[0] + between(1, 2), Math.min(61, y + between(1, 4)), to[2] + between(1, 3), 'water');
        at = [to[0], y - deep, to[2]];
        ends.push(at);
    }
    const [x, y, z] = ends[between(0, ends.length - 1)];
    // a goal that is there, or one behind the wall
    return { world, start: { ...BANK, x: next(), z: next(), yaw: next() * 360 - 180 }, goal: next() < 0.5 ? [x, y, z] : [x + 6, y, z + 8] };
}

/** A lake under a roof of stone on pillars, with one hole in it. */
export function roofed(seed) {
    const { next, between } = random(seed);
    const world = new SimWorld();
    const depth = between(9, 19), half = 24;
    world.fill(-half, 63 - depth, -half, half, 62, half, 'water');
    world.fill(-1, 63, 4, 1, 63, 6, 'water');
    for (let i = 0; i < 25; i++) {
        const x = between(-half, half), z = between(-half, half);
        if (Math.abs(x) > 3 || Math.abs(z - 5) > 3) world.fill(x, 63 - depth, z, x + between(0, 2), 62, z + between(0, 2), 'stone');
    }
    const angle = next() * 2 * Math.PI, far = between(8, 15);
    return { world, start: { ...BANK, x: next(), z: next(), yaw: next() * 360 - 180 }, goal: [Math.round(far * Math.cos(angle)), 63 - between(2, depth), Math.round(5 + far * Math.sin(angle))] };
}

/** A wide low hall full of water, with one shaft and a doorway two blocks high to it. */
export function hall(seed) {
    const { next, between } = random(seed);
    const world = new SimWorld();
    world.fill(-1, 57, 3, 1, 63, 5, 'water');
    world.fill(0, 57, 6, 0, 58, 7, 'water');
    world.fill(-11, 57, 8, 11, 58, 30, 'water');
    return { world, start: { x: next() * 3 - 1, z: next() * 2 - 0.5, yaw: next() * 360 - 180 }, goal: [between(-5, 5), 57, between(12, 16)] };
}
