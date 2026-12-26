import { EventEmitter } from 'node:events';
import { setImmediate } from 'node:timers';
import minecraftData from 'minecraft-data';
import prismarine_physics from 'prismarine-physics';
import { Vec3 } from 'vec3';
import { WorldMemory } from '../../../src/body/memory.js';

// A player that moves as in the game, sees only what is in view, and turns as the mod turns it. No game needed, and a
// hundred times quicker than one.

const data = minecraftData('1.21.4');
const FACE = { south: [0, 0, 1], north: [0, 0, -1], east: [1, 0, 0], west: [-1, 0, 0] };
const THIN = 3 / 16;
const FRAMES = 3; // pictures in a tick
const STEPS = 4; // of the turning in each
// For how many pictures the head goes on as before after a state, when something else is asked on it. In the game (tests/client/look_around.js
// delay) it was none 1 time in 40, one 35 times and two 4 times
const LATE = [1, 1, 1, 2, 1, 1, 1, 1];

/** The boxes of a block, as [x1, y1, z1, x2, y2, z2]. */
function shapes({ name, facing, open, half }) {
    if (/^(air|water|lava|short_grass|vine|(wall_)?torch)$/.test(name)) return [];
    if (name.endsWith('_slab')) return [half === 'top' ? [0, 0.5, 0, 1, 1, 1] : [0, 0, 0, 1, 0.5, 1]];
    if (name.endsWith('_fence')) return [[0.375, 0, 0.375, 0.625, 1.5, 0.625]];
    if (name.endsWith('_stairs')) {
        const [x, , z] = FACE[facing]; // the way up
        return [[0, 0, 0, 1, 0.5, 1], [x > 0 ? 0.5 : 0, 0.5, z > 0 ? 0.5 : 0, x < 0 ? 0.5 : 1, 1, z < 0 ? 0.5 : 1]];
    }
    const panel = ([x, , z]) => [[x < 0 ? 1 - THIN : 0, 0, z < 0 ? 1 - THIN : 0, x > 0 ? THIN : 1, 1, z > 0 ? THIN : 1]];
    if (name === 'ladder') return panel(FACE[facing]);
    if (name.endsWith('_door')) {
        const [x, , z] = FACE[facing];
        return panel(open ? [-z, 0, x] : [x, 0, z]);
    }
    return [[0, 0, 0, 1, 1, 1]];
}

const placeKey = (x, y, z) => ((x + 4096) * 8192 + z + 4096) * 512 + y + 64;

/** A world to fill: flat grass with its top at y 64, and what set() puts there. Names are like 'ladder facing=south'. */
export class SimWorld {
    constructor(ground = () => 63) {
        this.blocks = new Map();
        this.ground = ground;
        this.kinds = new Map();
        this.known = new Map(); // the kind at each place asked for
    }

    set(x, y, z, text) {
        this.blocks.set(`${x},${y},${z}`, text);
        this.known.delete(placeKey(x, y, z));
    }

    fill(x1, y1, z1, x2, y2, z2, text) {
        for (let x = x1; x <= x2; x++) for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) this.set(x, y, z, text);
    }

    kind(x, y, z) {
        const key = placeKey(x, y, z);
        let kind = this.known.get(key);
        if (!kind) this.known.set(key, kind = this._kind(x, y, z));
        return kind;
    }

    _kind(x, y, z) {
        const text = this.blocks.get(`${x},${y},${z}`) ?? (y <= this.ground(x, z) ? 'grass_block' : 'air');
        let kind = this.kinds.get(text);
        if (!kind) {
            const [name, ...rest] = text.split(' ');
            const properties = Object.fromEntries(rest.map(part => part.split('=')).map(([key, value]) => [key, value === 'true' || value !== 'false' && value]));
            const boxes = shapes({ name, ...properties });
            kind = { seen: { name, ...properties }, boxes, type: data.blocksByName[name].id, opaque: boxes.length === 1 && boxes[0].join() === '0,0,0,1,1,1' && name !== 'glass' };
            if (boxes.length) Object.assign(kind.seen, { bottom: boxes[0][1], top: Math.max(...boxes.map(box => box[4])) }); // as the mod, which tells the highest point
            if (name === 'water' || name === 'lava') kind.seen.liquid = true;
            if (name === 'ladder' || name === 'vine') kind.seen.climbable = true;
            this.kinds.set(text, kind);
        }
        return kind;
    }

    // for prismarine-physics
    getBlock(pos) {
        const [x, y, z] = [pos.x, pos.y, pos.z].map(Math.floor);
        const { type, boxes } = this.kind(x, y, z);
        return { position: new Vec3(x, y, z), type, shapes: boxes, metadata: 0, _properties: {}, boundingBox: 'empty' }; // which is read only for currents, and makes one along walls over water that is not in the game
    }
}

