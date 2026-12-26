// A player that moves as in the game, sees as Seen.java and Sight.java do, can be hurt, and whose keys can come late.
import { EventEmitter } from 'node:events';
import minecraftData from 'minecraft-data';
import prismarine_physics from 'prismarine-physics';
import { Vec3 } from 'vec3';

const data = minecraftData('1.21.4');
const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

export function rng(seed) {
    let s = (seed * 2654435761 >>> 0) || 1;
    const next = () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    for (let i = 0; i < 5; i++) next();
    return next;
}

// the clock goes by ticks, and by how much is thought
export const clock = { at: 1.7e12, think: 0, thought: 0.2 };
Date.now = () => clock.at;
performance.now = () => clock.think += clock.thought;

const FULL = [[0, 0, 0, 1, 1, 1]];
const PASS = /^(air|cave_air|water|lava|short_grass|fern|poppy|powder_snow|fire|sweet_berry_bush|torch)$/;
const FACE = { south: [0, 1], north: [0, -1], east: [1, 0], west: [-1, 0] };
function boxesOf(name, p) {
    if (PASS.test(name)) return [];
    if (name.endsWith('_slab')) return [p.half === 'top' ? [0, 0.5, 0, 1, 1, 1] : [0, 0, 0, 1, 0.5, 1]];
    if (name === 'snow') return p.layers > 1 ? [[0, 0, 0, 1, (p.layers - 1) / 8, 1]] : []; // the shape for a body is one layer less
    if (name === 'cactus') return [[1 / 16, 0, 1 / 16, 15 / 16, 15 / 16, 15 / 16]];
    if (name === 'campfire') return [[0, 0, 0, 1, 7 / 16, 1]];
    if (name === 'dirt_path' || name === 'farmland') return [[0, 0, 0, 1, 15 / 16, 1]];
    if (name.endsWith('_stairs')) {
        const [x, z] = FACE[p.facing];
        return [[0, 0, 0, 1, 0.5, 1], [x > 0 ? 0.5 : 0, 0.5, z > 0 ? 0.5 : 0, x < 0 ? 0.5 : 1, 1, z < 0 ? 0.5 : 1]];
    }
    return FULL;
}

const placeKey = (x, y, z) => ((x + 4096) * 8192 + z + 4096) * 512 + y + 64;
const kinds = new Map();
export function kindOf(text) {
    let kind = kinds.get(text);
    if (kind) return kind;
    const [name, ...rest] = text.split(' ');
    const p = Object.fromEntries(rest.map(part => part.split('=')));
    const boxes = boxesOf(name, p);
    const full = boxes.length === 1 && boxes[0].join() === '0,0,0,1,1,1';
    const seen = { name, ...p };
    if (boxes.length) Object.assign(seen, { bottom: boxes[0][1], top: Math.max(...boxes.map(b => b[4])) });
    if (name === 'water' || name === 'lava') seen.liquid = true;
    const id = data.blocksByName[name]?.id;
    if (id === undefined) throw new Error(`no block ${name}`);
    // sight: opaque ends a ray. outline: what a thing without a body shows of itself
    const outline = name === 'snow' ? [[0, 0, 0, 1, p.layers / 8, 1]] : /grass$|fern|poppy|bush/.test(name) ? [[0.1, 0, 0.1, 0.9, 0.8, 0.9]] : name === 'powder_snow' || name === 'fire' ? FULL : boxes;
    kind = { text, seen, boxes, type: id, opaque: full && name !== 'glass' || name === 'lava' || name === 'powder_snow', solid: full && name !== 'glass', outline, air: name === 'air' || name === 'cave_air', liquid: !!seen.liquid };
    kinds.set(text, kind);
    return kind;
}

