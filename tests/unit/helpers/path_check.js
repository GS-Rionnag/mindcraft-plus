// Plays the planner's moves with a body that moves as the player does in the game, in a world with the blocks' real
// shapes. It shares nothing with the planner, so what the planner got wrong shows here as a fall, a bump or a burn.

import { HURT } from './path_world.js';

const HALF = 0.3, HEIGHT = 1.8, TICKS = 100;

// what was not seen is taken for solid overhead, where a jump may bump into it, and may not be stood on or walked into
const UNSEEN = [[0, 0, 0, 1, 1, 1]];
const known_boxes = new WeakMap();
function boxesOf(world, x, y, z) {
    let boxes = known_boxes.get(world);
    if (!boxes) known_boxes.set(world, boxes = new Map());
    const key = (x + 64) * 65536 + (y + 64) * 256 + z + 64;
    if (!boxes.has(key)) boxes.set(key, world.at(x, y, z) ? world.boxes(x, y, z) : UNSEEN);
    return boxes.get(key);
}

class Body {
    constructor(world, x, y, z, grounded = true) {
        Object.assign(this, { world, x, y, z, vx: 0, vy: 0, vz: 0, grounded, highest: y });
        this.touch();
    }

    cells(x, y, z, reach = 0) {
        const list = [];
        for (let cx = Math.floor(x - HALF + 1e-6); cx <= Math.floor(x + HALF - 1e-6); cx++)
            for (let cz = Math.floor(z - HALF + 1e-6); cz <= Math.floor(z + HALF - 1e-6); cz++)
                for (let cy = Math.floor(y + 1e-6) - reach; cy <= Math.floor(y + HEIGHT - 1e-6); cy++) list.push([cx, cy, cz]);
        return list;
    }

    fits(x, y, z) {
        return !this.cells(x, y, z, 1).some(([cx, cy, cz]) => boxesOf(this.world, cx, cy, cz).some(([x1, y1, z1, x2, y2, z2]) =>
            cx + x1 < x + HALF - 1e-6 && cx + x2 > x - HALF + 1e-6 && cz + z1 < z + HALF - 1e-6 && cz + z2 > z - HALF + 1e-6 &&
            cy + y1 < y + HEIGHT - 1e-6 && cy + y2 > y + 1e-6));
    }

    /** Fails when the body is in something it should not be in. */
    touch() {
        for (const [x, y, z] of this.cells(this.x, this.y, this.z)) {
            const block = this.world.at(x, y, z);
            if (!block) throw new Error(`was in the unseen block (${x}, ${y}, ${z})`);
            if (HURT.test(block.name)) throw new Error(`touched ${block.name} at (${x}, ${y}, ${z})`);
        }
        const under = this.world.at(Math.floor(this.x), Math.floor(this.y - 0.01), Math.floor(this.z));
        if (this.grounded && !under && !holds(this.world, Math.floor(this.x), Math.floor(this.y - 0.01), Math.floor(this.z))) throw new Error('stood on an unseen block');
        if (this.grounded && under && under.name !== 'powder_snow' && HURT.test(under.name)) throw new Error(`stood on ${under.name}`);
    }

    get in_water() {
        return ['water', 'kelp', 'seagrass'].includes(this.world.at(Math.floor(this.x), Math.floor(this.y + 1e-6), Math.floor(this.z))?.name);
    }

    /** As far as it can go along one axis. */
    slide(axis, by) {
        const steps = Math.ceil(Math.abs(by) / 0.02);
        for (let i = 0; i < steps; i++) {
            const to = { x: this.x, y: this.y, z: this.z };
            to[axis] += by / steps;
            if (!this.fits(to.x, to.y, to.z)) {
                // up against it
                for (let part = 0.8; part > 0; part -= 0.2) {
                    to[axis] = this[axis] + by / steps * part;
                    if (this.fits(to.x, to.y, to.z)) { this[axis] = to[axis]; break; }
                }
                if (axis === 'y' && by < 0) { // rest exactly on it, as the game does
                    const exact = Math.round(this.y * 16) / 16;
                    if (this.fits(this.x, exact, this.z)) this.y = exact;
                }
                return false;
            }
            this[axis] = to[axis];
        }
        return true;
    }