const OFFSETS = [];
for (let x = -22; x <= 22; x++) for (let z = -22; z <= 22; z++) for (let y = -9; y <= 6; y++) if (Math.hypot(x, z) <= 22) OFFSETS.push([x, y, z]);
OFFSETS.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
const NEAR = OFFSETS.findIndex(at => Math.hypot(...at) > 7);
const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

export class SimBody extends EventEmitter {
    /**
     * @param {number} [start.view_ticks] - how long a look over the whole view takes. With it the body also tells only blocks
     *   in view when asked for some, and those that stay in view again after 160 ticks, as the mod does.
     */
    constructor(world, { x = 0.5, y = 64, z = 0.5, yaw = 0, pitch = 0, view_ticks = 0 } = {}) {
        super();
        this.view_ticks = view_ticks;
        this.told_at = new Map(); // the tick at which each block was told last
        this.lived = 0;
        this.setMaxListeners(50);
        this.world = world;
        this.physics = prismarine_physics.Physics(data, world);
        this.player = {
            pos: new Vec3(x, y, z), vel: new Vec3(0, 0, 0), onGround: true, isInWater: false, isInLava: false, isInWeb: false,
            isCollidedHorizontally: false, isCollidedVertically: true, jumpTicks: 0, jumpQueued: false, attributes: undefined, yaw: 0, pitch: 0,
            jumpBoost: 0, speed: 0, slowness: 0, dolphinsGrace: 0, slowFalling: 0, levitation: 0, depthStrider: 0, elytraFlying: false, elytraEquipped: false,
        };
        this.memory = new WorldMemory();
        this.memory.enter('sim', 'overworld');
        this.has_control = false;
        this.keys = [];
        this.yaw = yaw;
        this.pitch = pitch;
        this.speed = [0, 0];
        this.on_way = []; // what was asked of the head and has not got there: {frames, act}
        this.asked = 0;
        this.looked_for = null; // the types of block that a view is open for
        this.creatures = []; // {id, type, x, y, z, height, walks: [x, z] a tick}. Those that walk do it through everything
        this.next_far = NEAR;
        this.trace = [];
        this.running = true;
        this.sprinting = false;
        this.air = 300;
        this.health = 20;
        this.on_tick = null; // called with this every tick
        this._run().catch(error => {
            this.failed = error;
            this.emit('state', this.state); // or whoever waits for the next would wait for ever
        });
    }

    async _run() {
        while (this.running) {
            this.tick();
            // whoever waits for the state acts on it before the next tick, as the socket is far quicker than a tick
            await new Promise(resolve => { setImmediate(resolve); });
        }
    }

    stop() {
        this.running = false;
    }

