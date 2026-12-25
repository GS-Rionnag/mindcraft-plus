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