    tick({ x: dx, z: dz }, { jump = false, sprint = false } = {}) {
        const { grounded } = this;
        const length = Math.hypot(dx, dz);
        const drag = grounded ? 0.546 : 0.91;
        if (jump && grounded) {
            this.vy = 0.42;
            if (sprint && length) { this.vx += dx / length * 0.2; this.vz += dz / length * 0.2; }
        }
        if (length) {
            const push = (grounded ? 0.098 : 0.0196) * (sprint ? 1.3 : 1) * Math.min(1, length);
            this.vx += dx / length * push;
            this.vz += dz / length * push;
        }
        const fell = !this.slide('y', this.vy);
        if (fell) {
            this.grounded = this.vy <= 0;
            this.vy = 0;
        } else this.grounded = false;
        const before = { x: this.x, y: this.y, z: this.z };
        const across = () => {
            const free_x = this.slide('x', this.vx);
            const free_z = this.slide('z', this.vz);
            return [free_x, free_z];
        };
        let free = across();
        if ((!free[0] || !free[1]) && (grounded || this.grounded)) { // walks up what is low
            const gone = () => Math.hypot(this.x - before.x, this.z - before.z);
            const flat = { x: this.x, y: this.y, z: this.z };
            const flat_free = free, flat_gone = gone();
            let better = false;
            for (const up of [1, 2, 3, 4, 7, 8, 9, 9.6]) {
                Object.assign(this, before);
                if (!this.slide('y', up / 16)) break;
                free = across();
                this.slide('y', -up / 16);
                better = gone() > flat_gone + 1e-6;
                if (better) break;
            }
            if (!better) {
                Object.assign(this, flat);
                free = flat_free;
            }
        }
        if (!free[0]) this.vx = 0;
        if (!free[1]) this.vz = 0;
        this.vx *= drag;
        this.vz *= drag;
        this.vy = (this.vy - 0.08) * 0.98;
        this.touch();
        this.highest = this.in_water ? this.y : Math.max(this.highest, this.y);
        if (this.grounded || this.in_water) {
            const fall = this.highest - this.y;
            this.highest = this.y;
            if (fall > 3.01) throw new Error(`fell ${fall.toFixed(2)}`);
        }
    }

    is_in([x, y, z]) {
        return Math.floor(this.x) === x && Math.floor(this.y + 0.001) === y && Math.floor(this.z) === z;
    }
}

const middle = ([x, , z]) => ({ x: x + 0.5, z: z + 0.5 });

/** How many times its speed it still travels before its feet are down at a height. */
function airGlide({ y, vy }, height) {
    let glide = 0;
    for (let part = 1; y > height || vy > 0; part *= 0.91) {
        glide += part;
        y += vy;
        vy = (vy - 0.08) * 0.98;
    }
    return Math.max(glide, 1);
}

/** Steers to the middle of a block, slowing down in time. Fails when it does not come to a stand in it. */
function steer(body, to, keys = () => ({})) {
    const goal = middle(to);
    let still = 0;
    for (let i = 0; i < TICKS; i++) {
        const glide = body.grounded ? 1.2 : airGlide(body, to[1]);
        const want = { x: goal.x - body.x - body.vx * glide, z: goal.z - body.z - body.vz * glide };
        const near = Math.hypot(want.x, want.z) < 0.05;
        body.tick(near ? { x: 0, z: 0 } : { x: want.x * 10, z: want.z * 10 }, keys(body));
        if (body.in_water && body.is_in(to)) return;
        still = body.grounded && body.is_in(to) && Math.hypot(goal.x - body.x, goal.z - body.z) < 0.15 ? still + 1 : 0;
        if (still > 3) return;
    }
    throw new Error(`ended at (${[body.x, body.y, body.z].map(n => n.toFixed(2)).join(', ')})`);
}

/** Moves a body along straight lines, for swimming and climbing: only whether there is room is checked. */
function float(world, from, points) {
    let [x, y, z] = from;
    for (const to of points) {
        const length = Math.hypot(to[0] - x, to[1] - y, to[2] - z);
        const start = [x, y, z];
        for (let i = 1; i <= Math.ceil(length / 0.05); i++) {
            const part = Math.min(1, i * 0.05 / length);
            [x, y, z] = start.map((n, k) => n + (to[k] - n) * part);
            const body = new Body(world, x, y, z, false);
            if (!body.fits(x, y, z)) throw new Error(`bumps at (${[x, y, z].map(n => n.toFixed(2)).join(', ')})`);
        }
    }
}

/** Whether an unseen block must be there, because a door that was seen stands on it or a ladder hangs on it. */
function holds(world, x, y, z) {
    const over = world.at(x, y + 1, z);
    return !!over && /_door$/.test(over.name) && over.half === 'lower' ||
        [['east', 1, 0], ['west', -1, 0], ['south', 0, 1], ['north', 0, -1]].some(([facing, dx, dz]) => {
            const beside = world.at(x + dx, y, z + dz);
            return beside?.name === 'ladder' && beside.facing === facing;
        });
}

/** The height of what a body in the middle of a block stands on. */
export function restingHeight(world, [x, y, z]) {
    if (!world.at(x, y - 1, z) && holds(world, x, y - 1, z)) return y;
    let height = null;
    for (const cy of [y - 1, y]) for (const [x1, , z1, x2, y2, z2] of world.boxes(x, cy, z)) {
        const on = x1 < 0.8 && x2 > 0.2 && z1 < 0.8 && z2 > 0.2;
        if (on && cy + y2 >= y && cy + y2 < y + 1) height = Math.max(height ?? 0, cy + y2);
    }
    return height;
}