/** at(x, y, z) says what is where, as text. */
export class World {
    constructor(at) { this.at = at; this.known = new Map(); this.over = new Map(); }
    set(x, y, z, text) { const key = placeKey(x, y, z); this.over.set(key, text); this.known.delete(key); }
    kind(x, y, z) {
        const key = placeKey(x, y, z);
        let kind = this.known.get(key);
        if (!kind) this.known.set(key, kind = kindOf(this.over.get(key) ?? this.at(x, y, z)));
        return kind;
    }
    getBlock(pos) {
        const x = Math.floor(pos.x), y = Math.floor(pos.y), z = Math.floor(pos.z);
        const { type, boxes } = this.kind(x, y, z);
        return { position: new Vec3(x, y, z), type, shapes: boxes, metadata: 0, _properties: {}, boundingBox: 'empty' };
    }
}

const NEAR_R = 9, FAR_R = 28;
const list = [];
for (let x = -FAR_R; x <= FAR_R; x++) for (let z = -FAR_R; z <= FAR_R; z++) for (let y = -14; y <= 10; y++) if (x * x + z * z <= FAR_R * FAR_R) list.push([x, y, z, x * x + y * y + z * z]);
list.sort((a, b) => a[3] - b[3]);
const OFF = new Int8Array(list.length * 3);
list.forEach(([x, y, z], i) => { OFF[i * 3] = x; OFF[i * 3 + 1] = y; OFF[i * 3 + 2] = z; });
const NEAR = list.findIndex(at => at[3] > NEAR_R * NEAR_R), ALL = list.length;

export class Body extends EventEmitter {
    /** set: {late: () => states, wide, tall, range, near, far, jerky} */
    constructor(world, WorldMemory, { x, y, z, yaw = 0, pitch = 10 }, set, random) {
        super();
        this.setMaxListeners(100);
        this.world = world;
        this.set = { late: () => 0, wide: 1.24, tall: 0.7, range: 30, near: NEAR, far: 1500, rays: 60, jerky: false, ...set };
        this.random = random;
        this.physics = prismarine_physics.Physics(data, world);
        this.player = {
            pos: new Vec3(x, y, z), vel: new Vec3(0, 0, 0), onGround: true, isInWater: false, isInLava: false, isInWeb: false,
            isCollidedHorizontally: false, isCollidedVertically: true, jumpTicks: 0, jumpQueued: false, attributes: undefined, yaw: 0, pitch: 0,
            jumpBoost: 0, speed: 0, slowness: 0, dolphinsGrace: 0, slowFalling: 0, levitation: 0, depthStrider: 0, elytraFlying: false, elytraEquipped: false,
        };
        this.memory = new WorldMemory();
        this.memory.enter('sim', 'overworld');
        this.has_control = true;
        this.keys = [];
        this.yaw = yaw; this.pitch = pitch; this.speed = [0, 0];
        this.next_far = NEAR; this.next_near = 0; this.next_ray = 0;
        this.sent = new Map();
        this.trace = [];
        this.sprinting = false;
        this.health = 20; this.air = 300;
        this.ticks = 0;
        this.queue = []; // what is asked for, and when it gets there
        this.last_due = 0;
        this.top = y; // the highest since it was on the ground
        this.falls = []; this.harms = []; this.next_harm = {};
        this.on_tick = null;
        this.dead = false;
    }

