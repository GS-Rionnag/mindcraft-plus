// How a player moves in Minecraft 26.1.2, tick by tick: keys and mouse steps in, position and speed out. Written after
// reading what the game does, in our own words. Checked against the real client by client/compare.js.
//
// Left out, because no course has it: water, lava, ladders and special blocks other than ice, effects, other entities,
// crawling, hunger, and being pushed out of a block.

const f32 = Math.fround;

/** The keys, as bits of one number. */
export const KEYS = { forward: 1, back: 2, left: 4, right: 8, jump: 16, sprint: 32, sneak: 64 };

const HALF_WIDTH = f32(0.6) / 2;
const STANDING = f32(1.8), CROUCHING = f32(1.5);
const STEP = f32(0.6); // walks up this much without jumping
const WALK_SPEED = f32(0.1);
const SPRINT_SPEED = f32(WALK_SPEED * (1 + f32(0.3)));
const AIR_SPEED = f32(0.02), AIR_SPRINT_SPEED = f32(0.025999999);
const FRICTION = f32(0.6), AIR_DRAG = f32(0.91), GROUND_DRAG = f32(FRICTION * AIR_DRAG), FALL_DRAG = f32(0.98);
const grip = (friction) => f32(f32(0.21600002) / f32(f32(friction * friction) * friction));
const GROUND_GRIP = grip(FRICTION);
const ON_ICE = f32(0.98), ICE_DRAG = f32(ON_ICE * AIR_DRAG), ICE_GRIP = grip(ON_ICE);
const JUMP_SPEED = f32(0.42), JUMP_BOOST = 0.2;
const JUMP_DELAY = 10; // ticks between jumps while the key stays down. Letting go ends it at once
const DOUBLE_TAP = 7;
const GRAVITY = 0.08;
const SAFE_FALL = 3;
const RADIANS = f32(0.017453292);
const TINY = 1e-7;
const MINOR_TOUCH = f32(0.13962634); // sliding along a wall at less than 8 degrees does not end a sprint

const SINES = new Float32Array(65536);
for (let i = 0; i < SINES.length; i++) SINES[i] = Math.sin(i / 10430.378350470453);
// & 65535 of a truncated double: right for angles of any size and sign that occur here
const sin = (angle) => SINES[Math.trunc(angle * 10430.378350470453) & 65535];
const cos = (angle) => SINES[Math.trunc(angle * 10430.378350470453 + 16384) & 65535];

export const AIR = 0, FULL = 1, SLAB = 2;
/** Not seen yet: it stands in the way like a block, and `touched` says that it was met. It is never air. */
export const UNKNOWN = 3;
/** Water, lava, cactus and so on. The simulator does not have them, so it only says that they were met. */
export const NOT_FOR_FEET = 4;
/** Ice, also packed ice. A foot slides on it. */
export const ICE = 5;
/** Leaves, which are whole to a body too. The way does not lead over them where there is another. */
export const LEAVES = 6;
/** The kind for a block that is solid up to a height in sixteenths, such as snow. */
export const upTo = (sixteenths) => 8 + sixteenths;
export const TOPS = Float64Array.from({ length: 33 }, (_, kind) => kind >= 8 ? (kind - 8) / 16 : [0, 1, 0.5, 1, 0, 1][kind] ?? 1);

/** What a player came upon since this was last cleared. */
export const touched = { unknown: false, bad: false };

/** A box of blocks. */
export class Blocks {
    constructor(width, height, length) {
        Object.assign(this, { width, height, length, cells: new Uint8Array(width * height * length) });
        this.icy = false; // whether there is ice in it at all
        this.outside = AIR; // what is beyond its sides. UNKNOWN for a window on a larger world
    }

    set(x, y, z, kind) {
        if (kind === ICE) this.icy = true;
        this.cells[(y * this.length + z) * this.width + x] = kind;
    }

    fill(x1, y1, z1, x2, y2, z2, kind) {
        for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) for (let x = x1; x <= x2; x++) this.set(x, y, z, kind);
    }

    get(x, y, z) {
        if (x < 0 || y < 0 || z < 0 || x >= this.width || y >= this.height || z >= this.length) return this.outside;
        return this.cells[(y * this.length + z) * this.width + x];
    }

    /** Whether nothing solid is in the box. */
    free(x1, y1, z1, x2, y2, z2) {
        for (let y = Math.floor(y1); y < y2; y++) for (let z = Math.floor(z1); z < z2; z++) for (let x = Math.floor(x1); x < x2; x++) {
            const kind = this.get(x, y, z);
            if (kind === UNKNOWN) touched.unknown = true;
            if (kind !== AIR && y + TOPS[kind] > y1) return false;
        }
        return true;
    }
}

