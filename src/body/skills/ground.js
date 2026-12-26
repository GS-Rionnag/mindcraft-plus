// Whether a straight line can be walked, judged only by blocks that were seen. What was not seen is unknown, never air.

const STEP = 0.25;
const HALF_WIDTH = 0.3; // of the player
const HEIGHT = 1.8;
const STEP_UP = 0.6; // higher than this needs a jump
const JUMP_UP = 1.1; // and higher than this cannot be jumped with ease
const MAX_DROP = 1.01;
const STAND = 0.5; // blocks from one jump up to the next, at least
export const HURTS = new Set(['lava', 'fire', 'soul_fire', 'campfire', 'soul_campfire', 'magma_block', 'cactus', 'sweet_berry_bush', 'wither_rose',
    'pointed_dripstone', 'powder_snow', 'cobweb', 'nether_portal', 'end_portal']);

const key = (x, y, z) => `${x},${y},${z}`;
const at = ([x, y, z]) => `(${x}, ${y}, ${z})`;

/** The columns the player's body is over, standing at x, z. The first is the one under its middle. */
function columns(x, z, half = HALF_WIDTH) {
    const list = [[Math.floor(x), Math.floor(z)]];
    for (const dx of [-half, half]) {
        for (const dz of [-half, half]) {
            const column = [Math.floor(x + dx), Math.floor(z + dz)];
            if (!list.some(([cx, cz]) => cx === column[0] && cz === column[1])) list.push(column);
        }
    }
    return list;
}

/** What is in one column for a body whose feet are at height floor: {support} or {problem, unseen, at, drop}. */
function column(world, x, z, floor) {
    const feet = Math.floor(floor + 0.01);
    const problem = (text, y, unseen = false) => ({ problem: `${text} at ${at([x, y, z])}`, unseen, at: [x, y, z] });
    const look = (y) => {
        const block = world.get(x, y, z);
        if (!block) return problem('ground or space you have not seen', y, true);
        if (HURTS.has(block.name)) return problem(block.name, y);
        if (block.liquid) return problem(block.name, y);
        // panels and ladders are not as wide as their height says, and are left to the planner
        if (block.climbable || block.open !== undefined && block.top !== undefined) return problem(`${block.name} in the way`, y);
        return { block };
    };
    const own = look(feet);
    if (own.problem) return own;
    const support_in = own.block.top === undefined ? null : feet + own.block.top;
    if (support_in !== null && support_in - floor > JUMP_UP) return problem(`${own.block.name} in the way`, feet);
    let support = support_in;
    for (let y = feet + 1; y < (support ?? floor) + HEIGHT - 0.001; y++) {
        const head = look(y);
        if (head.problem) return head;
        if (head.block.top === undefined) continue;
        // on a slab, the next block up can still be low enough to get on
        if (y !== feet + 1 || y + head.block.top - floor > JUMP_UP) return problem(`${head.block.name} in the way`, y);
        support = y + head.block.top;
    }
    for (let y = feet - 1; support === null && y >= feet - 2; y--) {
        const below = look(y);
        if (below.problem) return below;
        if (below.block.top !== undefined) support = y + below.block.top;
    }
    if (support === null || floor - support > MAX_DROP) return { ...problem('a drop', feet - 1), drop: true };
    return { support };
}

/**
 * What a body meets on a straight line over what was seen.
 * @param {{get}} world - as WorldMemory.
 * @param {{x, y, z}} from - where the feet are, on the ground.
 * @param {{x, z}} to
 * @param {number} [spare] - room to keep on both sides.
 * @returns {{problem?: string, unseen?: boolean, at?: number[], length: number, floor: number, rises: number[]}} problem
 *   is the first thing that stops a walk with jumps up single blocks and drops of one, and length how far it goes before
 *   that. floor is the height at the end. rises are the distances at which the body meets a block to jump up.
 */
export function lineOver(world, from, to, spare = 0) {
    const whole = Math.hypot(to.x - from.x, to.z - from.z);
    const direction = whole > 0 ? { x: (to.x - from.x) / whole, z: (to.z - from.z) / whole } : { x: 0, z: 0 };
    const half = HALF_WIDTH + spare;
    const standing = columns(from.x, from.z, half).map(([x, z]) => key(x, 0, z));
    // a block it knows can hold it up at the side. Then what is under its middle may be a hole
    const held = columns(from.x, from.z).some(([x, z]) => Math.abs(column(world, x, z, from.y).support - from.y) < 0.1);
    const rises = [];
    let floor = from.y;
    let before = [];
    for (let d = Math.min(STEP, whole); whole > 0; d = Math.min(d + STEP, whole)) {
        const supports = [];
        const [middle, ...sides] = columns(from.x + direction.x * d, from.z + direction.z * d, half);
        const body = columns(from.x + direction.x * d, from.z + direction.z * d);
        for (const [x, z] of [middle, ...sides]) {
            const found = column(world, x, z, floor);
            const own = standing.includes(key(x, 0, z));
            const is_side = x !== middle[0] || z !== middle[1];
            // the player fits where it stands, and stands on something, seen or not. Beside its middle that may be a hole
            if (found.unseen && !is_side && !held && standing[0] === key(x, 0, z)) {
                supports.push(floor);
                continue;
            }
            // beside a drop is fine, over it is not
            if (found.drop && is_side) continue;
            // what only the spare room touches where it stands is no obstacle, but a step is one once the body gets to it
            if (own && is_side && (found.problem || found.support - floor > STEP_UP && !body.some(([bx, bz]) => bx === x && bz === z)) && !HURTS.has(world.get(...(found.at ?? [x, Math.floor(floor + 0.01), z]))?.name)) continue;
            if (found.problem) return { problem: found.problem, unseen: found.unseen, at: found.at, length: d - STEP, floor, rises };
            supports.push(found.support);
        }
        const next = supports.length ? Math.max(...supports) : floor;
        if (next - floor > STEP_UP) {
            // the jump goes up from the columns before, over which there must be room
            for (const [x, z] of before.length ? before : columns(from.x, from.z)) {
                for (let y = Math.floor(floor + HEIGHT - 0.001) + 1; y < next + HEIGHT - 0.001; y++) {
                    const block = world.get(x, y, z);
                    if (!block || block.top !== undefined || block.liquid)
                        return { problem: `${block ? block.name : 'space you have not seen'} over your head at ${at([x, y, z])}`, unseen: !block, at: [x, y, z], length: d - STEP, floor, rises };
                }
            }
            // it has to stand on the one before to jump again, or the two are a wall
            if (d - rises.at(-1) < STAND) return { problem: `two steps up at once at ${at([middle[0], Math.floor(next - 0.01), middle[1]])}`, at: [middle[0], Math.floor(next - 0.01), middle[1]], length: d - STEP, floor, rises };
            rises.push(d);
        }
        floor = next;
        before = [middle, ...sides];
        if (d >= whole) break;
    }
    return { length: whole, floor, rises };
}

