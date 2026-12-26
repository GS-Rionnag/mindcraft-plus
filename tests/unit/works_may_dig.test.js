import { test } from 'node:test';
import assert from 'node:assert/strict';
import minecraftData from 'minecraft-data';
import { NATURAL, STUFF, carries, isFree, mayBreak, nameOf, objection, stuffOf } from '../../src/body/works/may_dig.js';

/** Grass up to y 63, a ridge of stone with an uneven top from z 5 to 7, and what set puts there. */
function world() {
    const set = new Map();
    const at = (x, y, z) => {
        const name = set.get(`${x},${y},${z}`);
        if (name !== undefined) return stuffOf(name && { name });
        if (y <= 63) return stuffOf({ name: y === 63 ? 'grass_block' : 'dirt' });
        return stuffOf({ name: z >= 5 && z <= 7 && y < 67 + Math.abs(x * 7 % 3) ? 'stone' : 'air' });
    };
    return { at, set: (x, y, z, name) => set.set(`${x},${y},${z}`, name) };
}
const cells = [5, 6, 7].flatMap(z => [[0, 65, z], [0, 64, z]]);
const JOB = { stand: [0, 64, 4], exit: [0, 64, 8], cells };

/** What it says when something is put somewhere. */
function saying(job, ...puts) {
    const { at, set } = world();
    for (const put of puts) set(...put);
    return objection(at, job);
}

test('an uneven ridge of stone may be opened', () => assert.equal(saying(JOB), null));

test('what is in the lists is in the game, and nothing in two of them', () => {
    const { blocksByName } = minecraftData('26.1');
    assert.deepEqual(NATURAL.filter(name => !blocksByName[name]), ['cinnabar', 'sulfur']); // newer than the data
    for (const name of NATURAL) assert.equal(nameOf(stuffOf({ name, top: 1 })), name);
    assert.equal(stuffOf({ name: 'snow', top: 0.125 }), STUFF.PLANT);
    assert.ok(Math.max(...NATURAL.map(name => stuffOf({ name, top: 1 }))) < 256);
});

test('what people make counts as built, also what is made of wild things', () => {
    for (const name of ['oak_planks', 'cobblestone', 'stone_bricks', 'glass', 'torch', 'chest', 'dirt_path', 'farmland', 'stripped_oak_log', 'oak_wood', 'oak_fence', 'white_wool',
        'bedrock', 'obsidian', 'carved_pumpkin', 'jack_o_lantern', 'hay_block', 'campfire', 'mossy_cobblestone', 'spawner', 'a_block_of_tomorrow']) assert.equal(stuffOf({ name }), STUFF.BUILT, name);
    assert.equal(stuffOf({ name: 'oak_stairs', liquid: true }), STUFF.BUILT);
    assert.equal(stuffOf({ name: 'glow_lichen', liquid: true }), STUFF.WATER);
});

test('each wild plant on the grass is no reason to go round', () => {
    const { blocksByName } = minecraftData('26.1');
    const wild = `short_grass tall_grass fern large_fern dead_bush bush short_dry_grass tall_dry_grass leaf_litter vine glow_lichen wildflowers pink_petals dandelion poppy blue_orchid allium
        azure_bluet red_tulip orange_tulip white_tulip pink_tulip oxeye_daisy cornflower lily_of_the_valley open_eyeblossom closed_eyeblossom sunflower lilac rose_bush peony firefly_bush
        cactus_flower sugar_cane red_mushroom brown_mushroom cave_vines spore_blossom small_dripleaf pale_hanging_moss oak_log oak_leaves azalea_leaves bamboo cactus sweet_berry_bush melon
        pumpkin cocoa azalea flowering_azalea red_mushroom_block mushroom_stem big_dripleaf pointed_dripstone bone_block bee_nest creaking_heart`.trim().split(/\s+/);
    for (const name of wild) {
        assert.ok(blocksByName[name], name);
        assert.equal(saying(JOB, [2, 64, 3, name]), null, name);
    }
});

test('a small plant goes with the block under it', () => assert.equal(saying({ stand: [0, 64, 3], exit: [0, 66, 5], cells: [[0, 65, 4]] }, [0, 64, 4, 'dirt'], [0, 65, 4, 'grass_block'], [0, 66, 4, 'poppy'], [1, 64, 4, 'dirt']), null));

test('nothing within 5 blocks of what somebody built', () => {
    assert.match(saying(JOB, [4, 64, 5, 'oak_planks']), /somebody built/);
    assert.match(saying(JOB, [5, 64, 5, 'oak_planks']), /somebody built/);
    assert.equal(saying(JOB, [6, 64, 5, 'oak_planks']), null);
    assert.match(saying(JOB, [0, 70, 6, 'torch']), /somebody built/);
    assert.match(saying(JOB, [0, 65, 6, 'cobblestone']), /somebody built/);
});