// the blocks near the player in the tick being worked out, as x, y, z, top. One list for all, so that nothing is allocated
const near = new Float64Array(4 * 512);
let near_count = 0;

function collect(blocks, x1, y1, z1, x2, y2, z2) {
    near_count = 0;
    for (let y = Math.floor(y1 - TINY); y <= y2 + TINY; y++) for (let z = Math.floor(z1 - TINY); z <= z2 + TINY; z++) for (let x = Math.floor(x1 - TINY); x <= x2 + TINY; x++) {
        const kind = blocks.get(x, y, z);
        if (kind === AIR) continue;
        if (kind === UNKNOWN) touched.unknown = true;
        else if (kind === NOT_FOR_FEET) touched.bad = true;
        near[near_count++] = x;
        near[near_count++] = y;
        near[near_count++] = z;
        near[near_count++] = y + TOPS[kind];
    }
}

const moved = [0, 0, 0];

/** How far a body with its feet at x, y, z can go, into `moved`. Up and down first, then the longer way of the other two. */
function slide(x, y, z, height, dx, dy, dz) {
    if (dy !== 0) {
        const bottom = y, top = y + height;
        for (let i = 0; i < near_count && dy !== 0; i += 4) {
            if (x + HALF_WIDTH - TINY <= near[i] || x - HALF_WIDTH + TINY >= near[i] + 1 || z + HALF_WIDTH - TINY <= near[i + 2] || z - HALF_WIDTH + TINY >= near[i + 2] + 1) continue;
            const room = dy > 0 ? near[i + 1] - top : near[i + 3] - bottom;
            if (dy > 0 ? room >= -TINY && room < dy : room <= TINY && room > dy) dy = room;
            if (Math.abs(dy) < TINY) dy = 0;
        }
        y += dy;
    }
    const z_first = Math.abs(dx) < Math.abs(dz);
    for (let turn = 0; turn < 2; turn++) {
        if ((turn === 0) === z_first) {
            for (let i = 0; i < near_count && dz !== 0; i += 4) {
                if (x + HALF_WIDTH - TINY <= near[i] || x - HALF_WIDTH + TINY >= near[i] + 1 || y + height - TINY <= near[i + 1] || y + TINY >= near[i + 3]) continue;
                const room = dz > 0 ? near[i + 2] - (z + HALF_WIDTH) : near[i + 2] + 1 - (z - HALF_WIDTH);
                if (dz > 0 ? room >= -TINY && room < dz : room <= TINY && room > dz) dz = room;
                if (Math.abs(dz) < TINY) dz = 0;
            }
            z += dz;
        } else {
            for (let i = 0; i < near_count && dx !== 0; i += 4) {
                if (z + HALF_WIDTH - TINY <= near[i + 2] || z - HALF_WIDTH + TINY >= near[i + 2] + 1 || y + height - TINY <= near[i + 1] || y + TINY >= near[i + 3]) continue;
                const room = dx > 0 ? near[i] - (x + HALF_WIDTH) : near[i] + 1 - (x - HALF_WIDTH);
                if (dx > 0 ? room >= -TINY && room < dx : room <= TINY && room > dx) dx = room;
                if (Math.abs(dx) < TINY) dx = 0;
            }
            x += dx;
        }
    }
    moved[0] = dx;
    moved[1] = dy;
    moved[2] = dz;
}

export class Player {
    /** @param {Blocks} blocks */
    constructor(blocks, { x, y, z, yaw = 0 }) {
        this.blocks = blocks;
        this.x = x;
        this.y = y;
        this.z = z;
        this.yaw = f32(yaw);
        this.vx = 0;
        this.vy = -0.0784000015258789; // what standing still leaves
        this.vz = 0;
        this.height = STANDING;
        this.on_ground = true;
        this.sprinting = false;
        this.crouching = false;
        this.blocked = false; // walked into something, and that at an angle that ends a sprint
        this.keys = 0;
        this.jump_delay = 0;
        this.double_tap = 0;
        this.fallen = 0;
        this.damage = 0;
        this.jumped = false; // in this tick
        this.hit_ceiling = false; // in this tick
    }