    tick() {
        this.lived++;
        this._turn();
        const { player } = this;
        const holds = (key) => this.has_control && this.keys.includes(key);
        if (!holds('forward') || player.isCollidedHorizontally || player.isInWater) this.sprinting = false;
        else if (holds('sprint')) this.sprinting = true;
        player.control = Object.fromEntries(['forward', 'back', 'left', 'right', 'jump', 'sneak'].map(key => [key, holds(key)]));
        player.control.sprint = this.sprinting;
        player.yaw = Math.PI - this.yaw * Math.PI / 180;
        const before = player.pos.clone();
        if (player.isInWater && holds('sneak')) player.vel.y -= 0.04; // swims down, which the simulation leaves out
        const held_back = holds('sneak') && player.onGround && this._supported(before);
        this.physics.simulatePlayer(player, this.world);
        if (held_back) this._stayOnEdge(before);
        if (holds('use')) this._use();
        else this.used = false;
        this._breathe();
        for (const creature of this.creatures) if (creature.walks) [creature.x, creature.z] = [creature.x + creature.walks[0], creature.z + creature.walks[1]];
        this._look();
        this.state = this._state();
        this.trace.push({ ...this.state, keys: this.keys.join(), moved: Math.hypot(player.pos.x - before.x, player.pos.y - before.y, player.pos.z - before.z) });
        this.on_tick?.(this);
        this.emit('state', this.state);
    }

    _state() {
        const { x, y, z } = this.player.pos;
        const target = this._aimedBlock();
        return {
            x, y, z, eye: y + 1.62, yaw: this.yaw, pitch: this.pitch, on_ground: this.player.onGround, in_water: this.player.isInWater,
            climbing: /ladder|vine/.test(this.world.kind(...[x, y, z].map(Math.floor)).seen.name), air: this.air, health: this.health, food: 20,
            world: 'sim', dimension: 'overworld', aimed: this.aimed, half_view: 51, target,
        };
    }

    /** Whether something is under the body, less than a step down. */
    _supported({ x, y, z }) {
        for (const bx of new Set([Math.floor(x - 0.3), Math.floor(x + 0.3)])) for (const bz of new Set([Math.floor(z - 0.3), Math.floor(z + 0.3)])) for (const by of [Math.floor(y), Math.floor(y) - 1]) {
            if (this.world.kind(bx, by, bz).boxes.some(([x1, , z1, x2, y2, z2]) => bx + x1 < x + 0.3 && bx + x2 > x - 0.3 && bz + z1 < z + 0.3 && bz + z2 > z - 0.3 && by + y2 <= y + 0.01 && by + y2 > y - 0.6)) return true;
        }
        return false;
    }

    /** Sneaking one does not go over an edge. The simulation lets the body slip over it by a little, and then it falls. */
    _stayOnEdge(before) {
        const { pos, vel } = this.player;
        if (pos.y > before.y) return;
        if (this._supported({ x: pos.x, y: before.y, z: pos.z })) {
            if (pos.y === before.y) this.player.onGround = true;
            return;
        }
        const [x, z] = [[pos.x, before.z], [before.x, pos.z], [before.x, before.z]].find(([x, z]) => this._supported({ x, y: before.y, z }));
        if (x !== pos.x) vel.x = 0;
        if (z !== pos.z) vel.z = 0;
        pos.set(x, before.y, z);
        vel.y = 0;
        this.player.onGround = true;
    }

    /** 15 seconds of air with the eyes under water, then a heart each second. It comes back four times as fast. */
    _breathe() {
        const { x, y, z } = this.player.pos;
        const eye = y + 1.62;
        const wet = (at) => this.world.kind(Math.floor(x), at, Math.floor(z)).seen.liquid;
        const cell = Math.floor(eye);
        if (!wet(cell) || !wet(cell + 1) && eye - cell > 8 / 9) {
            this.air = Math.min(300, this.air + 4);
        } else if (--this.air <= -20) {
            this.air = 0;
            this.health -= 2;
        }
    }

    /** Each picture, as Motor.java. */
    _turn() {
        this.aimed = false;
        if (!this.has_control) return;
        const from = this.yaw;
        for (let i = 0; i < FRAMES; i++) {
            for (const order of this.on_way) order.frames--;
            while (this.on_way[0]?.frames < 0) this.on_way.shift().act();
            if (!this.aim) continue;
            if (this.round) this._round();
            else this._spring();
        }
        if (this.round || !this.aim) return;
        const [yaw, pitch] = this._aimsAt();
        this.aimed = Math.hypot(wrap(yaw - this.yaw), pitch - this.pitch) < 0.6;
        this.fastest = Math.max(this.fastest ?? 0, Math.abs(this.yaw - from) * 20);
    }

