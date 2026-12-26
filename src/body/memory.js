import { EventEmitter } from 'events';

// Everything here was in view at some time, because the mod sends nothing else. It may have changed since.

const SIZE = 16; // blocks along a side of a section, the piece of world that is kept or dropped as a whole
const CELLS = SIZE ** 3;
const MAX_SECTIONS = 1500; // 48 MB, or a walk of some 5 km over open ground
const MAX_ENTITIES = 300;
const ENTITY_MS = 10 * 60 * 1000; // a creature seen longer ago than this can be anywhere
const TAG_OVER = 0.5; // blocks from the top of a body to its name tag
const TALL = { player: 1.8, other: 1 }; // blocks, of a body that was not seen
const ROUNDED = 1.05; // how far off the distance of a tag is at most. The mod gives it as a person can judge it
const TAG_MS = 3000; // after this long without its tag, where somebody was says nothing about how far off they are now
const CHANGED_MS = 5 * 60 * 1000; // how long it is known where something changed
const FAR = 2 ** 21;
const BEHIND = { north: [0, 0, 1], south: [0, 0, -1], west: [1, 0, 0], east: [-1, 0, 0] }; // a ladder, by where it faces

const cellOf = (x, y, z) => ((y & 15) << 8) | ((z & 15) << 4) | (x & 15);
const sectionOf = (x, y, z) => (((x >> 4) + FAR) * 2 ** 22 + (z >> 4) + FAR) * 256 + (y >> 4) + 128;

const placeOf = (section, cell) => [section.x * SIZE + (cell & 15), section.y * SIZE + (cell >> 8), section.z * SIZE + ((cell >> 4) & 15)];
/** How far the nearest corner of a section is. */
const nearestPart = (section, from) => Math.hypot(...['x', 'y', 'z'].map(axis => Math.max(section[axis] * SIZE - from[axis], 0, from[axis] - (section[axis] + 1) * SIZE)));

/** What was seen in one dimension of one world. */
class Place {
    constructor() {
        this.sections = new Map(); // by sectionOf: {x, y, z, types, times, kinds, last}
        this.entities = new Map(); // by id
        this.tags = new Map(); // by the id of whose it is
        this.changes = new Map(); // when a block was seen to be another one than before, by place
        this.found = null; // the section looked in last, since the next question is mostly about the same one
        this.found_key = null;
    }

    section(key) {
        if (key !== this.found_key) {
            this.found = this.sections.get(key);
            this.found_key = key;
        }
        return this.found;
    }
}

/**
 * What the player has seen of the worlds it was in, each dimension by itself. It holds the newest look at each block, and
 * lets go of the parts not looked at for longest when it is full.
 *
 * Emits 'changed' with a list of [x, y, z] whose block is another one than was remembered. A block seen for the first time
 * is not in it. Emits 'seen' with all that is told of the place the player is in, as learn() gets it, at the moment it is seen.
 */
export class WorldMemory extends EventEmitter {
    constructor({ max_sections = MAX_SECTIONS } = {}) {
        super();
        this.setMaxListeners(50);
        this.max_sections = max_sections;
        this.places = new Map();
        this.kinds = [null]; // each kind of block once. A cell holds its number here, 0 for never seen
        this.kind_ids = new Map();
        this.began = Date.now();
        this.count = 0; // sections in all places
        this.place = new Place(); // where the player is
        this.place_name = null;
        this.back_at = 0; // since when the player is here without a break: what was seen before that may be gone
        this.learned = 0; // goes up with every block that is new or another than before
    }

    static nameOf(world, dimension) {
        return JSON.stringify([world, dimension]);
    }

    _placeOf(name) {
        if (!this.places.has(name)) this.places.set(name, new Place());
        return this.places.get(name);
    }

