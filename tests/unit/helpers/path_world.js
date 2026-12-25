// Made-up worlds for the planner: blocks by the names and states the game uses, with the shapes they have there.

const px = (...box) => box.map(n => n / 16);
const FULL = px(0, 0, 0, 16, 16, 16);
const SIDE = { west: (w, h = 16) => px(0, 0, 0, w, h, 16), east: (w, h = 16) => px(16 - w, 0, 0, 16, h, 16), north: (w, h = 16) => px(0, 0, 0, 16, h, w), south: (w, h = 16) => px(0, 0, 16 - w, 16, h, 16) };
const BACK = { west: 'east', east: 'west', north: 'south', south: 'north' };
const TURN = { east: 'south', south: 'west', west: 'north', north: 'east' };
const AROUND = [['west', -1, 0], ['east', 1, 0], ['north', 0, -1], ['south', 0, 1]];

const THROUGH = /^(air|water|lava|fire|vine|twisting_vines|short_grass|fern|dandelion|poppy|oak_sapling|wheat|carrots|potatoes|beetroots|cobweb|sweet_berry_bush|torch|kelp|seagrass|powder_snow)$|_pressure_plate$/;
const POSTS = [[/_fence$/, 2, 24], [/_wall$/, 4, 24], [/iron_bars$|glass_pane$/, 1, 16]];
const LOW = { stone_slab: 8, white_carpet: 1, red_carpet: 1, snow: 2, dirt_path: 15, farmland: 15, soul_sand: 14, campfire: 7, honey_block: 15, mud: 14, lily_pad: 1.5, enchanting_table: 12, stonecutter: 9, white_bed: 9 };
export const HURT = /^(lava|fire|campfire|magma_block|cactus|sweet_berry_bush|wither_rose|cobweb|powder_snow)$/;

/** 'oak_door[half=lower,facing=east]' as {name, facing, ...}. */
export function parse(text) {
    const [, name, states] = /^([a-z_:]+)(?:\[(.*)\])?$/.exec(text);
    const block = { name };
    for (const state of states?.split(',') ?? []) {
        const [key, value] = state.split('=');
        block[key] = value === 'true' ? true : value === 'false' ? false : value;
    }
    return block;
}

export class DrawnWorld {
    /** @param {number[]} size - everything from 0 up to it is known to be air, unless told otherwise. */
    constructor(size, known = true) {
        this.size = size;
        this.blocks = new Map();
        this.known = known;
        this.asked = 0;
    }

    at(x, y, z) {
        const inside = [x, y, z].every((n, i) => n >= 0 && n < this.size[i]);
        return this.blocks.get(`${x},${y},${z}`) ?? (inside && this.known ? { name: 'air' } : undefined);
    }

    set(x, y, z, text) {
        this.blocks.set(`${x},${y},${z}`, parse(text));
        return this;
    }