    tick() {
        this.ticks++;
        clock.at += 50;
        while (this.queue.length && this.queue[0].due <= this.ticks) this.queue.shift().act();
        const frames = !this.set.jerky ? 1 : this.owed ? 2 : this.random() < 0.25 ? 0 : 1; // at 20 frames a tick has none now and then, and the next one two
        this.owed = frames === 0;
        for (let i = 0; i < frames; i++) this._turn();
        const { player } = this;
        const holds = (key) => this.has_control && this.keys.includes(key);
        if (!holds('forward') || player.isCollidedHorizontally || player.isInWater) this.sprinting = false;
        else if (holds('sprint')) this.sprinting = true;
        player.control = { forward: holds('forward'), back: holds('back'), left: holds('left'), right: holds('right'), jump: holds('jump'), sneak: holds('sneak'), sprint: this.sprinting };
        player.yaw = Math.PI - this.yaw * Math.PI / 180;
        const before = player.pos.clone();
        if (player.isInWater && holds('sneak')) player.vel.y -= 0.04;
        const held_back = holds('sneak') && player.onGround && this._supported(before);
        this.physics.simulatePlayer(player, this.world);
        if (held_back) this._stayOnEdge(before);
        this._harm(holds('sneak'));
        this._breathe();
        this._look();
        const { x, y, z } = player.pos;
        this.state = {
            x, y, z, eye: y + 1.62, yaw: this.yaw, pitch: this.pitch, on_ground: player.onGround, in_water: player.isInWater, climbing: false, air: this.air, health: this.health, food: 20,
            world: 'sim', dimension: 'overworld', aimed: this.aimed, target: null,
        };
        this.trace.push({ x, y, z, yaw: this.yaw, pitch: this.pitch, on_ground: player.onGround, in_water: player.isInWater, keys: this.keys.join(), health: this.health });
        this.on_tick?.(this);
        this.emit('state', this.state);
    }

    // ---- harm ----

    _hurt(what, points, every) {
        if ((this.next_harm[what] ?? 0) > this.ticks) return;
        this.next_harm[what] = this.ticks + every;
        this.health = Math.max(0, this.health - points);
        this.harms.push({ tick: this.ticks, what, points, x: this.player.pos.x, y: this.player.pos.y, z: this.player.pos.z });
        if (this.health <= 0) this.dead = true;
    }

    _harm(sneaks) {
        const { pos, onGround, isInWater } = this.player;
        const touched = new Map();
        const [x1, x2, z1, z2] = [Math.floor(pos.x - 0.299), Math.floor(pos.x + 0.299), Math.floor(pos.z - 0.299), Math.floor(pos.z + 0.299)];
        for (let x = x1; x <= x2; x++) for (let z = z1; z <= z2; z++) for (let y = Math.floor(pos.y - 0.01); y <= Math.floor(pos.y + 1.79); y++) {
            const { name } = this.world.kind(x, y, z).seen;
            // lava is 8/9 high, and a body is in it when it gets lower than that
            if (name === 'lava' && !this.world.kind(x, y + 1, z).liquid && pos.y > y + 0.88) continue;
            if (y < pos.y - 0.001 && y + 1 <= pos.y + 0.001) { if (name === 'magma_block' || name === 'campfire') touched.set(name, 'on'); continue; }
            touched.set(name, 'in');
        }
        if (touched.has('lava')) { this._hurt('lava', 4, 10); this.top = pos.y; }
        if (touched.has('fire')) this._hurt('fire', 1, 10);
        if (touched.get('campfire') === 'in') this._hurt('campfire', 1, 10);
        if (touched.has('magma_block') && onGround && !sneaks && this.world.kind(Math.floor(pos.x), Math.floor(pos.y - 0.2), Math.floor(pos.z)).seen.name === 'magma_block') this._hurt('magma_block', 1, 10);
        const near = (name) => { for (let x = Math.floor(pos.x - 0.301); x <= Math.floor(pos.x + 0.301); x++) for (let z = Math.floor(pos.z - 0.301); z <= Math.floor(pos.z + 0.301); z++) for (let y = Math.floor(pos.y - 0.1); y <= Math.floor(pos.y + 1.79); y++) if (this.world.kind(x, y, z).seen.name === name) return y + 15 / 16 > pos.y - 0.07; return false; };
        if (near('cactus')) this._hurt('cactus', 1, 10);
        this.frozen = touched.has('powder_snow') ? (this.frozen ?? 0) + 1 : Math.max(0, (this.frozen ?? 0) - 2);
        if (this.frozen === 5) this.harms.push({ tick: this.ticks, what: 'in powder snow', points: 0, x: pos.x, y: pos.y, z: pos.z });
        if (this.frozen > 140) this._hurt('powder snow', 1, 40);
        if (isInWater || touched.has('powder_snow') || touched.has('water')) { if (this.top - pos.y > 3 && isInWater) this.splash = true; this.top = pos.y; }
        if (onGround) {
            const fall = this.top - pos.y;
            if (fall > 1.6) this.falls.push({ tick: this.ticks, fall, x: pos.x, y: pos.y, z: pos.z });
            if (fall > 3.01) this._hurt('fall', Math.ceil(fall - 3 - 0.01), 0);
            this.top = pos.y;
        } else this.top = Math.max(this.top, pos.y);
        if (pos.y < -50) { this.health = 0; this.dead = true; }
    }

