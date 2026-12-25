import { DrawnWorld } from './path_world.js';

/** 100 by 100 by 40 known blocks of hills, with trees, boulders, ponds and lava. */
export function largeWorld(seed) {
    const world = new DrawnWorld([100, 40, 100]);
    const wave = (x, z) => Math.floor(14 + 5 * Math.sin(x / 9 + seed) + 4 * Math.cos(z / 7 + seed) + 2 * Math.sin((x + z) / 4));
    const noise = (x, z, n) => { const v = Math.sin(x * 127.1 + z * 311.7 + n * 74.7 + seed) * 43758.5453; return v - Math.floor(v); };
    for (let x = 0; x < 100; x++) for (let z = 0; z < 100; z++) {
        const height = wave(x, z);
        for (let y = 0; y <= height; y++) world.set(x, y, z, 'stone');
        for (let y = height + 1; y <= 8; y++) world.set(x, y, z, 'water');
        const edge = x < 4 || z < 4 || x > 95 || z > 95 || Math.abs(x - 50) < 3 && Math.abs(z - 50) < 3;
        if (edge) continue;
        if (noise(x, z, 1) < 0.02) world.fill(x, height + 1, z, x, height + 5, z, 'oak_log').fill(x - 1, height + 4, z - 1, x + 1, height + 6, z + 1, 'oak_leaves', 'replace air');
        else if (noise(x, z, 2) < 0.05) world.set(x, height + 1, z, noise(x, z, 3) < 0.5 ? 'stone' : 'short_grass');
        else if (noise(x, z, 4) < 0.01) world.set(x, height, z, 'lava');
    }
    return { world, ground: wave, known: 100 * 100 * 40 };
}

/** A flat field of 100 by 100 where nearly all of it has to be searched. */
export function wallAcross() {
    const world = new DrawnWorld([100, 6, 100]);
    world.fill(0, 0, 0, 99, 0, 99, 'stone');
    for (let x = 5, n = 0; x < 95; x += 5, n++) world.fill(x, 1, n % 2 ? 0 : 1, x, 4, n % 2 ? 98 : 99, 'stone');
    world.enclose();
    return { world, from: { x: 1.5, y: 1, z: 50.5 }, goal: { x: 97.5, y: 1, z: 50.5, radius: 1 } };
}

/** A known flat field of 110 by 100 with a wall this wide in its middle, `before` blocks from the start. */
export function wideWall(wide, before) {
    const world = new DrawnWorld([110, 6, 100]);
    world.fill(0, 0, 0, 109, 0, 99, 'stone');
    const left = 55 - Math.floor(wide / 2);
    world.fill(left, 1, 50, left + wide - 1, 4, 50, 'stone');
    world.enclose();
    return { world, from: { x: 55.5, y: 1, z: 50.5 - before }, goal: { x: 55.5, y: 1, z: 60.5, radius: 1 } };
}

/** A field of 46 by 46 with 14 walls anywhere. on_wall puts the goal on top of one, where nobody can get. */
export function fieldOfWalls(seed, on_wall) {
    const random = (n) => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return Math.floor((seed >> 8) % n);
    };
    const world = new DrawnWorld([46, 9, 46]);
    world.fill(0, 0, 0, 45, 0, 45, 'stone').fill(0, 1, 0, 45, 4, 45, 'stone').carve(1, 1, 1, 44, 4, 44);
    for (let i = 0; i < 14; i++) {
        const x = 2 + random(41), z = 2 + random(41), length = 5 + random(16);
        if (random(2)) world.fill(x, 1, z, Math.min(44, x + length), 4, z, 'stone');
        else world.fill(x, 1, z, x, 4, Math.min(44, z + length), 'stone');
    }
    world.carve(1, 1, 1, 3, 4, 3).carve(41, 1, 41, 44, 4, 44);
    if (on_wall) world.fill(43, 1, 43, 43, 4, 43, 'stone');
    return { world, from: { x: 2.5, y: 1, z: 2.5 }, goal: { x: 43.5, y: on_wall ? 5 : 1, z: 43.5, radius: on_wall ? 0.5 : 1 } };
}