    _aimsAt() {
        return this.aim.point ? this._angles(this.aim.point) : [this.aim.yaw, this.aim.pitch];
    }

    /** As AimCurve.java. */
    _spring() {
        const [yaw, pitch] = this._aimsAt();
        for (let i = 0; i < STEPS; i++) {
            const off = [wrap(yaw - this.yaw), pitch - this.pitch];
            for (const axis of [0, 1]) this.speed[axis] += (121 * off[axis] - 22 * this.speed[axis]) * 0.05 / 12;
            const speed = Math.hypot(...this.speed);
            if (speed > 320) this.speed = this.speed.map(s => s * 320 / speed);
            this.yaw += this.speed[0] * 0.05 / 12;
            this.pitch += this.speed[1] * 0.05 / 12;
        }
    }

    /** As LookRound.java. Without an aim it goes round, and with one it comes to rest there. */
    _round() {
        const { round, aim } = this;
        const jerk = (way, axis, left) => 60 * way / left ** 3 - 36 * this.speed[axis] / left ** 2 - 9 * round.pull[axis] / left;
        const way = Math.sign(round.turn);
        for (let t = 0; t < STEPS; t++) {
            const dt = 0.05 / 12;
            const [yaw, pitch] = aim.point ? this._angles(aim.point) : [aim.yaw ?? round.from + round.turn, aim.pitch ?? round.pitch];
            const to_go = aim.round ? way * (yaw - this.yaw) : 0;
            if (!round.left && to_go > Math.abs(this.speed[0]) * round.slow_down / 2) {
                const quick = 4 / round.speed_up;
                round.pull = [round.pull[0] + (quick ** 2 * (way * round.speed - this.speed[0]) - 2 * quick * round.pull[0]) * dt, 0];
                this.speed[1] = 6 * (pitch - this.pitch);
            } else {
                const ahead = (aim.round ? yaw - this.yaw : wrap(yaw - this.yaw)) * way;
                const brakes = ahead / (0.42 * Math.abs(this.speed[0]));
                round.left ||= brakes >= round.slow_down / 2 && brakes < round.slow_down ? brakes : ahead > 0 ? Math.max(round.slow_down, 2 * ahead / Math.max(Math.abs(this.speed[0]), round.speed)) : round.slow_down - ahead / 600;
                round.pull = [round.pull[0] + jerk(ahead * way, 0, round.left) * dt, round.pull[1] + jerk(pitch - this.pitch, 1, round.left) * dt];
                round.left -= dt;
            }
            for (const axis of [0, 1]) this.speed[axis] += round.pull[axis] * dt;
            this.yaw += this.speed[0] * dt;
            this.pitch += this.speed[1] * dt;
            if (round.left && round.left < 0.03) {
                this.round = null;
                this.speed = [0, 0];
                if (aim.round) this.aim = { yaw: this.yaw, pitch: this.pitch };
                break;
            }
        }
    }

    /** As LookRound.beside. */
    _beside(yaw, { ahead, most }) {
        const speed = this.speed[0], off = wrap(yaw - this.yaw);
        const way = Math.abs(speed) > 1 ? Math.sign(speed) : Math.sign(off);
        const least = this.round ? 0.42 * Math.abs(speed) * 0.52 * this.round.slow_down : 0;
        const to = Math.max(least, off * way - ahead);
        return this.yaw + way * Math.min(to, off * way + most);
    }

    _angles(point) {
        const eye = this.player.pos.offset(0, 1.62, 0);
        const [dx, dy, dz] = ['x', 'y', 'z'].map(axis => point[axis] - eye[axis]);
        return [Math.atan2(-dx, dz) * 180 / Math.PI, -Math.atan2(dy, Math.hypot(dx, dz)) * 180 / Math.PI];
    }