/** Whether a body can swim in a straight line at this height, in water that was seen. */
export function swimOver(world, from, to, y) {
    const whole = Math.hypot(to.x - from.x, to.z - from.z);
    for (let d = 0; whole > 0 && d <= whole; d += STEP) {
        for (const [x, z] of columns(from.x + (to.x - from.x) * d / whole, from.z + (to.z - from.z) * d / whole, HALF_WIDTH)) {
            const own = world.get(x, y, z), head = world.get(x, y + 1, z);
            if (!own?.liquid || own.top !== undefined || HURTS.has(own.name) || !head || head.top !== undefined || HURTS.has(head.name)) return false;
        }
    }
    return true;
}

/** Whether nothing shows through a block, as far as is known. */
export const isOpaque = (block) => block?.bottom === 0 && block.top >= 1 && !block.climbable && block.open === undefined && !/glass|leaves/.test(block.name);

/** Whether known blocks hide the block at a position from the player's eye. */
export function isHidden(world, state, [x, y, z]) {
    const eye = [state.x, state.eye, state.z];
    // the middle and the six sides, those on the far side too, which does no harm
    return [[0.5, 0.5, 0.5], [0.05, 0.5, 0.5], [0.95, 0.5, 0.5], [0.5, 0.05, 0.5], [0.5, 0.95, 0.5], [0.5, 0.5, 0.05], [0.5, 0.5, 0.95]].every(([ax, ay, az]) => {
        const way = [x + ax - eye[0], y + ay - eye[1], z + az - eye[2]];
        const steps = Math.ceil(Math.hypot(...way) / 0.15);
        for (let i = 1; i < steps; i++) {
            const cell = way.map((v, axis) => Math.floor(eye[axis] + v * i / steps));
            if (cell[0] === x && cell[1] === y && cell[2] === z) return false;
            if (isOpaque(world.get(...cell))) return true;
        }
        return false;
    });
}

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const AROUND = [...SIDES, [1, 1], [1, -1], [-1, 1], [-1, -1]];

/**
 * The strip of ground right behind a step down. The edge hides it until it is nearly underfoot, and by then it is under the picture of
 * whoever looks ahead. A person walks on over it: they see the edge, the air over the strip and the ground right beyond it, and come down
 * there. This is the only thing that is taken for something without having been seen, for ground and never for air, and only when
 * - the step is one block high and the strip one block wide, and the edge, the air over the strip and the ground beyond were seen,
 * - no liquid and nothing that hurts was seen around it or beyond, nor anything of what is under it, which would show through a hole,
 * - it was not seen to be open one block to either side, unless the ground was seen right under that: a trench goes on,
 * - nothing was dug or blown up there since the bot came.
 * If there is a hole after all, it goes over it: it leaves the edge at a walk and is down only beyond. From two blocks up it fell in,
 * since it is careful there and drops right beside the edge.
 * @param {{get, wasOpened}} world - only what was seen, as WorldMemory. The answer is not written into it.
 * @returns {Object | undefined} the block as it has to be, with guessed: true and beyond, the way to the ground behind it.
 */
export function behindStep(world, x, y, z) {
    const hurts = (block) => !!block && (block.liquid || HURTS.has(block.name));
    const air = (ax, ay, az) => { const block = world.get(ax, ay, az); return !!block && block.top === undefined && !hurts(block); };
    const ground = (block) => isOpaque(block) && !hurts(block);
    if (!air(x, y + 1, z) || !air(x, y + 2, z)) return undefined;
    const side = SIDES.find(([dx, dz]) => ground(world.get(x + dx, y, z + dz)) && air(x + dx, y + 1, z + dz) && ground(world.get(x - dx, y + 1, z - dz)) && air(x - dx, y + 2, z - dz));
    if (!side || world.get(x, y, z) || world.get(x, y - 1, z)) return undefined;
    const [dx, dz] = side;
    for (const [ax, az] of [[0, 0], ...AROUND, [2 * dx, 2 * dz]]) for (const at of [y, y + 1])
        if (hurts(world.get(x + ax, at, z + az)) || world.wasOpened(x + ax, at, z + az)) return undefined;
    if ([-1, 1].some(s => air(x + s * dz, y, z + s * dx) && !ground(world.get(x + s * dz, y - 1, z + s * dx)))) return undefined;
    const { name, bottom, top } = world.get(x + dx, y, z + dz);
    return { x, y, z, name, bottom, top, guessed: true, beyond: side };
}
