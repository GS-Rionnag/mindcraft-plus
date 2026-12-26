// What the bot may dig on its way, and what it must never touch. All of it is here, so that it can be read in one go. These
// are vetoes: no price and no hurry overrides them. What is not in one of the lists was built by somebody.

const names = (text) => text.trim().split(/\s+/);

/** What lies in the ground by itself. Never bedrock, nor obsidian, which takes minutes. */
export const NATURAL = names(`
    stone granite diorite andesite deepslate tuff calcite cinnabar sulfur dirt coarse_dirt rooted_dirt grass_block podzol mycelium mud clay
    sand red_sand suspicious_sand suspicious_gravel gravel sandstone red_sandstone terracotta white_terracotta orange_terracotta
    yellow_terracotta brown_terracotta red_terracotta light_gray_terracotta snow snow_block ice packed_ice blue_ice moss_block
    pale_moss_block coal_ore iron_ore copper_ore gold_ore redstone_ore lapis_ore diamond_ore emerald_ore
    deepslate_coal_ore deepslate_iron_ore deepslate_copper_ore deepslate_gold_ore deepslate_redstone_ore deepslate_lapis_ore
    deepslate_diamond_ore deepslate_emerald_ore nether_gold_ore nether_quartz_ore raw_iron_block raw_copper_block amethyst_block
    dripstone_block basalt smooth_basalt blackstone netherrack crimson_nylium warped_nylium soul_sand soul_soil end_stone sculk
    infested_stone infested_deepslate mangrove_roots muddy_mangrove_roots`);

/** What comes down when nothing is under it. */
const FALLS = new Set(names('sand red_sand suspicious_sand gravel suspicious_gravel'));

/** Grows by itself, and a body passes through it. It goes with the block under it. */
const PLANT = new RegExp('^(short_grass|tall_grass|fern|large_fern|dead_bush|bush|short_dry_grass|tall_dry_grass|leaf_litter|vine|glow_lichen|hanging_roots|cobweb|' +
    'wildflowers|pink_petals|dandelion|poppy|blue_orchid|allium|azure_bluet|(red|orange|white|pink)_tulip|oxeye_daisy|cornflower|lily_of_the_valley|(open|closed)_eyeblossom|' +
    'sunflower|lilac|rose_bush|peony|firefly_bush|cactus_flower|sugar_cane|(red|brown)_mushroom|cave_vines(_plant)?|spore_blossom|big_dripleaf_stem|small_dripleaf|' +
    'pale_hanging_moss|sculk_vein|(pale_)?moss_carpet)$');
/** Grows by itself and is in the way. It is left where it is, but it does not mean that somebody lives here. */
const WILD = /^(?!stripped_).*_log$|^(bamboo|cactus|sweet_berry_bush|melon|pumpkin|cocoa|(flowering_)?azalea|(red|brown)_mushroom_block|mushroom_stem|big_dripleaf|pointed_dripstone|bone_block|bee_nest|creaking_heart|lily_pad)$/;
const IN_WATER = /^(water|bubble_column|seagrass|tall_seagrass|kelp|kelp_plant)$/;
const HARMFUL = /^(lava|fire|soul_fire|magma_block|powder_snow)$/;
/** Growing for somebody. Farmland is not here: nature makes none, so it counts as built. */
const GROWN = /_sapling$|^(mangrove_propagule|wheat|carrots|potatoes|beetroots|nether_wart|torchflower_crop|pitcher_crop|(attached_)?(melon|pumpkin)_stem)$/;

/** What a block is for digging, as a number below 256, for WorldMemory.box(). From FIRST on it is one number for each of NATURAL. */
export const STUFF = { UNSEEN: 0, AIR: 1, WATER: 2, LAVA: 3, PLANT: 4, WILD: 5, LEAVES: 6, GROWN: 7, BUILT: 8, FIRST: 16 };
const { UNSEEN, AIR, WATER, LAVA, BUILT, FIRST } = STUFF;