    /** What a ray along the view meets, up to a distance: calls each(x, y, z, kind) and ends when that returns true. */
    _ray(direction, length, each) {
        const { pos } = this.player;
        const eye = [pos.x, pos.y + 1.62, pos.z];
        const cell = eye.map(Math.floor);
        const step = direction.map(Math.sign);
        const next = direction.map((v, i) => v === 0 ? Infinity : ((v > 0 ? cell[i] + 1 : cell[i]) - eye[i]) / v); // where it leaves the cell on each axis
        for (let d = 0; d <= length;) {
            const kind = this.world.kind(cell[0], cell[1], cell[2]);
            const out = Math.min(next[0], next[1], next[2]);
            let hit = kind.opaque;
            // thin shapes, by points a little apart
            if (!hit && kind.boxes.length) {
                for (let e = d; e <= out && e <= length && !hit; e += 0.04)
                    hit = kind.boxes.some(box => [0, 1, 2].every(i => { const v = eye[i] + direction[i] * e - cell[i]; return v >= box[i] && v <= box[i + 3]; }));
            }
            if (each(cell, kind, hit)) return;
            const axis = next.indexOf(out);
            cell[axis] += step[axis];
            next[axis] += Math.abs(1 / direction[axis]);
            d = out;
        }
    }

    _forward() {
        const yaw = this.yaw * Math.PI / 180, pitch = this.pitch * Math.PI / 180;
        return [-Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
    }

    _aimedBlock() {
        let target = null;
        this._ray(this._forward(), 4.5, (cell, kind, hit) => {
            if (hit) target = { block: [...cell], name: kind.seen.name };
            return hit;
        });
        return target;
    }

    _use() {
        if (this.used) return;
        this.used = true;
        const target = this._aimedBlock();
        if (!target?.name.endsWith('_door')) return;
        const [x, y, z] = target.block;
        const other = this.world.kind(x, y, z).seen.half === 'upper' ? y - 1 : y + 1;
        for (const at of [y, other]) {
            const text = this.world.blocks.get(`${x},${at},${z}`);
            this.world.set(x, at, z, text.includes('open=true') ? text.replace('open=true', 'open=false') : text.replace('open=false', 'open=true'));
        }
    }

    /** Tells the memory about blocks in view, as Seen.java does. */
    _look() {
        const eye = this.player.pos.offset(0, 1.62, 0);
        const base = [eye.x, eye.y, eye.z].map(Math.floor);
        const forward = this._forward();
        const right = [-Math.cos(this.yaw * Math.PI / 180), 0, -Math.sin(this.yaw * Math.PI / 180)];
        const up = [right[1] * forward[2] - right[2] * forward[1], right[2] * forward[0] - right[0] * forward[2], right[0] * forward[1] - right[1] * forward[0]];
        const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        const types = [], cells = [];
        const visit = (offset) => {
            const cell = [base[0] + offset[0], base[1] + offset[1], base[2] + offset[2]];
            const off = [cell[0] + 0.5 - eye.x, cell[1] + 0.5 - eye.y, cell[2] + 0.5 - eye.z];
            const ahead = dot(off, forward) + 0.87;
            if (ahead <= 0 || Math.abs(dot(off, right)) > ahead * 1.24 + 2 || Math.abs(dot(off, up)) > ahead * 0.7 + 1.5) return;
            const kind = this.world.kind(...cell);
            const known = this.memory.get(...cell);
            if (known && known.name === kind.seen.name && known.open === kind.seen.open && !this._due(cell)) return;
            if (kind.opaque && [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].every(([x, y, z]) => this.world.kind(cell[0] + x, cell[1] + y, cell[2] + z).opaque)) return;
            const points = kind.boxes.length ? [0, 1, 2].flatMap(axis => {
                const point = cell.map((v, i) => v + (kind.boxes[0][i] + kind.boxes[0][i + 3]) / 2);
                point[axis] = cell[axis] + (base[axis] > cell[axis] ? kind.boxes[0][axis + 3] : kind.boxes[0][axis]);
                return [point];
            }) : [0, 0.35, -0.35].map(off => [cell[0] + 0.5, cell[1] + 0.5 + off, cell[2] + 0.5]); // as Sight.java
            for (const point of points) {
                const to = [point[0] - eye.x, point[1] - eye.y, point[2] - eye.z];
                const depth = dot(to, forward);
                if (depth <= 0 || Math.abs(dot(to, right)) > depth * 1.24 || Math.abs(dot(to, up)) > depth * 0.7) continue;
                const length = Math.hypot(...to);
                let seen = false;
                this._ray(to.map(v => v / length), length + 0.05, (at, other, hit) => {
                    seen = at[0] === cell[0] && at[1] === cell[1] && at[2] === cell[2];
                    return seen || hit && other.seen.name !== 'glass'; // a door or a ladder hides what is behind it
                });
                if (!seen) continue;
                types.push(kind.seen);
                cells.push(types.length - 1, ...cell);
                if (this.view_ticks) this.told_at.set(placeKey(...cell), this.lived);
                return;
            }
        };
        for (let i = 0; i < NEAR; i++) visit(OFFSETS[i]);
        for (let i = 0; i < 1500; i++) {
            visit(OFFSETS[this.next_far]);
            this.next_far = this.next_far + 1 >= OFFSETS.length ? NEAR : this.next_far + 1;
        }
        // rays over the view, which touch what has its middle out of view
        for (let i = 0; i < 40; i++) {
            this.next_ray = (this.next_ray ?? 0) + 1;
            const across = (this.next_ray * 0.7548776662466927 % 1 * 2 - 1) * 1.24, upwards = (this.next_ray * 0.5698402909980532 % 1 * 2 - 1) * 0.7;
            const way = forward.map((v, axis) => v + right[axis] * across + up[axis] * upwards);
            const length = Math.hypot(...way);
            this._ray(way.map(v => v / length), 30, (cell, kind, hit) => {
                if ((hit || !kind.boxes.length) && (this.memory.get(...cell)?.name !== kind.seen.name || this._due(cell))) {
                    types.push(kind.seen);
                    cells.push(types.length - 1, ...cell);
                    if (this.view_ticks) this.told_at.set(placeKey(...cell), this.lived);
                }
                return hit && kind.seen.name !== 'glass';
            });
        }
        for (const place of this.looked_for ? this.world.blocks.keys() : []) { // as Wanted.java
            const at = place.split(',').map(Number);
            const { seen } = this.world.kind(...at);
            if (!this.looked_for.includes(seen.name) || this.memory.get(...at)?.name === seen.name && !this._due(at) || !this._seesBlock(at)) continue;
            types.push(seen);
            cells.push(types.length - 1, ...at);
            this.told_at.set(placeKey(...at), this.lived);
        }
        const entities = this.creatures.length && (this.round || this.lived % 4 === 0) ? this._creaturesSeen() : [];
        if (cells.length || entities.length) this.memory.learn({ world: 'sim', dimension: 'overworld', types, cells, entities });
    }

    _creaturesSeen() {
        const eye = this.player.pos.offset(0, 1.62, 0);
        return this.creatures.filter(({ x, y, z, height }) => {
            const middle = { x, y: y + height / 2, z };
            const [yaw, pitch] = this._angles(middle);
            if (Math.abs(wrap(yaw - this.yaw)) > 51 || Math.abs(pitch - this.pitch) > 35) return false;
            const way = [x - eye.x, middle.y - eye.y, z - eye.z], away = Math.hypot(...way);
            let hidden = false;
            this._ray(way.map(v => v / away), away, (cell, kind, hit) => hidden = hit && kind.seen.name !== 'glass');
            return !hidden;
        }).map(({ walks, ...creature }) => creature);
    }

    _due(cell) {
        return this.view_ticks > 0 && this.lived - (this.told_at.get(placeKey(...cell)) ?? -Infinity) >= 160;
    }

    /** Whether a ray to the middle of a block reaches it, inside the view. */
    _seesBlock(at) {
        const eye = this.player.pos.offset(0, 1.62, 0);
        const way = [at[0] + 0.5 - eye.x, at[1] + 0.5 - eye.y, at[2] + 0.5 - eye.z], away = Math.hypot(...way);
        const [yaw, pitch] = this._angles({ x: at[0] + 0.5, y: at[1] + 0.5, z: at[2] + 0.5 });
        if (Math.abs(wrap(yaw - this.yaw)) > 51 || Math.abs(pitch - this.pitch) > 35) return false;
        let seen = false;
        this._ray(way.map(v => v / away), away, (cell, kind, hit) => {
            seen = cell.every((n, i) => n === at[i]);
            return seen || hit && kind.seen.name !== 'glass';
        });
        return seen;
    }

    // ---- as ClientBody ----

    nextState() {
        if (this.failed) return Promise.reject(this.failed);
        return new Promise(resolve => { this.once('state', resolve); });
    }
    /** Of what was set in the world, that is, and not the ground: whatever a ray to its middle reaches. */
    async view(range = 64, only = null) {
        if (this.view_ticks) this.looked_for = only;
        for (let i = 0; i < this.view_ticks; i++) await this.nextState();
        this.looked_for = null;
        const blocks = {};
        const eye = this.player.pos.offset(0, 1.62, 0);
        for (const place of this.world.blocks.keys()) {
            const at = place.split(',').map(Number);
            const { boxes, seen: { name } } = this.world.kind(...at);
            const middle = { x: at[0] + 0.5, y: at[1] + 0.5, z: at[2] + 0.5 };
            const [yaw, pitch] = this._angles(middle);
            const away = Math.hypot(middle.x - eye.x, middle.y - eye.y, middle.z - eye.z);
            if (!boxes.length || away > range || Math.abs(wrap(yaw - this.yaw)) > 51 || Math.abs(pitch - this.pitch) > 35) continue;
            let seen = false;
            this._ray([middle.x - eye.x, middle.y - eye.y, middle.z - eye.z].map(v => v / away), away, (cell, kind, hit) => {
                seen = cell.every((n, i) => n === at[i]);
                return seen || hit && kind.seen.name !== 'glass';
            });
            if (seen) (blocks[name] ??= { count: 0, nearest: [] }).nearest.push(at);
        }
        for (const type of Object.values(blocks)) type.count = type.nearest.length;
        return { blocks, entities: this._creaturesSeen() };
    }
    blocksAt(positions) {
        return Promise.resolve(positions.filter(at => !this.view_ticks || this._seesBlock(at)).map(at => this.memory.get(...at)).filter(block => block));
    }
    aimAt(point) { return this._later(() => { this.aim = { point }; }); }
    aimAlong(yaw, pitch, beside) { return this._later(() => { this.aim = { yaw: beside ? this._beside(yaw, beside) : yaw, pitch }; }); }
    lookRound({ turn, pitch, speed, speed_up, slow_down }) {
        return this._later(() => {
            this.aim = { round: true };
            this.round = { turn, pitch, speed, speed_up, slow_down, from: this.yaw, pull: [0, 0], left: 0 };
        });
    }
    hold(keys) { return this._act(() => { this.keys = keys; }); }
    takeControl() { this.has_control = true; return Promise.resolve(); }
    releaseControl() { this.has_control = false; this.aim = this.round = null; this.speed = [0, 0]; this.on_way = []; return Promise.resolve(); }
    /** For the head. It gets there in one of the next pictures. */
    _later(act) {
        return this._act(() => { this.on_way.push({ frames: LATE[this.asked++ % LATE.length], act }); });
    }
    _act(act) {
        if (!this.has_control) return Promise.reject(new Error('The owner has control.'));
        act();
        return Promise.resolve();
    }
}
