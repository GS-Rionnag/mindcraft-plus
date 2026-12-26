// What people left on the land of the big run, as commands: a small house, a footbridge with two planks missing, a rock with coal by the stream,
// an old mine, and a path with lanterns to it. Where they go comes from search.js, and how high the ground is from a map of survey.js. Nothing here depends on one land.

const SIDES = { east: [1, 0], south: [0, 1], west: [-1, 0], north: [0, -1] };
const NAMES = Object.keys(SIDES);
const nameOf = ([dx, dz]) => NAMES.find(name => SIDES[name][0] === dx && SIDES[name][1] === dz);

/** Blocks around a place, counted forward, to the right and up as one looks to a side. */
class Frame {
    constructor(at, y, side) {
        const [dx, dz] = SIDES[side];
        Object.assign(this, { at, y, forward: [dx, dz], right: [-dz, dx], commands: [] });
    }
    flat(f, r) { return [this.at[0] + this.forward[0] * f + this.right[0] * r, this.at[1] + this.forward[1] * f + this.right[1] * r]; }
    place(f, r, up) { const [x, z] = this.flat(f, r); return [x, this.y + up, z]; }
    /** The name of the side that is forward, right, back or left of it. */
    side(way) { const [f, r] = { forward: [1, 0], right: [0, 1], back: [-1, 0], left: [0, -1] }[way]; return nameOf([this.forward[0] * f + this.right[0] * r, this.forward[1] * f + this.right[1] * r]); }
    set(f, r, up, block) { this.commands.push(`setblock ${this.place(f, r, up).join(' ')} ${block}`); }
    /** @param {string} [how] - of the fill command, such as "replace #minecraft:logs". */
    fill([f1, r1, up1], [f2, r2, up2], block, how = '') { this.commands.push(`fill ${this.place(f1, r1, up1).join(' ')} ${this.place(f2, r2, up2).join(' ')} ${block}${how && ` ${how}`}`); }
}

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

// blocks that no wish of the bot asks for, or it would take the house down for its stone
const WALL = 'spruce_planks', ROOF = 'dark_oak_slab', FOOT = 'stone_bricks', POST = 'stripped_spruce_wood';

const LOOT = [['bread', 3], ['string', 4], ['leather', 1], ['paper', 6], ['flower_pot', 1], ['white_wool', 2]];

/** Seven by seven, its door towards the stream, and the floor one above the ground. */
function house(land, { house: at, over }) {
    const inside = range(-3, 3).flatMap(f => range(-3, 3).map(r => new Frame(at, 0, over).flat(f, r)));
    const h = new Frame(at, Math.max(...inside.map(spot => land.ground(spot))) + 1, over);
    h.fill([-3, -3, 1], [3, 3, 9], 'air');
    h.fill([-3, -3, -4], [3, 3, -1], FOOT, 'replace #minecraft:replaceable');
    h.fill([-3, -3, 0], [3, 3, 0], FOOT);
    h.fill([-2, -2, 0], [2, 2, 0], WALL);
    h.fill([-3, -3, 1], [3, 3, 4], WALL);
    h.fill([-2, -2, 1], [2, 2, 3], 'air');
    for (const [f, r] of [[-3, -3], [-3, 3], [3, -3], [3, 3]]) h.fill([f, r, 1], [f, r, 4], POST);
    h.fill([-4, -4, 4], [4, 4, 4], `${ROOF}[type=top]`, 'replace #minecraft:replaceable');
    h.fill([-3, -3, 5], [3, 3, 5], ROOF);
    for (const [f, r] of [[0, -3], [0, 3], [-3, 0]]) h.set(f, r, 2, 'glass');
    h.set(3, 2, 2, 'glass');
    const door = (half) => `spruce_door[facing=${h.side('back')},half=${half},hinge=left,open=false]`;
    h.set(3, 0, 1, door('lower'));
    h.set(3, 0, 2, door('upper'));
    // steps down to the ground in front, with room over them
    const bottom = Math.min(land.ground(h.flat(4, 0)), land.ground(h.flat(5, 0)));
    const steps = Math.max(1, h.y - bottom);
    for (let i = 0; i < steps; i++) {
        h.fill([4 + i, -1, 1 - i], [4 + i, 1, 3], 'air');
        h.fill([4 + i, -1, -4], [4 + i, 1, -i], FOOT, 'replace #minecraft:replaceable');
        h.fill([4 + i, -1, -i], [4 + i, 1, -i], `spruce_stairs[facing=${h.side('back')}]`);
    }
    h.set(4, 2, 4, `${ROOF}[type=top]`);
    h.set(4, 2, 3, 'lantern[hanging=true]');
    const chest = h.place(-2, 1, 1);
    h.set(-2, 1, 1, `chest[facing=${h.side('forward')}]`);
    LOOT.forEach(([item, count], i) => h.commands.push(`item replace block ${chest.join(' ')} container.${(i * 5 + 2) % 27} with ${item} ${count}`));
    h.set(-2, -2, 1, `red_bed[facing=${h.side('back')},part=head]`);
    h.set(-1, -2, 1, `red_bed[facing=${h.side('back')},part=foot]`);
    h.set(-2, 2, 1, 'bookshelf');
    return { commands: h.commands, start: h.place(0, 0, 1), door: h.place(4 + steps, 0, 1 - steps), chest };
}