const NUMBERS = new Map(NATURAL.map((name, i) => [name, FIRST + i]));
const FALLING = new Set([...FALLS].map(name => NUMBERS.get(name)));
const DIRT = NUMBERS.get('dirt');

const THIN_SNOW = 0.3; // blocks. It lies on what is under it, and goes with that

/** @param {{name, top, liquid}} [block] - as the memory has it. None was never seen. */
export function stuffOf(block) {
    if (!block) return UNSEEN;
    const { name, top = 0, liquid } = block;
    if (/^(cave_|void_)?air$/.test(name)) return AIR;
    if (HARMFUL.test(name)) return LAVA;
    if (IN_WATER.test(name)) return WATER;
    if (name === 'snow' && top < THIN_SNOW) return STUFF.PLANT;
    const stuff = NUMBERS.get(name) ?? (name.endsWith('_leaves') ? STUFF.LEAVES : PLANT.test(name) ? STUFF.PLANT : WILD.test(name) ? STUFF.WILD : GROWN.test(name) ? STUFF.GROWN : BUILT);
    return liquid && stuff !== BUILT && stuff !== STUFF.GROWN ? WATER : stuff;
}

/** The name of a natural block by its number. Leaves are all alike. */
export const nameOf = (stuff) => stuff === STUFF.LEAVES ? 'oak_leaves' : NATURAL[stuff - FIRST];
export const mayBreak = (stuff) => stuff >= FIRST || stuff === STUFF.LEAVES;
export const falls = (stuff) => FALLING.has(stuff);
/** A body passes. What was never seen is not free. */
export const isFree = (stuff) => stuff === AIR || stuff === STUFF.PLANT;
export const isFirm = (stuff) => stuff >= FIRST || stuff === STUFF.LEAVES || stuff === STUFF.WILD || stuff === BUILT;

export const FROM_BUILT = 5; // blocks around what somebody built in which nothing is dug
export const MOST_FALLING = 3; // blocks of sand over one that is dug
const FROM_LAVA = 8; // blocks around lava in which nothing is opened that was not seen
const WALL = 4; // columns of the same thickness and height that make a wall
const THIN = 2; // blocks, the thickest that counts as such a wall
const HIGHEST = 16; // blocks looked up along a wall, and for the sky
const SIDES = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];

const text = ([x, y, z]) => `(${x}, ${y}, ${z})`;

/** Whether one of a kind is within some blocks of a box. */
function near(at, cells, range, kind) {
    const low = [0, 1, 2].map(i => Math.min(...cells.map(cell => cell[i])) - range), high = [0, 1, 2].map(i => Math.max(...cells.map(cell => cell[i])) + range);
    for (let y = low[1]; y <= high[1]; y++) for (let z = low[2]; z <= high[2]; z++) for (let x = low[0]; x <= high[0]; x++)
        if (at(x, y, z) === kind && cells.some(cell => Math.max(Math.abs(cell[0] - x), Math.abs(cell[1] - y), Math.abs(cell[2] - z)) <= range)) return [x, y, z];
    return null;
}

/** Whether a wall of the same thickness and height goes on over some columns, as people make them. What was not seen counts as the same. */
function evenWall(at, stand, exit) {
    const dx = Math.sign(exit[0] - stand[0]), dz = Math.sign(exit[2] - stand[2]), y = stand[1];
    const shape = (side) => {
        const cell = (along, up) => at(stand[0] + dx * along + dz * side, y + up, stand[2] + dz * along + dx * side);
        if (!isFirm(cell(1, 0)) || isFirm(cell(0, 0))) return null;
        const heights = [];
        for (let along = 1; along <= THIN + 1; along++) {
            if (cell(along, 0) === UNSEEN) return { heights, open: true };
            if (!isFirm(cell(along, 0))) return { heights, open: false };
            let up = 1;
            while (up < HIGHEST && isFirm(cell(along, up))) up++;
            heights.push(cell(along, up) === UNSEEN ? null : up);
        }
        return null; // too thick
    };
    const own = shape(0);
    if (!own || own.open) return false;
    const same = (other) => other && (other.open ? other.heights.length <= own.heights.length : other.heights.length === own.heights.length) &&
        other.heights.every((height, i) => height === own.heights[i] || height === null || own.heights[i] === null);
    let count = 1;
    for (const way of [-1, 1]) for (let side = way; count < WALL && same(shape(side)); side += way) count++;
    return count >= WALL;
}

