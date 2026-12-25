// Whether a straight walk is safe, judged only by blocks that were seen. What was not seen is unknown, never air.

const STEP = 0.25;
const HALF_WIDTH = 0.3; // of the player
const HEIGHT = 1.8;
const STEP_UP = 0.6; // higher than this needs a jump
const MAX_DROP = 1.01;
const HURTS = new Set(['lava', 'fire', 'soul_fire', 'campfire', 'soul_campfire', 'magma_block', 'cactus', 'sweet_berry_bush', 'wither_rose',
    'pointed_dripstone', 'powder_snow', 'cobweb', 'nether_portal', 'end_portal']);

const key = (x, y, z) => `${x},${y},${z}`;
const at = ([x, y, z]) => `(${x}, ${y}, ${z})`;

/** The blocks seen so far on a walk. A newer look at a place replaces the older one. */
export class SeenBlocks {
    constructor(blocks = []) {
        this.blocks = new Map();
        this.add(blocks);
    }

    add(blocks) {
        for (const block of blocks) this.blocks.set(key(block.x, block.y, block.z), block);
    }

    get(x, y, z) {
        return this.blocks.get(key(x, y, z));
    }
}

/** The columns the player's body is over, standing at x, z. The first is the one under its middle. */
function columns(x, z) {
    const list = [[Math.floor(x), Math.floor(z)]];
    for (const dx of [-HALF_WIDTH, HALF_WIDTH]) {
        for (const dz of [-HALF_WIDTH, HALF_WIDTH]) {
            const column = [Math.floor(x + dx), Math.floor(z + dz)];
            if (!list.some(([cx, cz]) => cx === column[0] && cz === column[1])) list.push(column);
        }
    }
    return list;
}

/** The positions to look at for a walk of this length, as [x, y, z]. */
export function stripPositions(from, direction, length) {
    const positions = new Map();
    const feet = Math.floor(from.y + 0.01);
    for (let d = 0; d <= length + STEP; d += STEP) {
        for (const [x, z] of columns(from.x + direction.x * d, from.z + direction.z * d)) {
            for (let y = feet - 2; y <= feet + 2; y++) positions.set(key(x, y, z), [x, y, z]);
        }
    }
    return [...positions.values()];
}

/** What is in one column for a body whose feet are at height floor: {support} or {problem, unseen, at}. */
function column(seen, x, z, floor) {
    const feet = Math.floor(floor + 0.01);
    const problem = (text, y, unseen = false) => ({ problem: `${text} at ${at([x, y, z])}`, unseen, at: [x, y, z] });
    const look = (y) => {
        const block = seen.get(x, y, z);
        if (!block) return problem('ground or space you have not seen', y, true);
        if (HURTS.has(block.name)) return problem(block.name, y);
        if (block.liquid) return problem(`${block.name}, and you cannot swim yet,`, y);
        return { block };
    };
    const own = look(feet);
    if (own.problem) return own;
    let support = own.block.top === undefined ? null : feet + own.block.top;
    if (support !== null && support - floor > STEP_UP) {
        const above = seen.get(x, feet + 1, z);
        const low = support - floor <= 1.01 && above && above.top === undefined;
        return problem(low ? `${own.block.name}, a step up you cannot climb yet,` : `${own.block.name} in the way`, feet);
    }
    for (let y = feet + 1; y < (support ?? floor) + HEIGHT; y++) {
        const head = look(y);
        if (head.problem) return head;
        if (head.block.top !== undefined) return problem(`${head.block.name} in the way`, y);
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
 * Whether the player can walk this far in a straight line.
 * @param {SeenBlocks} seen
 * @param {{x, y, z}} from - where the feet are, on the ground.
 * @param {{x, z}} direction - of length 1.
 * @returns {{problem: string, unseen: boolean, at: number[]} | null} what is wrong first, or null.
 */
export function walkProblem(seen, from, direction, length) {
    let floor = from.y;
    const standing = columns(from.x, from.z).map(([x, z]) => key(x, 0, z));
    for (let d = STEP; d <= length + 0.001; d += STEP) {
        const supports = [];
        const [middle, ...sides] = columns(from.x + direction.x * d, from.z + direction.z * d);
        for (const [x, z] of [middle, ...sides]) {
            const found = column(seen, x, z, floor);
            // the player fits where it stands, and stands on something, seen or not
            if (found.unseen && standing.includes(key(x, 0, z))) {
                supports.push(floor);
                continue;
            }
            // beside a drop is fine, over it is not
            if (found.drop && (x !== middle[0] || z !== middle[1])) continue;
            if (found.problem) return { problem: found.problem, unseen: found.unseen, at: found.at };
            supports.push(found.support);
        }
        floor = Math.max(...supports);
    }
    return null;
}