/** One block wide and level with the banks, the two planks in its middle gone. */
function bridge(land, { near, over, width }) {
    const b = new Frame(near, land.ground(near), over);
    b.fill([0, 0, 0], [width + 1, 0, 0], WALL);
    b.fill([0, 0, 1], [width + 1, 0, 3], 'air');
    const gap = Math.ceil(width / 2);
    for (const f of [gap, gap + 1]) b.set(f, 0, 0, land.ground(near) - land.ground(b.flat(f, 0)) <= land.deep(b.flat(f, 0)) ? 'water' : 'air');
    // posts and rails at both ends, beside the way
    for (const r of [-1, 1]) for (const f of [0, 1, width, width + 1]) {
        b.fill([f, r, Math.min(0, land.ground(b.flat(f, r)) - b.y + 1)], [f, r, 1], 'oak_fence');
        if (f === 0 || f === width + 1) b.set(f, r, 2, 'oak_fence');
    }
    return { commands: b.commands, end: b.place(width + 2, 0, 1), middle: b.place(gap, 0, 1) };
}

/** Open stone on the bank, with three pieces of coal to be seen. Null when there is no dry room for it. */
function rock(land, { far, over }) {
    const b = new Frame(far, 0, over);
    for (const r of [9, -9, 12, -12, 15, -15]) for (const f of [3, 5, 7]) {
        const at = b.flat(f, r);
        if (!land.level(at, 3, 3)) continue;
        const s = new Frame(at, land.ground(at), nameOf(b.forward));
        for (const [f1, r1, f2, r2, up] of [[-2, -1, 2, 1, 1], [-1, -2, 1, 2, 1], [-1, -1, 1, 2, 2], [0, 0, 1, 1, 3]]) s.fill([f1, r1, -2], [f2, r2, up], 'stone');
        for (const [f, r, up] of [[-2, 0, 1], [-1, 1, 2], [0, 2, 1]]) s.set(f, r, up, 'coal_ore');
        return { commands: s.commands, at: s.place(-3, 0, 1) };
    }
    return null;
}

const POSTS = 9; // blocks from one post of the path to the next
/** The path from the bridge to the mine, trodden into the grass, with a lantern on a post now and then. Trees stand over it where they did. */
function path(land, { far, mine: at, into }) {
    const [dx, dz] = SIDES[into];
    const way = land.way(far, [at[0] - dx, at[1] - dz], 200);
    const commands = [];
    const on = new Set(way.map(String));
    let due = POSTS - 3; // steps to the next post, or to the first spot after that where one can stand
    way.forEach(([x, z], i) => {
        const y = land.ground([x, z]);
        // here and there it is grown over
        if (i % 7 !== 3) commands.push(`fill ${x} ${y} ${z} ${x} ${y} ${z} dirt_path replace grass_block`);
        commands.push(`fill ${x} ${y + 1} ${z} ${x} ${y + 3} ${z} air replace #minecraft:leaves`);
        if (due-- > 0) return;
        const post = [[0, 1], [0, -1], [1, 0], [-1, 0]].map(([dx, dz]) => [x + dx, z + dz]).find(spot => land.dry(spot) && !land.logs(spot) && !on.has(String(spot)) && land.ground(spot) === y);
        if (!post) return;
        due = POSTS - 1;
        const [px, pz] = post;
        commands.push(`fill ${px - 1} ${y + 1} ${pz - 1} ${px + 1} ${y + 4} ${pz + 1} air replace #minecraft:leaves`,
            `fill ${px} ${y + 1} ${pz} ${px} ${y + 2} ${pz} spruce_fence`, `setblock ${px} ${y + 3} ${pz} lantern`);
    });
    return { commands };
}

