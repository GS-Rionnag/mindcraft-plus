import { createHash, randomBytes } from 'crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';

const MOST = 20000; // the oldest are let go of
const MOST_SEEN = 60000;
const NEAR = 3; // blocks. Beside a place is as good as the place
const PLACE = /(?<![\d.])(-?\d+), ?(-?\d+), ?(-?\d+)(?!\.?\d)/g; // whole numbers: where the player stands is told with decimals, and is no secret
const ENTITY = /\b(?:id|entity) (\d+)/g;
const SEEN = '~'; // in front of the hash of a place that sight knows. No hash has it in it

/** Every position within NEAR blocks of a place. */
function* around([x, y, z]) {
    for (let dx = -NEAR; dx <= NEAR; dx++) for (let dy = -NEAR; dy <= NEAR; dy++) for (let dz = -NEAR; dz <= NEAR; dz++) yield [x + dx, y + dy, z + dz];
}

const isPlace = (value) => Array.isArray(value) && value.length === 3 && value.every(n => typeof n === 'number');

/** The places in the params of a task, as texts. */
function placesIn(params) {
    if (!params || typeof params !== 'object') return [];
    return isPlace(params) ? [params.join(), params.map(Math.floor).join()] : Object.values(params).flatMap(placesIn);
}

/**
 * The places and creatures that outside agents were told of in see-all. An agent remembers what it was told after the owner
 * has switched back, so in sight it is refused what it can only have from there.
 *
 * That is not all it was told. See-all also lists what was in sight before, such as the owner's base, and repeats the places
 * an agent was given by its owner. Those are left out. Such a place stays allowed when see-all tells of the ground beside it
 * later, as a view after getting there always does. One that was named after something near it was told may come from that,
 * and does not. What sight knows of the blocks near a place is noted beside it, because the memory of sight is empty after a
 * restart and this is not. An old look counts only while the same block is there: sight saw air where a chest was put since,
 * and knows nothing of the chest.
 *
 * In the file they are hashes, so that it cannot be read as a list of what see-all found. Who tries every place around the
 * player could still work them out: it guards against reading it by chance, and no more.
 */
export class ToldPlaces {
    /** @param {string | null} file - nothing is kept without one. */
    constructor(file = null) {
        this.file = file;
        this.told = new Set();
        this.seen = new Set();
        this.changed = new Map(); // when it was told that a place is not as sight saw it, by hash
        try {
            const [salt, ...hashes] = file ? readFileSync(file, 'utf8').split('\n').filter(line => line) : [];
            this.salt = salt;
            this.told = new Set(hashes.filter(hash => !hash.startsWith(SEEN)).slice(-MOST));
            this.seen = new Set(hashes.filter(hash => hash.startsWith(SEEN)).slice(-MOST_SEEN));
        } catch (err) {
            if (err.code !== 'ENOENT') console.error('Could not read what outside agents know from see-all:', err.message);
        }
        this.on_file = this.salt !== undefined;
        this.salt ??= randomBytes(16).toString('hex');
    }

    get any() {
        return this.told.size > 0;
    }

    _hash(where, what) {
        return createHash('sha256').update(JSON.stringify([this.salt, where, what])).digest('base64').slice(0, 16);
    }

    _seenHash(where, at) {
        return SEEN + this._hash(where, `seen ${at.join()}`);
    }

    /**
     * Takes in what an agent was told in see-all.
     * @param {Array} where - the world and dimension.
     * @param {Object[]} own - params of tasks: the places in them came from the agent and not from see-all.
     * @param {WorldMemory | null} sight - what was seen there in sight.
     * @param {WorldMemory | null} now - what see-all knows of it.
     */
    learn(where, text, { own = [], sight = null, now = null } = {}) {
        const known = new Set(own.flatMap(placesIn));
        this._note([], [...known].map(text => text.split(',').map(Number))
            .filter(at => at.every(Number.isInteger) && !this._nearTold(where, at)).map(at => this._seenHash(where, at)));
        const places = new Map([...text.matchAll(PLACE)].map(([, ...at]) => at.map(Number)).map(at => [at.join(), at]));
        const differs = (at) => {
            const is = now?.get(...at);
            return !!is && is.name !== sight.get(...at).name;
        };
        const knows = (at) => !!sight?.get(...at) && !differs(at);
        const secret = [...places.values()].filter(at => !known.has(at.join()) && !knows(at));
        for (const at of secret) if (sight?.get(...at)) this._change(where, at);
        const entities = [...text.matchAll(ENTITY)].map(([, id]) => id).filter(id => !sight?.entity(Number(id)));
        const seen = new Map(); // of the blocks around, once each
        for (const at of sight ? secret : []) for (const beside of around(at)) if (knows(beside)) seen.set(beside.join(), beside);
        this._note([...secret.map(at => this._hash(where, at.join())), ...entities.map(id => this._hash(where, `entity ${id}`))],
            [...seen.values()].map(at => this._seenHash(where, at)));
    }

    _nearTold(where, at) {
        return [...around(at)].some(beside => this.told.has(this._hash(where, beside.join())));
    }

    /** What sight saw at a place holds no more. */
    _change(where, at) {
        this.changed.set(this._hash(where, at.join()), Date.now());
        if (this.seen.delete(this._seenHash(where, at))) this.on_file = false; // it has to go from the file too
    }

    _note(told, seen) {
        const fresh = [];
        let full = !this.on_file;
        for (const [set, hashes, most] of [[this.told, told, MOST], [this.seen, seen, MOST_SEEN]]) {
            for (const hash of hashes) {
                if (set.has(hash)) continue;
                set.add(hash);
                fresh.push(hash);
            }
            if (set.size <= most) continue;
            full = true;
            for (const hash of [...set].slice(0, set.size - Math.floor(most * 0.9))) set.delete(hash);
        }
        if (!this.file || !fresh.length && !full || !this.any) return;
        try {
            if (full) {
                mkdirSync(path.dirname(this.file), { recursive: true });
                writeFileSync(this.file, [this.salt, ...this.told, ...this.seen].join('\n') + '\n');
                this.on_file = true;
            } else {
                appendFileSync(this.file, fresh.join('\n') + '\n');
            }
        } catch (err) {
            console.error('Could not write down what outside agents know from see-all:', err.message);
        }
    }

    /** Whether params name a place or creature of see-all that was not seen in sight. memory: what was. */
    names(where, params, memory) {
        if (!this.any || !params || typeof params !== 'object') return false;
        if (isPlace(params)) return this._isPlace(where, params.map(Math.floor), memory);
        return Object.entries(params).some(([name, value]) => name === 'entity_id'
            ? this.told.has(this._hash(where, `entity ${value}`)) && !memory.entity(value)
            : this.names(where, value, memory));
    }

    _isPlace(where, at, memory) {
        const told_at = this.changed.get(this._hash(where, at.join())) ?? -Infinity;
        const look = memory.get(...at);
        const in_sight = !!look && !(look.seen_at <= told_at);
        const seen = this._seenHash(where, at);
        if (this.seen.has(seen)) return false;
        for (const beside of around(at)) {
            if (!this.told.has(this._hash(where, beside.join()))) continue;
            if (in_sight) this._note([], [seen]); // it was seen since, which holds after a restart too
            return !in_sight;
        }
        return false;
    }
}