    _breathe() {
        const { x, y, z } = this.player.pos;
        const eye = y + 1.62, cell = Math.floor(eye);
        const wet = (at) => this.world.kind(Math.floor(x), at, Math.floor(z)).seen.name === 'water';
        if (!wet(cell) || !wet(cell + 1) && eye - cell > 8 / 9) this.air = Math.min(300, this.air + 4);
        else if (--this.air <= -20) { this.air = 0; this._hurt('drowning', 2, 0); }
    }

    _supported({ x, y, z }) {
        for (const bx of new Set([Math.floor(x - 0.3), Math.floor(x + 0.3)])) for (const bz of new Set([Math.floor(z - 0.3), Math.floor(z + 0.3)])) for (const by of [Math.floor(y), Math.floor(y) - 1]) {
            if (this.world.kind(bx, by, bz).boxes.some(([x1, , z1, x2, y2, z2]) => bx + x1 < x + 0.3 && bx + x2 > x - 0.3 && bz + z1 < z + 0.3 && bz + z2 > z - 0.3 && by + y2 <= y + 0.01 && by + y2 > y - 0.6)) return true;
        }
        return false;
    }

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

    _turn() {
        this.aimed = false;
        if (!this.aim || !this.has_control) return;
        const { pos } = this.player;
        let { yaw, pitch } = this.aim;
        if (this.aim.point) {
            const dx = this.aim.point.x - pos.x, dy = this.aim.point.y - pos.y - 1.62, dz = this.aim.point.z - pos.z;
            yaw = Math.atan2(-dx, dz) * 180 / Math.PI;
            pitch = -Math.atan2(dy, Math.hypot(dx, dz)) * 180 / Math.PI;
        }
        for (let i = 0; i < 12; i++) {
            const off = [wrap(yaw - this.yaw), pitch - this.pitch];
            for (const axis of [0, 1]) this.speed[axis] += (121 * off[axis] - 22 * this.speed[axis]) * 0.05 / 12;
            const speed = Math.hypot(...this.speed);
            if (speed > 320) this.speed = this.speed.map(s => s * 320 / speed);
            this.yaw += this.speed[0] * 0.05 / 12;
            this.pitch += this.speed[1] * 0.05 / 12;
        }
        this.aimed = Math.hypot(wrap(yaw - this.yaw), pitch - this.pitch) < 0.6;
    }

    // ---- sight, as Sight.java and Seen.java ----

    /** Goes along a ray: each(x, y, z, kind, hit) ends it with true. */
    _ray(ex, ey, ez, dx, dy, dz, length, each) {
        let x = Math.floor(ex), y = Math.floor(ey), z = Math.floor(ez);
        const sx = Math.sign(dx), sy = Math.sign(dy), sz = Math.sign(dz);
        let nx = dx === 0 ? Infinity : ((dx > 0 ? x + 1 : x) - ex) / dx, ny = dy === 0 ? Infinity : ((dy > 0 ? y + 1 : y) - ey) / dy, nz = dz === 0 ? Infinity : ((dz > 0 ? z + 1 : z) - ez) / dz;
        for (let d = 0; d <= length;) {
            const kind = this.world.kind(x, y, z);
            const out = Math.min(nx, ny, nz);
            let hit = kind.opaque;
            if (!hit && kind.outline.length) {
                for (let e = d; e <= out && e <= length && !hit; e += 0.04) {
                    const px = ex + dx * e - x, py = ey + dy * e - y, pz = ez + dz * e - z;
                    hit = kind.outline.some(b => px >= b[0] && px <= b[3] && py >= b[1] && py <= b[4] && pz >= b[2] && pz <= b[5]);
                }
            }
            if (each(x, y, z, kind, hit)) return;
            if (nx <= ny && nx <= nz) { x += sx; d = nx; nx += Math.abs(1 / dx); } else if (ny <= nz) { y += sy; d = ny; ny += Math.abs(1 / dy); } else { z += sz; d = nz; nz += Math.abs(1 / dz); }
        }
    }

