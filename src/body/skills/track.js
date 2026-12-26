import { distance, flatDistance } from './look.js';

// Keeps track of one creature or player by what was seen of them, and never guesses that they are anywhere else.

const SAMPLES = 4; // sightings to tell the speed by. They come every 4 states
const TAG_SAMPLES = 10; // of a name tag, whose distance is only about right
const MOVING = 0.04; // blocks per state. Sneaking is 0.065
const TRAIL_STEP = 0.5;
const MAX_TRAIL = 200;
const IN_AIR = 20; // states. A jump is over sooner
const JUMP = 1.5; // blocks. Who is no higher than that over the ground comes down on it again
const UP_DOWN = 12; // blocks to look for ground above and below
const GLIMPSE = 60; // states out of view, after which one sighting still tells which way they go
const NOTICE = 28; // states before they are here. To stop, and take a step aside, takes most of a second, and one sees them late
const DEEP = 24; // blocks to look for the ground under somebody who is in the air

/** How many states without a sighting mean that they are out of view. */
export const OUT_OF_VIEW = 9;

const LATELY = 10000; // ms since somebody was seen, after which they no longer count
const TAG_SHOWS = 3000; // ms after which a name tag that was not told of again is gone, as when they sneak
const NO_BODY = /^(item|experience_orb|arrow|spectral_arrow|item_frame|glow_item_frame|painting|leash_knot|marker|.*_display)$/;

/** The creatures and people that were seen lately, where they were last. */
export const bodiesNear = (memory) => memory.entities.filter(({ type, seen_at }) => !NO_BODY.test(type) && Date.now() - seen_at < LATELY);

/** The height of the ground that was seen in a column where a body can stand, nearest to y and not further than up_down from it, or null. */
export function groundAt({ get }, x, y, z, up_down = UP_DOWN) {
    [x, y, z] = [x, y + 0.01, z].map(Math.floor);
    const open = (block) => block && block.top === undefined && !block.liquid;
    for (let i = 0; i <= up_down * 2; i++) {
        const feet = y + (i % 2 ? (i + 1) / 2 : -i / 2);
        const ground = get(x, feet - 1, z), own = get(x, feet, z);
        if (ground?.top === 1 && open(own) && open(get(x, feet + 1, z))) return feet;
    }
    return null;
}

/**
 * The columns one can get to on foot by the ground that was seen, stepping up one block and down three: a Map of "x,z" to the y there.
 * @param {{x, z}} around - looks no further than most from there.
 */
export function onFoot(world, from, around, most) {
    const start = [Math.floor(from.x), groundAt(world, from.x, from.y, from.z), Math.floor(from.z)];
    const found = new Map();
    if (start[1] === null) return found;
    found.set(`${start[0]},${start[2]}`, start[1]);
    for (const queue = [start]; queue.length;) {
        const [x, y, z] = queue.pop();
        for (const [nx, nz] of [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]]) {
            const key = `${nx},${nz}`;
            if (found.has(key) || Math.abs(nx - around.x) > most || Math.abs(nz - around.z) > most) continue;
            const ny = groundAt(world, nx, y, nz);
            if (ny === null || ny > y + 1 || ny < y - 3) continue;
            found.set(key, ny);
            queue.push([nx, ny, nz]);
        }
    }
    return found;
}

export class Track {
    /** @param {Object} found - what find() in look.js gave for an entity. */
    constructor({ memory }, { entity, seen, name }) {
        this.memory = memory;
        this.name = name;
        this.player = entity.player;
        this.id = entity.id;
        this.at = entity; // where they were seen last
        this.last = memory.entity(entity.id);
        this.unseen = seen ? 0 : OUT_OF_VIEW; // states since then
        this.untagged = entity.room === undefined ? OUT_OF_VIEW : 0; // states since only their name tag was on the screen
        this.samples = [];
        this.trail = [];
        this.states = 0;
        this.grounded_at = 0;
        this.velocity = { x: 0, z: 0 }; // per state
        this.ground = pointOf(this._under(entity) ?? entity);
    }

    get in_view() {
        return this.unseen < OUT_OF_VIEW;
    }

    /** Whether one knows where they are now: they are in view, or their name tag is, which shows through walls. */
    get found() {
        return this.in_view || this.untagged < OUT_OF_VIEW;
    }

    _owns(tag) {
        return this.player === undefined ? tag.id === this.id : tag.player === this.player;
    }

    /** The point over their head where the name tag is, or undefined when none was shown lately, as always with see-all. */
    get tag_at() {
        if (!this.memory.tags?.some(tag => this._owns(tag) && Date.now() - tag.seen_at < TAG_SHOWS)) return undefined;
        const { x, y, z, height = 1.8 } = this.at;
        return { x, y: y + height + 0.5, z };
    }

    get speed() {
        return Math.hypot(this.velocity.x, this.velocity.z);
    }

    get moving() {
        return this.speed > MOVING;
    }

    /** To be called once in every state. */
    update() {
        this.states++;
        this.untagged++;
        const seen = this._lookUp();
        if (!seen || seen === this.last) {
            this.unseen++;
            if (!this.in_view) this._updateByTag();
            return;
        }
        // after a while out of view the way in between is not known
        const before = !this.in_view && this.unseen < GLIMPSE ? { x: this.at.x, z: this.at.z, state: this.states - this.unseen - 1 } : null;
        if (!this.in_view) this.samples = [];
        this.last = this.at = seen;
        this.id = seen.id;
        this.unseen = 0;
        this.samples.push({ x: seen.x, z: seen.z, state: this.states });
        if (this.samples.length > SAMPLES) this.samples.shift();
        // Who turns round is noticed by the second sighting. By the mean of all it took twice as long, and one was walked into
        if (this._turned()) this.samples = this.samples.slice(-3);
        // seen for a moment only, they would else be taken to stand there
        const first = this.samples.length === 1 && before || this.samples[0];
        const took = this.states - first.state;
        this.velocity = took ? { x: (seen.x - first.x) / took, z: (seen.z - first.z) / took } : { x: 0, z: 0 };
        this._keepTrail();
    }