    _fits(height) {
        const { x, y, z } = this;
        const [w, t] = [HALF_WIDTH - TINY, TINY];
        return this.blocks.free(x - w, y + t, z - w, x + w, y + height - t, z + w);
    }

    /**
     * One tick.
     * @param {number} keys - the bits of KEYS that are down
     * @param {number} turn - degrees the mouse has turned the view since the tick before, to the right
     */
    tick(keys, turn = 0) {
        if (turn) this.yaw = f32(this.yaw + f32(turn));
        const had_forward = (this.keys & 3) === KEYS.forward;
        const had_sneak = (this.keys & KEYS.sneak) !== 0;
        if (this.double_tap > 0) this.double_tap--;
        this.crouching = had_sneak ? this._fits(CROUCHING) : this.height < STANDING && !this._fits(STANDING);
        this.keys = keys;
        const forward = (keys & 3) === KEYS.forward;
        if (had_sneak || keys & KEYS.back) this.double_tap = 0;
        if (!this.sprinting && forward && !this.crouching) {
            if (!had_forward) {
                if (this.double_tap > 0) this.sprinting = true;
                else this.double_tap = DOUBLE_TAP;
            }
            if (keys & KEYS.sprint) this.sprinting = true;
        }
        if (this.sprinting && (!forward || this.blocked)) this.sprinting = false;

        if (this.jump_delay > 0) this.jump_delay--;
        if (this.vx * this.vx + this.vz * this.vz < 9e-6) this.vx = this.vz = 0;
        if (Math.abs(this.vy) < 0.003) this.vy = 0;

        // which way the keys push, to the left and forward
        let side = (keys & KEYS.left ? 1 : 0) - (keys & KEYS.right ? 1 : 0);
        let ahead = (keys & KEYS.forward ? 1 : 0) - (keys & KEYS.back ? 1 : 0);
        if (side || ahead) {
            // two keys at once push a little harder than one, up to a full 1 and not 0.98
            const push = f32(f32(0.98) * (this.crouching ? f32(0.3) : 1));
            const each = side && ahead ? f32(Math.min(1, push * Math.SQRT2) * Math.SQRT1_2) : push;
            side *= each;
            ahead *= each;
        }

        const angle = f32(this.yaw * RADIANS);
        const s = sin(angle), c = cos(angle);
        this.jumped = false;
        if (keys & KEYS.jump) {
            if (this.on_ground && this.jump_delay === 0) {
                this.vy = Math.max(JUMP_SPEED, this.vy);
                if (this.sprinting) {
                    this.vx -= s * JUMP_BOOST;
                    this.vz += c * JUMP_BOOST;
                }
                this.jump_delay = JUMP_DELAY;
                this.jumped = true;
            }
        } else {
            this.jump_delay = 0;
        }

        const ice = this.on_ground && this.blocks.icy && this._onIce();
        const drag = this.on_ground ? ice ? ICE_DRAG : GROUND_DRAG : AIR_DRAG;
        const speed = this.on_ground ? f32((this.sprinting ? SPRINT_SPEED : WALK_SPEED) * (ice ? ICE_GRIP : GROUND_GRIP)) : this.sprinting ? AIR_SPRINT_SPEED : AIR_SPEED;
        const push_x = side * c - ahead * s, push_z = ahead * c + side * s;
        this.vx += push_x * speed;
        this.vz += push_z * speed;
        this._move(push_x, push_z);
        this.vy = (this.vy - GRAVITY) * FALL_DRAG;
        this.vx *= drag;
        this.vz *= drag;

        const wanted = keys & KEYS.sneak ? CROUCHING : STANDING;
        this.height = this._fits(wanted) ? wanted : CROUCHING;
    }