    static stops(kind, hit) { return hit && (kind.opaque || kind.boxes.length > 0 || kind.seen.name === 'fire' ? kind.seen.name !== 'glass' : false); }

    _sees(cx, cy, cz, kind, view) {
        const { ex, ey, ez, f, r, u } = view;
        const { wide, tall, range } = this.set;
        const test = (px, py, pz, past) => {
            const tx = px - ex, ty = py - ey, tz = pz - ez;
            const depth = tx * f[0] + ty * f[1] + tz * f[2];
            if (depth <= 0 || Math.abs(tx * r[0] + tz * r[2]) > depth * wide || Math.abs(tx * u[0] + ty * u[1] + tz * u[2]) > depth * tall) return false;
            const length = Math.hypot(tx, ty, tz);
            if (length > range) return false;
            let seen = false;
            this._ray(ex, ey, ez, tx / length, ty / length, tz / length, length + past, (x, y, z, other, hit) => {
                if (x === cx && y === cy && z === cz) { if (!past || hit) seen = true; return seen; }
                return Body.stops(other, hit);
            });
            return seen;
        };
        if (!kind.outline.length || kind.liquid) {
            for (const h of [0, 0.35, -0.35]) if (test(cx + 0.5, cy + 0.5 + h, cz + 0.5, 0)) return true;
            return false;
        }
        const all = kind.outline;
        const lo = [0, 1, 2].map(i => Math.min(...all.map(b => b[i]))), hi = [3, 4, 5].map(i => Math.max(...all.map(b => b[i])));
        const eye = [ex - cx, ey - cy, ez - cz];
        for (let axis = 0; axis < 3; axis++) {
            const near = eye[axis] > hi[axis] ? hi[axis] : eye[axis] < lo[axis] ? lo[axis] : null;
            if (near === null) continue;
            const [a, b] = [(axis + 1) % 3, (axis + 2) % 3];
            for (const s of [0, 0.8, -0.8]) for (const t of [0, 0.8, -0.8]) {
                const p = [0, 0, 0];
                p[axis] = near;
                p[a] = (lo[a] + hi[a]) / 2 + s * (hi[a] - lo[a]) / 2;
                p[b] = (lo[b] + hi[b]) / 2 + t * (hi[b] - lo[b]) / 2;
                if (test(cx + p[0], cy + p[1], cz + p[2], 0.05)) return true;
            }
        }
        return false;
    }

    view() {
        const { pos } = this.player;
        return viewOf(pos.x, pos.y, pos.z, this.yaw, this.pitch);
    }