test('not trees, nor what grows for somebody, nor the block under it', () => {
    assert.match(saying(JOB, [0, 65, 5, 'oak_log']), /tree/);
    assert.match(saying(JOB, [0, 65, 5, 'wheat']), /for somebody|something/);
    assert.match(saying({ stand: [0, 64, 3], exit: [0, 66, 5], cells: [[0, 65, 4]] }, [0, 64, 4, 'dirt'], [0, 65, 4, 'grass_block'], [0, 66, 4, 'oak_sapling']), /grows/);
    assert.match(saying(JOB, [0, 64, 4, 'wheat']), /for somebody/);
    assert.equal(saying(JOB, [0, 65, 5, 'oak_leaves']), null);
});

test('no water or lava in a block or at any side of it', () => {
    for (const name of ['water', 'lava', 'seagrass', 'magma_block'])
        for (const at of [[0, 65, 6], [1, 64, 6], [-1, 65, 6], [0, 66, 6], [0, 63, 5], [0, 64, 8]]) assert.match(saying(JOB, [...at, name]), /water|lava/, `${name} ${at}`);
    assert.equal(saying(JOB, [2, 64, 6, 'lava']), null);
    assert.match(saying(JOB, [2, 64, 6, 'lava'], [0, 64, 6, null]), /lava/); // near a block that was not seen
});

test('at most three falling blocks over one', () => {
    const sand = (from, count) => Array.from({ length: count }, (_, i) => [0, from + i, 5, i % 2 ? 'sand' : 'gravel']);
    assert.equal(saying(JOB, ...sand(66, 3)), null);
    assert.match(saying(JOB, ...sand(66, 4)), /sand/);
    assert.match(saying(JOB, ...sand(66, 2), [0, 68, 5, 'water']), /water/);
});

test('it does not dig what it stands on', () => assert.match(saying({ ...JOB, cells: [[0, 63, 4]] }), /stands/));

test('a floor carries, but not sand over a hole', () => {
    const { at, set } = world();
    assert.ok(carries(at, [0, 63, 4]));
    set(0, 63, 4, 'sand');
    assert.ok(carries(at, [0, 63, 4]));
    set(0, 62, 4, 'air');
    assert.ok(!carries(at, [0, 63, 4]));
    assert.ok(!carries(at, [0, 64, 4]));
});

/** A wall on a plain: how high at x, along z from 5 on, and of what. */
const wall = (high, thick, name = 'stone') => (x, y, z) => stuffOf({ name: y <= 63 ? 'grass_block' : z >= 5 && z < 5 + thick && y < 64 + high(x) ? name : 'air' });
const through = (thick) => ({ stand: [0, 64, 4], exit: [0, 64, 5 + thick], cells: cells.filter(([, , z]) => z < 5 + thick) });

test('a thin even wall is built, also one of stone or dirt', () => {
    for (const thick of [1, 2]) for (const name of ['stone', 'grass_block']) assert.match(objection(wall(() => 3, thick, name), through(thick)), /wall/);
    assert.match(objection(wall(x => x >= -3 && x <= 0 ? 3 : 0, 1), through(1)), /wall/);
    assert.equal(objection(wall(x => x >= -2 && x <= 0 ? 3 : 0, 1), through(1)), null);
    assert.equal(objection(wall(x => 3 + Math.abs(x % 2), 1), through(1)), null);
    assert.equal(objection(wall(() => 3, 3), through(3)), null);
});

test('a wall whose back was not seen beside the way counts as even', () => {
    const real = wall(() => 3, 2), at = (x, y, z) => x !== 0 && z > 5 ? STUFF.UNSEEN : real(x, y, z);
    assert.match(objection(at, through(2)), /wall/);
});

test('bare dirt on top under the open sky was put there', () => {
    const uneven = (x) => 3 + Math.abs(x % 2);
    assert.match(objection(wall(uneven, 2, 'dirt'), through(2)), /bare dirt/);
    const roofed = wall(uneven, 2, 'dirt');
    assert.equal(objection((x, y, z) => y === 72 ? stuffOf({ name: 'stone' }) : roofed(x, y, z), through(2)), null);
    // once it digs, the shape is no longer what it was
    assert.equal(objection(roofed, { ...through(2), exit: null }), null);
});

test('what was never seen is neither free nor to be broken', () => {
    assert.equal(stuffOf(undefined), STUFF.UNSEEN);
    assert.ok(!isFree(STUFF.UNSEEN) && !mayBreak(STUFF.UNSEEN));
});