/** Whether the top of a column is dirt with no grass on it under the open sky. Nature has that on 2 columns of 1,000, who builds with dirt nearly always. */
function bareTop(at, [x, y, z]) {
    let top = y;
    while (top < y + HIGHEST && isFirm(at(x, top + 1, z))) top++;
    if (at(x, top, z) !== DIRT || at(x, top + 1, z) !== AIR) return false;
    for (let up = 2; up <= HIGHEST; up++) if (isFirm(at(x, top + up, z))) return false;
    return true;
}

/**
 * Why these blocks must not be dug, in words, or null.
 * @param {function(number, number, number): number} at - what is at a place, as stuffOf says it.
 * @param {{cells: number[][], stand: number[], exit: ?number[]}} job - what is dug, and the blocks the feet are in before and after.
 *   Without exit only the blocks are asked about and not the shape of what they are part of: that is for a job already begun,
 *   when the shape is no longer what it was.
 */
export function objection(at, { cells, stand, exit = null }) {
    const listed = new Set(cells.map(cell => cell.join()));
    for (const cell of cells) {
        const [x, y, z] = cell, stuff = at(x, y, z);
        if (stuff !== UNSEEN && !isFree(stuff) && !mayBreak(stuff)) return `${{ [WATER]: 'water', [LAVA]: 'lava', [STUFF.WILD]: 'a tree or a plant', [STUFF.GROWN]: 'something that grows for somebody', [BUILT]: 'something that somebody built' }[stuff]} at ${text(cell)}`;
        if (x === stand[0] && z === stand[2] && y < stand[1]) return `it stands on ${text(cell)}`;
        for (const [dx, dy, dz] of SIDES) {
            const beside = at(x + dx, y + dy, z + dz);
            if (beside === WATER || beside === LAVA) return `${beside === WATER ? 'water' : 'lava'} at ${text([x + dx, y + dy, z + dz])}`;
        }
        if (listed.has([x, y + 1, z].join())) continue;
        let up = y + 1;
        while (falls(at(x, up, z))) up++;
        if (up - y - 1 > MOST_FALLING) return `too much sand or gravel over ${text(cell)}`;
        const over = at(x, up, z);
        if (over === STUFF.GROWN || over === STUFF.WILD) return `something grows on ${text([x, up - 1, z])}`;
        // it comes down with what is under it
        if (up > y + 1 && (over === WATER || over === LAVA)) return `${over === WATER ? 'water' : 'lava'} at ${text([x, up, z])}`;
    }
    const built = near(at, cells, FROM_BUILT, BUILT);
    if (built) return `something that somebody built is at ${text(built)}`;
    const unseen = cells.filter(([x, y, z]) => at(x, y, z) === UNSEEN), lava = unseen.length ? near(at, unseen, FROM_LAVA, LAVA) : null;
    if (lava) return `lava at ${text(lava)}, near what was not seen`;
    if (!exit) return null;
    const crop = [stand, exit].find(place => at(...place) === STUFF.GROWN);
    if (crop) return `something that grows for somebody at ${text(crop)}`; // the first click would break it
    if (evenWall(at, stand, exit)) return 'it looks like a wall that somebody built';
    const bare = cells.find(cell => at(...cell) !== UNSEEN && bareTop(at, cell));
    if (bare) return `bare dirt on top at ${text(bare)} looks as if somebody put it there`;
    return null;
}

/** Whether a floor carries: it is firm, and no sand over a hole, which comes down when something beside it changes. */
export function carries(at, [x, y, z]) {
    const stuff = at(x, y, z);
    return isFirm(stuff) && stuff !== STUFF.WILD && !(falls(stuff) && [AIR, STUFF.PLANT, WATER, LAVA].includes(at(x, y - 1, z)));
}