    _move(push_x, push_z) {
        const { x, y, z, height, blocks } = this;
        let { vx, vy, vz } = this;
        if (this.keys & KEYS.sneak && vy <= 0 && this._aboveGround()) [vx, vz] = this._backOff(vx, vz);

        const [x1, x2] = vx < 0 ? [x - HALF_WIDTH + vx, x + HALF_WIDTH] : [x - HALF_WIDTH, x + HALF_WIDTH + vx];
        const [z1, z2] = vz < 0 ? [z - HALF_WIDTH + vz, z + HALF_WIDTH] : [z - HALF_WIDTH, z + HALF_WIDTH + vz];
        collect(blocks, x1, Math.min(y, y + vy), z1, x2, Math.max(y, y + vy) + height, z2);
        slide(x, y, z, height, vx, vy, vz);
        let [mx, my, mz] = moved;
        const landing = my !== vy && vy < 0;
        if ((landing || this.on_ground) && (mx !== vx || mz !== vz)) {
            // something in the way that may be low enough to step on
            const floor = landing ? y + my : y;
            collect(blocks, x1, floor, z1, x2, floor + STEP + height, z2);
            const heights = new Set();
            for (let i = 0; i < near_count; i += 4) for (const at of [near[i + 1], near[i + 3]]) {
                const up = f32(at - floor);
                if (up >= 0 && up <= STEP && up !== f32(my)) heights.add(up);
            }
            for (const up of [...heights].sort((a, b) => a - b)) {
                slide(x, floor, z, height, vx, up, vz);
                if (moved[0] * moved[0] + moved[2] * moved[2] > mx * mx + mz * mz) {
                    [mx, my, mz] = moved;
                    my += floor - y;
                    break;
                }
            }
        }

        const gone = mx * mx + my * my + mz * mz;
        if (gone > TINY || vx * vx + vy * vy + vz * vz - gone < TINY) {
            this.x = x + mx;
            this.y = y + my;
            this.z = z + mz;
        }
        const hit_x = Math.abs(vx - mx) >= 1e-5, hit_z = Math.abs(vz - mz) >= 1e-5;
        this.on_ground = my !== vy && vy < 0;
        this.hit_ceiling = my !== vy && vy > 0;
        this.blocked = false;
        if (hit_x || hit_z) {
            const push = push_x * push_x + push_z * push_z, flat = mx * mx + mz * mz;
            const minor = push >= 1e-5 && flat >= 1e-5 && Math.acos((push_x * mx + push_z * mz) / Math.sqrt(push * flat)) < MINOR_TOUCH;
            this.blocked = !minor;
        }
        if (my < 0) this.fallen -= my;
        if (this.on_ground) {
            this.damage += Math.max(0, Math.floor(this.fallen + 1e-6 - SAFE_FALL));
            this.fallen = 0;
        }
        this.vx = hit_x ? 0 : vx;
        this.vz = hit_z ? 0 : vz;
        if (my !== vy) this.vy = 0;
    }

    /** Of the blocks that hold it, the one nearest to its middle decides, and of that column what is half a block down. */
    _onIce() {
        const { x, y, z, blocks } = this, w = HALF_WIDTH, at = Math.floor(y - 1e-6);
        let best = Infinity, bx = Math.floor(x), bz = Math.floor(z);
        for (let cx = Math.floor(x - w); cx < x + w; cx++) for (let cz = Math.floor(z - w); cz < z + w; cz++) {
            const kind = blocks.get(cx, at, cz);
            if (kind === AIR || at + TOPS[kind] < y - 1e-6) continue;
            const far = (cx + 0.5 - x) ** 2 + (cz + 0.5 - z) ** 2;
            if (far < best) [best, bx, bz] = [far, cx, cz];
        }
        return blocks.get(bx, Math.floor(y - 0.500001), bz) === ICE;
    }

    // ---- sneaking does not walk off an edge ----

    _canFall(dx, dz, depth) {
        const { x, y, z } = this, w = HALF_WIDTH - TINY;
        return this.blocks.free(x - w + dx, y - depth - TINY, z - w + dz, x + w + dx, y, z + w + dz);
    }

    _aboveGround() {
        return this.on_ground || this.fallen < STEP && !this._canFall(0, 0, STEP - this.fallen);
    }

    _backOff(dx, dz) {
        const less = (d) => Math.abs(d) <= 0.05 ? 0 : d - Math.sign(d) * 0.05;
        while (dx !== 0 && this._canFall(dx, 0, STEP)) dx = less(dx);
        while (dz !== 0 && this._canFall(0, dz, STEP)) dz = less(dz);
        while (dx !== 0 && dz !== 0 && this._canFall(dx, dz, STEP)) [dx, dz] = [less(dx), less(dz)];
        return [dx, dz];
    }
}