    /** The player is in this dimension of this world now. */
    enter(world, dimension) {
        const name = WorldMemory.nameOf(world, dimension);
        if (name === this.place_name) return;
        this.place_name = name;
        this.place = this._placeOf(name);
        this.back_at = Date.now();
        this.place.entities.clear(); // a server hands out their ids anew
        this.place.tags.clear();
    }

    _kind(block) {
        const { x, y, z, ...kind } = block;
        const text = JSON.stringify(kind);
        let id = this.kind_ids.get(text);
        if (id === undefined) {
            id = this.kinds.push(Object.freeze(kind)) - 1;
            this.kind_ids.set(text, id);
        }
        return id;
    }

    /** Takes in what the mod saw: {world, dimension, types, cells: [type, x, y, z, ...], entities, tags, eye}. */
    learn({ world, dimension, types, cells, entities, tags, eye }) {
        const place = this._placeOf(WorldMemory.nameOf(world, dimension));
        const now = Date.now();
        const ids = types.map(type => this._kind(type));
        const changed = [];
        for (let i = 0; i < cells.length; i += 4) {
            const [x, y, z] = [cells[i + 1], cells[i + 2], cells[i + 3]];
            if (this._put(place, ids[cells[i]], x, y, z, now)) {
                changed.push([x, y, z]);
                place.changes.delete(`${x},${y},${z}`); // to the end: the first are the oldest
                place.changes.set(`${x},${y},${z}`, now);
            }
            const kind = types[cells[i]];
            const holds = kind.name === 'ladder' ? BEHIND[kind.facing] : kind.half === 'lower' && kind.name.endsWith('_door') ? [0, -1, 0] : null;
            if (holds) this._forgetPassable(place, x + holds[0], y + holds[1], z + holds[2], now);
        }
        for (const entity of entities ?? []) {
            place.entities.delete(entity.id); // to the end: the first are the ones seen longest ago
            place.entities.set(entity.id, { ...entity, seen_at: now });
        }
        for (const tag of tags ?? []) this._learnTag(place, tag, eye, now);
        for (const list of [place.entities, place.tags]) {
            for (const [id, { seen_at }] of list) {
                if (list.size <= MAX_ENTITIES && now - seen_at < ENTITY_MS) break;
                list.delete(id);
            }
        }
        for (const [at, time] of place.changes) {
            if (now - time < CHANGED_MS) break;
            place.changes.delete(at);
        }
        if (this.count > this.max_sections) this._shrink();
        if (place === this.place) this.emit('seen', { types, cells, entities });
        if (changed.length && place === this.place) this.emit('changed', changed);
    }

    /**
     * A name tag on the screen. Of one that is seen without its owner the direction is exact and the distance is rounded, so where they
     * are is the point on that line nearest to where they were: walking, one comes to know it better, and it does not jump.
     */
    _learnTag(place, tag, eye, now) {
        const body = place.entities.get(tag.id);
        const height = body?.height ?? TALL[tag.player === undefined ? 'other' : 'player'];
        let { x, y, z } = tag;
        let room = 0;
        if (!tag.seen) {
            const before = place.tags.get(tag.id);
            const [dx, dy, dz] = [x - eye[0], y - eye[1], z - eye[2]];
            const away = Math.hypot(dx, dy, dz) || 1;
            let on = 1;
            if (now - (before?.seen_at ?? 0) < TAG_MS) {
                const guess = ((before.x - eye[0]) * dx + (before.tag_y - eye[1]) * dy + (before.z - eye[2]) * dz) / away ** 2;
                on = Math.min(Math.max(guess, 1 / ROUNDED), ROUNDED);
            }
            [x, y, z] = [eye[0] + dx * on, eye[1] + dy * on, eye[2] + dz * on];
            room = away * (ROUNDED - 1);
        }
        place.tags.delete(tag.id);
        place.tags.set(tag.id, { ...tag, type: tag.type ?? body?.type, x, y: y - TAG_OVER - height, z, tag_y: y, height, room, seen_at: now });
    }

