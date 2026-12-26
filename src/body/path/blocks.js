// What each block means for a body that is 0.6 wide and 1.8 high: can it be stood on, passed through, climbed or
// opened, and does it hurt. Judged from what body.blocksAt gives, so by name where heights do not say enough.

const list = (names) => new Set(names.split(' '));

/** Blocks not to touch, stand on or get stuck in. */
export const HURTS = list('lava fire soul_fire campfire soul_campfire magma_block cactus sweet_berry_bush wither_rose pointed_dripstone ' +
    'powder_snow cobweb nether_portal end_portal end_gateway bubble_column lava_cauldron powder_snow_cauldron');
const CLIMBABLE = list('ladder vine twisting_vines twisting_vines_plant weeping_vines weeping_vines_plant cave_vines cave_vines_plant');
const NO_FOOTING = list('cauldron water_cauldron composter lantern soul_lantern chain iron_chain end_rod lightning_rod brewing_stand bell conduit cocoa ' +
    'bamboo big_dripleaf hopper flower_pot sea_pickle turtle_egg sniffer_egg decorated_pot scaffolding');
const NO_FOOTING_ENDS = /(_lantern|_chain|_head|_skull|candle|_lightning_rod|_amethyst_bud|amethyst_cluster)$/;
const SLIPPERY = list('ice packed_ice blue_ice frosted_ice');
const HOLDS_BACK = list('soul_sand honey_block'); // jumps from these are short or slow

/** The four ways, as [dx, dz], and how a block names them. */
export const DIRECTIONS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const FACING = { east: 0, south: 1, west: 2, north: 3 };
export const opposite = (direction) => (direction + 2) % 4;

const NOTHING = {
    free: true, // a body in the middle of the block passes
    solid: false, bottom: 0, top: 0, // what it stands in the way with
    footing: false, // its top can be stood on
    narrow: 0, // half the width of its top, when that is less than a body needs to be at ease
    hurts: false, water: false, climb: false,
    door: false, // a wooden door or a shut gate, or any open door
    gate: false, shut: false, upper: false,
    trapdoor: false, // an open one, which is a thin panel on one side
    panel: -1, // the side a thin panel is on
    facing: -1, stairs: false, slippery: false, holds_back: false, crop: false,
    crown: false, // leaves: they hold, but that is up in a tree
};

export const AIR = NOTHING;
export const floorOf = (top) => ({ ...NOTHING, free: false, solid: true, footing: true, top });

function narrowness(name, top) {
    if (/_fence$/.test(name)) return 0.125;
    if (/_wall$/.test(name)) return 0.25;
    if (/(^|_)bars$|glass_pane$/.test(name)) return 0.0625;
    return top <= 0.6 && (NO_FOOTING.has(name) || NO_FOOTING_ENDS.test(name)) ? 0.125 : 0;
}

/** @param {{name, bottom, top, liquid, open, facing, half, climbable}} block - as body.blocksAt gives it. */
export function classify(block) {
    const { name, top } = block;
    if (name === 'air' || name === 'cave_air') return AIR;
    const facing = FACING[block.facing] ?? -1;
    if (HURTS.has(name)) return { ...NOTHING, free: false, solid: top !== undefined, top: top ?? 0, bottom: block.bottom ?? 0, hurts: true, water: false };
    if (name !== 'scaffolding' && (block.climbable || CLIMBABLE.has(name)))
        return { ...NOTHING, climb: true, water: !!block.liquid, facing, panel: name === 'ladder' && facing >= 0 ? opposite(facing) : -1 };
    if (/_door$/.test(name)) {
        const usable = name !== 'iron_door' || block.open === true;
        return { ...NOTHING, free: false, solid: true, top: 1, door: usable, shut: block.open !== true, upper: block.half === 'upper', facing };
    }
    if (/_fence_gate$/.test(name)) {
        if (block.open === true || top === undefined) return { ...NOTHING, water: !!block.liquid };
        return { ...NOTHING, free: false, solid: true, top, door: true, gate: true, shut: true, facing };
    }
    if (top === undefined) return block.liquid ? { ...NOTHING, water: true } : AIR;
    const bottom = block.bottom ?? 0;
    if (/_trapdoor$/.test(name) && (block.open ?? (bottom < 0.01 && top >= 1)))
        return { ...NOTHING, free: false, solid: true, top: 1, trapdoor: true, facing };
    const narrow = narrowness(name, top);
    return {
        ...NOTHING, free: false, solid: true, bottom, top, narrow,
        footing: narrow > 0 || !(NO_FOOTING.has(name) || NO_FOOTING_ENDS.test(name)),
        facing, stairs: /_stairs$/.test(name) && block.half === 'bottom' && facing >= 0,
        slippery: SLIPPERY.has(name), holds_back: HOLDS_BACK.has(name), crop: name === 'farmland', crown: name.endsWith('_leaves'),
    };
}
