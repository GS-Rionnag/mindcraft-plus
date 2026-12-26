import { DIRECTIONS } from '../path/blocks.js';
import { glanceAt } from './look.js';

// Whether one who is under the open sky stands at the foot of a pit or a ravine. By the light and the sky alone that is the open.

const STEEP = 2; // blocks. One jumps up one
const DEEP = 3; // of a pit, with walls on all four sides
const DEEP_BETWEEN = 8; // with walls on two sides only: hills and houses that stand near each other are less than that
const WIDEST = 16; // from wall to wall
const LEANS = 6; // how much wider it may be at that height
const ALONG = 8; // blocks to the front and the side, for what is right beside one is out of view
const FAR = 10; // blocks without a wall are open
const SHOWS = 10; // states until what came into view is told
const OPEN = Infinity;

const GET_OUT = 'and this does not climb out of that. Go to a place higher up that you know, by its name or its position.';

const isWall = (away) => away !== null && away !== OPEN;

/** What is around a place, by what was seen. natural: whether a block lies in the ground by itself, which the wall of a house does not. */
class Around {
    constructor(memory, natural, at) {
        this.memory = memory;
        this.natural = natural;
        this.at = at;
    }

    solid(x, y, z) {
        const block = this.memory.get(x, y, z);
        return block?.top !== undefined && this.natural(block);
    }

    free(x, y, z) {
        const block = this.memory.get(x, y, z);
        return !!block && block.top === undefined;
    }

    /** How far away the ground goes up too steeply to walk. OPEN when it does not, and null when that was not seen. */
    wall([x, y, z], [dx, dz]) {
        let before = 0, steep = false, seen = true;
        for (let away = 1; away < WIDEST; away++) {
            const [cx, cz] = [x + dx * away, z + dz * away];
            const high = [2, 1, 0].find(up => this.solid(cx, y + up, cz)) + 1 || 0;
            if (high - before >= STEEP) steep = true;
            if (high >= DEEP) return steep ? away : OPEN;
            before = Math.max(before, high);
            seen &&= this.free(cx, y + 2, cz);
            if (seen && away >= FAR) return OPEN;
        }
        return null;
    }

    /** The same for the four sides. What is out of view beside the player shows further on. */
    sides() {
        const [x, y, z] = this.at;
        const own = DIRECTIONS.map(way => this.wall(this.at, way));
        return own.map((away, side) => {
            for (const way of [side + 1, side + 3].map(turn => turn % 4)) {
                const [dx, dz] = DIRECTIONS[way];
                for (let n = 1; away === null && n <= ALONG && this.free(x + dx * n, y + 1, z + dz * n); n++) away = this.wall([x + dx * n, y, z + dz * n], DIRECTIONS[side]);
            }
            return away;
        });
    }

    /** Whether both sides go up to DEEP_BETWEEN somewhere along there. */
    isHigh(way, width) {
        const [dx, dz] = DIRECTIONS[way];
        const [ax, az] = DIRECTIONS[1 - way];
        for (let along = -ALONG * 2; along <= ALONG * 2; along++) {
            const [x, y, z] = [this.at[0] + ax * along, this.at[1] + DEEP_BETWEEN - 1, this.at[2] + az * along];
            const away = (sign) => {
                for (let n = 1; n <= width + LEANS; n++) if (this.solid(x + sign * dx * n, y, z + sign * dz * n)) return n;
                return OPEN;
            };
            if (away(1) + away(-1) <= width + LEANS) return true;
        }
        return false;
    }
}

/**
 * The head turns only when there is a wall near, and only until it is clear that there is a way out.
 * @returns {Promise<string | null>} words for it, to follow "You are under the open sky", or null.
 */
export async function pitText(ctx, natural) {
    const { x, y, z } = await ctx.nextState();
    const at = [x, y + 0.01, z].map(Math.floor);
    const around = new Around(ctx.body.memory, natural, at);
    const looked = new Set();
    const until = async (shows) => { for (let i = 0; i < SHOWS && !shows(); i++) await ctx.nextState(); };
    const lookTo = async (point, shows) => {
        await glanceAt(ctx, point);
        await until(shows);
    };
    await until(() => around.sides().some(isWall)); // it can have come there just now
    let sides, ways;
    for (;;) {
        sides = around.sides().map((away, side) => away === null && looked.has(side) ? OPEN : away);
        if (!sides.some(isWall)) return null;
        // the two ways across where there can be a wall on both sides
        ways = [0, 1].filter(way => sides[way] !== OPEN && sides[way + 2] !== OPEN && !(sides[way] + sides[way + 2] > WIDEST));
        if (!ways.length) return null;
        const unseen = ways.flatMap(way => [way, way + 2]).filter(side => sides[side] === null);
        // one that decides it, before the others
        const side = unseen.find(one => isWall(sides[(one + 2) % 4])) ?? unseen[0];
        if (side === undefined) break;
        looked.add(side);
        const [dx, dz] = DIRECTIONS[side];
        await lookTo({ x: x + dx * 3, y: at[1] + 2, z: z + dz * 3 }, () => around.sides()[side] !== null);
    }
    if (ways.length === 2) return `in a pit, ${GET_OUT}`;
    const [way] = ways;
    const width = sides[way] + sides[way + 2];
    if (!around.isHigh(way, width)) {
        // along it both sides show at once. The way that needs the smaller turn
        const [dx, dz] = DIRECTIONS[1 - way];
        const { yaw } = await ctx.nextState();
        const ahead = -Math.sin(yaw * Math.PI / 180) * dx + Math.cos(yaw * Math.PI / 180) * dz < 0 ? -1 : 1;
        await lookTo({ x: x + dx * ahead * ALONG, y: at[1] + DEEP_BETWEEN - 1, z: z + dz * ahead * ALONG }, () => around.isHigh(way, width));
        if (!around.isHigh(way, width)) return null;
    }
    return `between high walls, as in a ravine, ${GET_OUT}`;
}