    /** @returns {boolean} whether another block was remembered there. */
    _put(place, id, x, y, z, now) {
        const key = sectionOf(x, y, z);
        let section = place.section(key);
        if (!section) {
            section = { x: x >> 4, y: y >> 4, z: z >> 4, types: new Uint16Array(CELLS), times: new Uint32Array(CELLS), kinds: new Set(), last: 0 };
            place.sections.set(key, section);
            place.found = section;
            this.count++;
        }
        const cell = cellOf(x, y, z);
        const before = section.types[cell];
        section.types[cell] = id;
        section.times[cell] = now - this.began;
        section.kinds.add(id);
        section.last = now;
        if (before !== id) this.learned++;
        return before !== 0 && before !== id;
    }

    /**
     * Something hangs or stands on this block, and hides it. Air that was seen there is no longer true: the block came
     * since. It becomes one that was never seen, not a guess at what it is.
     */
    _forgetPassable(place, x, y, z, now) {
        const section = place.section(sectionOf(x, y, z));
        const cell = cellOf(x, y, z);
        if (!section?.types[cell] || section.times[cell] >= now - this.began || this.kinds[section.types[cell]].top !== undefined) return;
        section.types[cell] = 0;
        this.learned++;
    }

    /** Drops a tenth, those not looked at for longest, wherever they are. */
    _shrink() {
        const all = [];
        for (const place of this.places.values()) {
            for (const [key, section] of place.sections) all.push({ place, key, last: section.last });
        }
        all.sort((a, b) => a.last - b.last);
        for (const { place, key } of all.slice(0, all.length - Math.floor(this.max_sections * 0.9))) {
            place.sections.delete(key);
            place.found = place.found_key = null;
            this.count--;
        }
        for (const [name, place] of this.places) if (!place.sections.size && place !== this.place) this.places.delete(name);
    }

    /** The block as it was last seen, with seen_at in ms, or undefined when it never was. */
    get(x, y, z) {
        const section = this.place.section(sectionOf(x, y, z));
        if (!section) return undefined;
        const cell = cellOf(x, y, z);
        const id = section.types[cell];
        return id === 0 ? undefined : { x, y, z, ...this.kinds[id], seen_at: this.began + section.times[cell] };
    }

    /**
     * What is remembered of a box, a number for each block, with x going fastest, then z, then y.
     * @param {{x, y, z}} low - its corner
     * @param {function(Object): number} of - gives the number for a kind of block
     * @param {number} unseen - the number for what was never seen
     */
    box(low, { width, height, length }, of, unseen) {
        const numbers = this.kinds.map(kind => kind ? of(kind) : unseen), cells = new Uint8Array(width * height * length).fill(unseen);
        for (const { x, y, z, types } of this.place.sections.values()) {
            const [x1, y1, z1] = [x * SIZE - low.x, y * SIZE - low.y, z * SIZE - low.z];
            if (x1 <= -SIZE || y1 <= -SIZE || z1 <= -SIZE || x1 >= width || y1 >= height || z1 >= length) continue;
            for (let j = Math.max(0, -y1); j < SIZE && y1 + j < height; j++) for (let k = Math.max(0, -z1); k < SIZE && z1 + k < length; k++) {
                const row = ((y1 + j) * length + z1 + k) * width + x1;
                for (let i = Math.max(0, -x1); i < SIZE && x1 + i < width; i++) cells[row + i] = numbers[types[j << 8 | k << 4 | i]];
            }
        }
        return cells;
    }

    /** Whether a block within so many of a place was seen to change at this time or later, in the last minutes. */
    changedNear([x, y, z], range, since) {
        for (let dx = -range; dx <= range; dx++) for (let dy = -range; dy <= range; dy++) for (let dz = -range; dz <= range; dz++)
            if (this.place.changes.get(`${x + dx},${y + dy},${z + dz}`) >= since) return true;
        return false;
    }

    /** The types of block seen so far. */
    get names() {
        return [...new Set(this.kinds.flatMap(kind => kind ? [kind.name] : []))];
    }