    /** Out of view themselves: where their name tag is. That tells no way they took, only about where they are. */
    _updateByTag() {
        const { memory } = this;
        const tag = memory.tags?.findLast(tag => !tag.seen && this._owns(tag));
        if (!tag || tag === this.tag || !(tag.seen_at > (this.last?.seen_at ?? 0))) return;
        if (!this.found) this.samples = [];
        this.tag = this.at = tag;
        this.id = tag.id;
        this.untagged = 0;
        this.trail = [];
        this.samples = [...this.samples, { x: tag.x, z: tag.z, state: this.states }].slice(-TAG_SAMPLES);
        const [first] = this.samples;
        const took = this.states - first.state;
        this.velocity = took ? { x: (tag.x - first.x) / took, z: (tag.z - first.z) / took } : this.velocity;
        // the ground over a cave is not theirs, though it may be the only one that was seen there
        const get = (...at) => memory.get(...at);
        const y = groundAt({ get }, tag.x, tag.y, tag.z, Math.ceil(tag.room) + 1);
        const air = (up) => { const block = get(Math.floor(tag.x), Math.floor(tag.y) + up, Math.floor(tag.z)); return block && block.top === undefined; };
        const falls = y === null && air(0) && air(-1);
        this.ground = pointOf(falls && this._under(tag) || { ...tag, y: y ?? tag.y });
    }

    /** Whether the last two steps both went against the ones before. */
    _turned() {
        if (this.samples.length < 4) return false;
        const [first, second, third] = this.samples.slice(1).map(({ x, z }, i) => ({ x: x - this.samples[i].x, z: z - this.samples[i].z }));
        return [second, third].every(step => step.x * first.x + step.z * first.z < 0);
    }

    _lookUp() {
        const own = this.memory.entity(this.id);
        if (this.player === undefined) return own;
        // who comes back into the world has another id
        return this.memory.entities.findLast(entity => entity.player === this.player) ?? own;
    }

    _keepTrail() {
        const { at } = this;
        if (this._stands(at)) {
            this.ground = pointOf(at);
            this.grounded_at = this.states;
        } else {
            // who runs and jumps is hardly ever seen on the ground. Without the ground under them their way ended where they began to
            const under = this._under(at);
            const jumps = under && at.y - under.y <= JUMP && !under.liquid;
            if (!jumps && this.states - this.grounded_at <= IN_AIR) return;
            if (!under) { // flies, or stands on something that was not seen. The way they walked before leads nowhere now
                this.trail = [];
                return;
            }
            this.ground = pointOf(under);
        }
        const last = this.trail.at(-1);
        if (last && distance(last, this.ground) < TRAIL_STEP) return;
        this.trail.push(this.ground);
        if (this.trail.length > MAX_TRAIL) this.trail.shift();
    }

    /** Whether they are on the ground, in water or on a ladder there. */
    _stands({ x, y, z }) {
        const cell = (dy) => this.memory.get(Math.floor(x), Math.floor(y + 0.01) + dy, Math.floor(z));
        const own = cell(0), under = cell(-1);
        if (own?.liquid || own?.climbable) return true;
        const height = y - Math.floor(y + 0.01);
        if (own?.top !== undefined && Math.abs(own.top - height) < 0.1) return true;
        if (Math.abs(height) > 0.05) return false;
        return !under || under.top !== undefined; // unseen ground is most likely there when they are level with it
    }

    /** The ground that was seen under a point, or null. */
    _under({ x, y, z }) {
        for (let level = Math.floor(y + 0.01), left = DEEP; left > 0; level--, left--) {
            const block = this.memory.get(Math.floor(x), level, Math.floor(z));
            if (block?.liquid) return { x, y: level, z, liquid: true };
            if (block?.top !== undefined && level + block.top <= y + 0.1) return { x, y: level + block.top, z };
        }
        return null;
    }

    /** The last point of their way that is so far from where they are now, or null. */
    behind(away) {
        return this.trail.findLast(point => distance(point, this.ground) >= away) ?? null;
    }

    /** Whether they were getting nearer to a point when they were seen last, also if they will pass beside it. */
    nears(point, within) {
        const off = { x: point.x - this.at.x, z: point.z - this.at.z }, away = Math.hypot(off.x, off.z);
        return this.moving && away < within && off.x * this.velocity.x + off.z * this.velocity.z > away * this.speed * 0.7;
    }

    /**
     * Whether they walk at a point and will be there soon: {along: their direction, side: how far it is off their line, to the left
     * when above 0}, or null.
     * @param {number} [near] - blocks from it that count as soon. By itself that goes by how fast they are.
     */
    comesAt(point, near = Math.max(3.5, this.speed * NOTICE), wide = 0.9) {
        if (!this.in_view || !this.moving || flatDistance(point, this.at) > near || Math.abs(point.y - this.at.y) > 1.9) return null;
        const along = { x: this.velocity.x / this.speed, z: this.velocity.z / this.speed };
        const off = { x: point.x - this.at.x, z: point.z - this.at.z };
        const side = off.x * along.z - off.z * along.x;
        return off.x * along.x + off.z * along.z > 0 && Math.abs(side) < wide ? { along, side } : null;
    }
}

const pointOf = ({ x, y, z }) => ({ x, y, z });