const LOOSE = ['air', 'cave_air', 'water', 'lava', 'gravel', 'sand', 'dirt'];
const DOWN = 6; // the ladder of the mine, in blocks

/** A tunnel two high into the hill, a bend to the right, and a ladder down to a room with coal and two iron. */
function mine(land, { mine: at, into }) {
    const m = new Frame(at, land.ground(at), into);
    // solid all round, whatever caves are there. Under the open ground in front only below the floor
    for (const loose of LOOSE) {
        m.fill([6, -3, -DOWN - 3], [14, 8, 3], 'stone', `replace ${loose}`);
        m.fill([0, -2, -3], [5, 2, -1], 'stone', `replace ${loose}`);
    }
    // no trees before it, so that who comes near sees it
    for (const tree of ['#minecraft:logs', '#minecraft:leaves']) for (let up = 1; up <= 25; up += 8) m.fill([-13, -6, up], [4, 6, up + 7], 'air', `replace ${tree}`);
    m.fill([0, -1, 1], [2, 1, 3], 'air');
    m.fill([0, 0, 0], [10, 0, 0], 'gravel');
    m.fill([0, 0, -1], [10, 0, -1], 'stone');
    m.fill([3, 0, 1], [10, 0, 2], 'air');
    m.fill([10, 1, 1], [10, 5, 2], 'air');
    // the way in: posts, a beam, and the ground above held up
    m.fill([2, -1, 1], [2, -1, 2], 'spruce_fence');
    m.fill([2, 1, 1], [2, 1, 2], 'spruce_fence');
    m.fill([2, -1, 3], [2, 1, 3], WALL);
    m.fill([3, -1, 3], [5, 1, 3], WALL);
    for (const r of [-1, 1]) m.fill([3, r, 1], [5, r, 2], WALL, 'replace #minecraft:replaceable');
    m.set(1, -1, 3, 'spruce_fence');
    m.fill([0, 0, 1], [8, 0, 1], `rail[shape=${m.forward[0] ? 'east_west' : 'north_south'}]`);
    m.set(11, 0, 2, 'coal_ore'); // straight ahead of who looks in
    // the room, and the ladder down to it
    m.fill([8, 2, -DOWN + 1], [12, 6, -DOWN + 3], 'air');
    m.fill([10, 5, -DOWN + 1], [10, 5, 0], 'air');
    m.fill([10, 6, -DOWN + 1], [10, 6, 2], 'stone');
    m.fill([10, 5, -DOWN + 1], [10, 5, 0], `ladder[facing=${m.side('left')}]`);
    m.set(12, 3, -DOWN + 2, `wall_torch[facing=${m.side('back')}]`);
    for (const [f, r, up] of [[7, 3, 1], [7, 3, 2], [7, 4, 2], [7, 5, 1], [9, 1, 2]]) m.set(f, r, -DOWN + up, 'coal_ore');
    for (const [f, r, up] of [[13, 4, 2], [13, 5, 2]]) m.set(f, r, -DOWN + up, 'iron_ore');
    return { commands: m.commands, front: m.place(0, 0, 1), room: m.place(9, 3, -DOWN + 1) };
}

/** Everything on a site of search.js: the commands, and the places by name. */
export function build(land, site) {
    const parts = { house: house(land, site), bridge: bridge(land, site), rock: rock(land, site), path: path(land, site), mine: mine(land, site) };
    const [x, z] = site.wood;
    // between the wood and the hill
    const cows = [0.4, 0.5, 0.6].map((part, i) => [0, 1].map(axis => Math.round(site.wood[axis] + (site.mine[axis] - site.wood[axis]) * part + (axis ? i * 2 : -i * 3)))).filter(at => land.dry(at) && !land.logs(at));
    return {
        commands: Object.values(parts).flatMap(part => part?.commands ?? []),
        creatures: cows.map(at => `summon cow ${at[0]} ${land.ground(at) + 1} ${at[1]} {PersistenceRequired:1b}`),
        places: { start: parts.house.start, door: parts.house.door, chest: parts.house.chest, over: parts.bridge.end, gap: parts.bridge.middle, rock: parts.rock?.at ?? null, wood: [x, land.ground(site.wood) + 1, z],
            front: parts.mine.front, room: parts.mine.room },
    };
}

/** A box around all of it, [[x, y, z], [x, y, z]], with room to walk. */
export function box({ places }, room = 24) {
    const all = Object.values(places).filter(place => place);
    return [Math.min, Math.max].map((most, end) => [0, 1, 2].map(axis => most(...all.map(place => place[axis])) + (end ? 1 : -1) * (axis === 1 ? 12 : room)));
}