    /** The nearest remembered block of a type to a point, or undefined. allowed: gets [x, y, z], and says whether that one will do. */
    nearest(name, from, range = Infinity, allowed = () => true) {
        const ids = new Set(this.kinds.flatMap((kind, id) => kind?.name === name ? [id] : []));
        let best, best_distance = range;
        for (const section of ids.size ? this.place.sections.values() : []) {
            if (![...section.kinds].some(id => ids.has(id))) continue;
            if (nearestPart(section, from) > best_distance) continue;
            for (let cell = 0; cell < CELLS; cell++) {
                if (!ids.has(section.types[cell])) continue;
                const [x, y, z] = placeOf(section, cell);
                const distance = Math.hypot(x + 0.5 - from.x, y + 0.5 - from.y, z + 0.5 - from.z);
                if (distance <= best_distance && allowed([x, y, z])) [best, best_distance] = [[x, y, z], distance];
            }
        }
        return best && this.get(...best);
    }

    /** All remembered blocks of some types within a range of a point, the nearest first. */
    all(names, from, range, allowed = () => true) {
        const ids = new Set(this.kinds.flatMap((kind, id) => names.includes(kind?.name) ? [id] : []));
        const found = [];
        for (const section of ids.size ? this.place.sections.values() : []) {
            if (nearestPart(section, from) > range || ![...section.kinds].some(id => ids.has(id))) continue;
            for (let cell = 0; cell < CELLS; cell++) {
                if (!ids.has(section.types[cell])) continue;
                const [x, y, z] = placeOf(section, cell);
                const distance = Math.hypot(x + 0.5 - from.x, y + 0.5 - from.y, z + 0.5 - from.z);
                if (distance <= range && allowed([x, y, z])) found.push({ x, y, z, name: this.kinds[section.types[cell]].name, distance });
            }
        }
        return found.sort((a, b) => a.distance - b.distance);
    }

    /** Whether anything further from a point than this, air too, was seen in the last so many ms. */
    sawBeyond(from, distance, ms) {
        const since = Date.now() - ms;
        for (const section of this.place.sections.values()) {
            const corner = Math.hypot(...['x', 'y', 'z'].map(axis => Math.max(Math.abs(section[axis] * SIZE - from[axis]), Math.abs((section[axis] + 1) * SIZE - from[axis]))));
            if (section.last < since || corner <= distance) continue;
            for (let cell = 0; cell < CELLS; cell++) {
                if (!section.types[cell] || section.times[cell] < since - this.began) continue;
                const [x, y, z] = placeOf(section, cell);
                if (Math.hypot(x + 0.5 - from.x, y + 0.5 - from.y, z + 0.5 - from.z) > distance) return true;
            }
        }
        return false;
    }

    /** The entities seen lately, where each was last, with seen_at. The one seen last comes last. */
    get entities() {
        return [...this.place.entities.values()];
    }

    entity(id) {
        return this.place.entities.get(id);
    }

    /**
     * The name tags that were on the screen lately, as {id, text, player, type, x, y, z, tag_y, height, room, seen, behind, seen_at}. x, y and z
     * are the feet of whose it is, as well as one can tell: room is how many blocks off that can be. seen: they are seen themselves, and
     * are among the entities then. behind: something is between it and the eye. The text is written by others, and says nothing about who
     * somebody is: that is player, the name of the account.
     */
    get tags() {
        return [...this.place.tags.values()];
    }

    /** Where somebody was last known to be: as entity() gives it, or from tags when only their name tag was seen since. */
    whereabouts(id) {
        const body = this.entity(id), tag = this.place.tags.get(id);
        return tag && !tag.seen && !(body?.seen_at >= tag.seen_at) ? tag : body;
    }

    /** Forgets an entity that was looked for where it was, and is not there. */
    forgetEntity(id) {
        this.place.entities.delete(id);
    }
}