    _look() {
        const view = this.view();
        const { ex, ey, ez, f, r, u } = view;
        const { wide, tall, range } = this.set;
        const bx = Math.floor(ex), by = Math.floor(ey), bz = Math.floor(ez);
        const types = [], cells = [], ids = new Map();
        const record = (x, y, z, kind) => {
            const key = placeKey(x, y, z);
            const old = this.sent.get(key);
            if (old && old.kind === kind && this.ticks - old.tick < 160) return;
            this.sent.set(key, { kind, tick: this.ticks });
            let id = ids.get(kind);
            if (id === undefined) { ids.set(kind, id = types.length); types.push(kind.seen); }
            cells.push(id, x, y, z);
        };
        const more_side = 0.87 * (1 + wide), more_up = 0.87 * (1 + tall);
        const visit = (i) => {
            const cx = bx + OFF[i * 3], cy = by + OFF[i * 3 + 1], cz = bz + OFF[i * 3 + 2];
            const ox = cx + 0.5 - ex, oy = cy + 0.5 - ey, oz = cz + 0.5 - ez;
            const depth = ox * f[0] + oy * f[1] + oz * f[2] + 0.87;
            if (depth <= 0 || Math.abs(ox * r[0] + oz * r[2]) > depth * wide + more_side || Math.abs(ox * u[0] + oy * u[1] + oz * u[2]) > depth * tall + more_up) return;
            const kind = this.world.kind(cx, cy, cz);
            const old = this.sent.get(placeKey(cx, cy, cz));
            if (old && old.kind === kind && this.ticks - old.tick < 160) return;
            if (!kind.air && this.world.kind(cx, cy + 1, cz).solid && this.world.kind(cx, cy - 1, cz).solid && this.world.kind(cx + 1, cy, cz).solid && this.world.kind(cx - 1, cy, cz).solid && this.world.kind(cx, cy, cz + 1).solid && this.world.kind(cx, cy, cz - 1).solid) return;
            if (this._sees(cx, cy, cz, kind, view)) record(cx, cy, cz, kind);
        };
        for (let n = 0; n < this.set.near; n++) { visit(this.next_near); this.next_near = this.next_near + 1 >= NEAR ? 0 : this.next_near + 1; }
        for (let n = 0; n < this.set.rays; n++) {
            this.next_ray++;
            const a = (this.next_ray * 0.7548776662466927 % 1 * 2 - 1) * wide, b = (this.next_ray * 0.5698402909980532 % 1 * 2 - 1) * tall;
            const dx = f[0] + r[0] * a + u[0] * b, dy = f[1] + u[1] * b, dz = f[2] + r[2] * a + u[2] * b;
            const length = Math.hypot(dx, dy, dz);
            this._ray(ex, ey, ez, dx / length, dy / length, dz / length, Math.min(64, range), (x, y, z, kind, hit) => {
                if (kind.air || kind.liquid || hit) record(x, y, z, kind);
                return Body.stops(kind, hit);
            });
        }
        for (let n = 0; n < this.set.far; n++) { visit(this.next_far); this.next_far = this.next_far + 1 >= ALL ? NEAR : this.next_far + 1; }
        if (cells.length) this.memory.learn({ world: 'sim', dimension: 'overworld', types, cells });
    }

    // ---- as ClientBody ----

    nextState() { return new Promise(resolve => { this.once('state', resolve); }); }
    blocksAt(positions) { return Promise.resolve(positions.map(at => this.memory.get(...at)).filter(Boolean)); }
    aimAt(point) { return this._act(() => { this.aim = { point }; }); }
    aimAlong(yaw, pitch) { return this._act(() => { this.aim = { yaw, pitch }; }); }
    hold(keys) { return this._act(() => { this.keys = keys; }); }
    takeControl() { return Promise.resolve(); }
    releaseControl() { return Promise.resolve(); }
    _act(act) {
        // by the next tick at best, and never before what was asked for earlier
        const due = Math.max(this.last_due, this.ticks + 1 + this.set.late());
        this.last_due = due;
        this.queue.push({ due, act });
        return Promise.resolve();
    }
}

export function viewOf(x, y, z, yaw_degrees, pitch_degrees) {
    const yaw = yaw_degrees * Math.PI / 180, pitch = pitch_degrees * Math.PI / 180;
    return {
        ex: x, ey: y + 1.62, ez: z,
        f: [-Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)],
        r: [-Math.cos(yaw), 0, -Math.sin(yaw)],
        u: [-Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), Math.cos(yaw) * Math.sin(pitch)],
    };
}