const nameAt = (world, [x, y, z]) => world.at(x, y, z)?.name;
const isWater = (world, at) => ['water', 'kelp', 'seagrass'].includes(nameAt(world, at));
const isClimbable = (world, [x, y, z]) => /^(ladder|vine|twisting_vines)$/.test(nameAt(world, [x, y, z]) ?? '') ||
    /_trapdoor$/.test(nameAt(world, [x, y, z]) ?? '') && world.at(x, y, z).open && world.at(x, y - 1, z)?.facing === world.at(x, y, z).facing;

function jumpPlans(body_at, to, run, world, height) {
    const goal = middle(to);
    const start = middle(run ?? body_at);
    const edge = middle(body_at);
    const length = Math.hypot(goal.x - edge.x, goal.z - edge.z);
    const way = { x: (goal.x - edge.x) / length, z: (goal.z - edge.z) / length };
    let good = 0;
    let error;
    for (const sprint of [false, true]) for (let takeoff = 0; takeoff <= 0.6; takeoff += 0.1) for (const back of run ? [0] : [0, 0.35]) {
        if (good === 3) return { good };
        try {
            const body = new Body(world, start.x - way.x * back, height, start.z - way.z * back);
            for (let i = 0; i < 40 && (body.x - edge.x) * way.x + (body.z - edge.z) * way.z < takeoff - 1e-6; i++) body.tick(way, { sprint });
            body.tick(way, { sprint, jump: true });
            steer(body, to, b => ({ sprint: !b.grounded && sprint }));
            good++;
        } catch (e) {
            error = e;
        }
    }
    return { good, error };
}

/** Throws when one of the moves cannot be made, or hurts. */
export function checkMoves(world, from, moves) {
    let at = [Math.floor(from.x), Math.floor(from.y + 0.001), Math.floor(from.z)];
    let before = null;
    const opened = [];
    moves.forEach(({ type, to }, i) => {
        const fail = (why) => { throw new Error(`move ${i}, ${type} from (${at}) to (${to}): ${why}`); };
        try {
            const [dx, dy, dz] = to.map((n, k) => n - at[k]);
            const flat = Math.max(Math.abs(dx), Math.abs(dz));
            const wet = isWater(world, at) || isWater(world, to);
            const held = isClimbable(world, at) || isClimbable(world, to);
            const height = restingHeight(world, at) ?? at[1];
            if (type !== 'jump' && flat > 1) fail('too far');
            if (type === 'door') {
                const door = world.at(...to);
                if (!/_(door|fence_gate)$/.test(door?.name ?? '') || door.name === 'iron_door') fail(`${door?.name} is no door to open`);
                if (door.open) fail('it is open already');
                for (const y of [to[1], to[1] + 1]) {
                    const part = world.at(to[0], y, to[2]);
                    if (part?.name === door.name) { part.open = true; opened.push(part); }
                    known_boxes.delete(world);
                }
                if (!opened.length) fail('nothing to open');
            }
            if (type === 'swim') {
                if (!wet) fail('there is no water');
                if (dx && dz && dy) fail('not in one stroke');
                if (isWater(world, to) && HURT.test(nameAt(world, [to[0], to[1] - 1, to[2]]) ?? '') && world.boxes(to[0], to[1] - 1, to[2]).length) fail('it burns there');
            }
            if (type === 'climb' && !held) fail('there is nothing to climb');
            if (type === 'swim' || type === 'climb' || type === 'drop' && (!flat || isWater(world, at))) {
                const a = middle(at), b = middle(to);
                const end = restingHeight(world, to) ?? to[1];
                const over = Math.max(height, end);
                float(world, [a.x, height, a.z], [[a.x, over, a.z], [b.x, over, b.z], [b.x, end, b.z]]);
                if (type === 'drop' && height - end > 3) fail('too deep');
                if (!isWater(world, to) && !isClimbable(world, to) && restingHeight(world, to) === null) fail('nothing to stand on');
            } else if (type === 'jump') {
                if (flat < 2) fail('that is no gap');
                const run = !(dx && dz) && before?.type === 'walk' && Math.sign(at[0] - before.at[0]) === Math.sign(dx) && Math.sign(at[2] - before.at[2]) === Math.sign(dz) ? before.at : null;
                const start = run ? restingHeight(world, run) : height;
                const { good, error } = jumpPlans(at, to, run, world, start);
                if (good < 3) fail(`${good} of the tries land. ${error.message}`);
            } else {
                const a = middle(at);
                const body = new Body(world, a.x, height, a.z);
                if (!body.fits(body.x, body.y, body.z)) fail('no room to start');
                if (type === 'step' || type === 'door' && to[1] > at[1]) steer(body, to, b => ({ jump: b.y < (restingHeight(world, to) ?? to[1]) - 0.01 }));
                else if (type === 'walk' || type === 'drop' || type === 'door') steer(body, to);
                else fail('no such move');
            }
        } catch (error) {
            if (error.message.startsWith('move ')) throw error;
            fail(error.message);
        }
        before = { type, at };
        at = to;
    });
    for (const part of opened) part.open = false;
    known_boxes.delete(world);
    return at;
}
