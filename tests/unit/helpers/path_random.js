import { seeded } from '../../challenges/lib/cell.js';
import { planPath } from '../../../src/body/path/plan.js';
import { checkMoves } from './path_check.js';
import { DrawnWorld } from './path_world.js';

const CLUTTER = ('stone stone stone air air air air stone_slab oak_fence cobblestone_wall chest white_carpet ice soul_sand honey_block dirt_path farmland ' +
    'stone_slab[type=top] iron_bars magma_block lava cactus cobweb water water ladder[facing=north] ladder[facing=south] ladder[facing=west] vine ' +
    'oak_stairs[facing=east,half=bottom] oak_stairs[facing=north,half=top] oak_trapdoor[half=top] oak_trapdoor[open=true,facing=west] ' +
    'oak_fence_gate[facing=east] short_grass').split(' ');
const LADDER_BACK = { north: [0, 1], south: [0, -1], west: [1, 0], east: [-1, 0] };

/** A small, rough world full of odd blocks. Some have holes in what is known, some do not tell how doors stand. */
export function randomWorld(seed) {
    const rng = seeded(seed);
    const world = new DrawnWorld([16, 9, 16]);
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
        const height = rng.int(0, 3);
        for (let y = 0; y <= height; y++) world.set(x, y, z, rng() < 0.9 ? 'stone' : rng.pick(CLUTTER));
        if (rng() < 0.35) world.set(x, height + 1, z, rng.pick(CLUTTER));
        if (rng() < 0.15) world.set(x, height + 2, z, rng.pick(CLUTTER));
        if (rng() < 0.05) world.set(x, height + 4, z, 'stone');
    }
    for (let i = 0; i < 4; i++) {
        const x = rng.int(1, 13), z = rng.int(1, 13);
        world.fill(x, 1, z, x, 3, z, 'water');
    }
    for (let i = 0; i < 4; i++) {
        const x = rng.int(1, 13), z = rng.int(1, 13), facing = rng.pick(['east', 'south']);
        const [a, b] = facing === 'east' ? [0, 1] : [1, 0];
        for (const side of [-1, 1]) world.fill(x + a * side, 0, z + b * side, x + a * side, 3, z + b * side, 'stone');
        world.set(x, 0, z, 'stone').set(x, 1, z, `oak_door[half=lower,facing=${facing}]`).set(x, 2, z, `oak_door[half=upper,facing=${facing}]`);
    }
    if (seed % 2) for (let i = 0; i < 10; i++) {
        const x = rng.int(0, 15), y = rng.int(0, 6), z = rng.int(0, 15);
        world.hide(x, y, z, x + 1, y + 1, z);
    }
    world.tell_state = seed % 3 !== 0;
    for (const at of [1, 14]) world.fill(at, 0, at, at, 1, at, 'stone').fill(at, 2, at, at, 8, at, 'air');
    // a ladder hangs on something
    for (const [key, block] of world.blocks) {
        if (block?.name !== 'ladder') continue;
        const [x, y, z] = key.split(',').map(Number);
        const [dx, dz] = LADDER_BACK[block.facing];
        if (!world.isFull(x + dx, y, z + dz)) world.set(x, y, z, 'air');
    }
    return { world, from: { x: 1.5, y: 2, z: 1.5 }, goal: { x: 14.5, y: 2, z: 14.5, radius: 0.5 } };
}

/** Plans in these worlds and checks every move. @returns {{problems: string[], statuses: Object, types: Object}} */
export function checkRandomWorlds(first, last) {
    const problems = [], statuses = {}, types = {};
    for (let seed = first; seed <= last; seed++) {
        const { world, from, goal } = randomWorld(seed);
        const { status, moves } = planPath(world, from, goal);
        statuses[status] = (statuses[status] ?? 0) + 1;
        for (const { type } of moves) types[type] = (types[type] ?? 0) + 1;
        try {
            const [x, y, z] = checkMoves(world, from, moves);
            if (status === 'found' && (x !== 14 || y !== 2 || z !== 14)) problems.push(`seed ${seed}: ends at (${x}, ${y}, ${z})`);
        } catch (error) {
            problems.push(`seed ${seed}: ${error.message}`);
        }
    }
    return { problems, statuses, types };
}