    /** As the game's /fill, so that this can be given to the courses of tests/challenges to build in. */
    fill(x1, y1, z1, x2, y2, z2, text, mode = '') {
        for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++)
            for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++)
                for (let z = Math.min(z1, z2); z <= Math.max(z1, z2); z++) {
                    const [how, what] = mode.split(' ');
                    if (how === 'replace' && this.at(x, y, z)?.name !== what) continue;
                    const shell = x === x1 || x === x2 || y === y1 || y === y2 || z === z1 || z === z2;
                    this.set(x, y, z, how === 'hollow' && !shell ? 'air' : text);
                }
        return this;
    }

    carve(...box) {
        return this.fill(...box, 'air');
    }

    /** The shell of barriers that the courses are built in. */
    enclose() {
        const [sx, sy, sz] = this.size;
        for (let x = -1; x <= sx; x++) for (let y = -1; y <= sy; y++) for (let z = -1; z <= sz; z++)
            if (x < 0 || y < 0 || z < 0 || x === sx || y === sy || z === sz) this.set(x, y, z, 'barrier');
        return this;
    }

    summon() {
        return this;
    }

    hide(x1, y1, z1, x2 = x1, y2 = y1, z2 = z1) {
        for (let x = x1; x <= x2; x++) for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) this.blocks.set(`${x},${y},${z}`, undefined);
        const { at } = DrawnWorld.prototype;
        this.at = (x, y, z) => this.blocks.has(`${x},${y},${z}`) ? this.blocks.get(`${x},${y},${z}`) : at.call(this, x, y, z);
        return this;
    }

    /** What stands in the way of a body there: boxes of [x1, y1, z1, x2, y2, z2] within the block. */
    boxes(x, y, z) {
        const block = this.at(x, y, z);
        if (!block || THROUGH.test(block.name)) return [];
        const { name, facing = 'north' } = block;
        if (LOW[name]) return [name === 'stone_slab' && block.type === 'top' ? px(0, 8, 0, 16, 16, 16) : px(0, 0, 0, 16, LOW[name], 16)];
        if (name === 'ladder') return [SIDE[BACK[facing]](3)];
        if (name === 'hopper') return [px(0, 10, 0, 16, 11, 16), px(0, 11, 0, 2, 16, 16), px(14, 11, 0, 16, 16, 16), px(0, 11, 0, 16, 16, 2), px(0, 11, 14, 16, 16, 16)];
        if (name === 'chest') return [px(1, 0, 1, 15, 14, 15)];
        if (/_door$/.test(name)) return [SIDE[block.open ? BACK[TURN[facing]] : BACK[facing]](3)];
        if (/_trapdoor$/.test(name)) return [block.open ? SIDE[BACK[facing]](3) : block.half === 'top' ? px(0, 13, 0, 16, 16, 16) : px(0, 0, 0, 16, 3, 16)];
        if (/_fence_gate$/.test(name)) return block.open ? [] : [facing === 'east' || facing === 'west' ? px(6, 0, 0, 10, 24, 16) : px(0, 0, 6, 16, 24, 10)];
        if (/_stairs$/.test(name)) {
            const upside_down = block.half === 'top';
            const half = SIDE[facing](8);
            return [upside_down ? px(0, 8, 0, 16, 16, 16) : px(0, 0, 0, 16, 8, 16), half];
        }
        for (const [kind, half, height] of POSTS) {
            if (!kind.test(name)) continue;
            const boxes = [px(8 - half, 0, 8 - half, 8 + half, height, 8 + half)];
            for (const [side, dx, dz] of AROUND) {
                const beside = this.at(x + dx, y, z + dz);
                if (!beside || !(kind.test(beside.name) || this.isFull(x + dx, y, z + dz))) continue;
                const arm = [...boxes[0]];
                if (side === 'west') arm[0] = 0;
                if (side === 'east') arm[3] = 1;
                if (side === 'north') arm[2] = 0;
                if (side === 'south') arm[5] = 1;
                boxes.push(arm);
            }
            return boxes;
        }
        return [FULL];
    }

    isFull(x, y, z) {
        const block = this.at(x, y, z);
        return !!block && !THROUGH.test(block.name) && !LOW[block.name] && !/ladder|chest|hopper|_door|trapdoor|_gate|_stairs|_fence|_wall|_bars|_pane/.test(block.name);
    }

    /** As the memory of the world gives it. tell_state false leaves out what the mod may not tell. */
    get(x, y, z) {
        this.asked++;
        const block = this.at(x, y, z);
        if (!block) return undefined;
        const boxes = this.boxes(x, y, z);
        const seen = { x, y, z, name: block.name };
        if (boxes.length) {
            seen.bottom = Math.min(...boxes.map(b => b[1]));
            seen.top = Math.max(...boxes.map(b => b[4]));
        }
        if (['water', 'lava', 'kelp', 'seagrass'].includes(block.name) || block.waterlogged) seen.liquid = true;
        if (this.tell_state !== false) for (const key of ['open', 'facing', 'half']) if (block[key] !== undefined) seen[key] = block[key];
        if (/_(fence_gate|door|trapdoor)$/.test(block.name) && this.tell_state !== false) seen.open ??= false;
        return seen;
    }
}

/**
 * A world from drawings, one per height from y = 0, rows going south and letters east. The legend gives each letter a
 * block; '?' is never seen, ' ' is air, '#' is stone, and S and G are air at the start and the goal.
 * Barriers close it off, unless part of it is unseen.
 */
export function draw(layers, legend = {}) {
    const rows = layers.map(layer => layer.split('|'));
    const width = Math.max(...rows.flat().map(row => row.length));
    const depth = Math.max(...rows.map(r => r.length));
    const world = new DrawnWorld([width, layers.length + 3, depth]);
    const found = {};
    rows.forEach((layer, y) => layer.forEach((row, z) => [...row].forEach((letter, x) => {
        if (letter === 'S' || letter === 'G') found[letter] = { x: x + 0.5, y, z: z + 0.5 };
        else if (letter === '?') world.hide(x, y, z);
        else if (letter !== ' ') world.set(x, y, z, legend[letter] ?? 'stone');
    })));
    if (!layers.join().includes('?')) world.enclose();
    return { world, from: found.S, goal: found.G && { ...found.G, radius: 0.4 } };
}
