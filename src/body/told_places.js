import { createHash, randomBytes } from 'crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';

const MOST = 20000; // the oldest are let go of
const NEAR = 3; // blocks. Beside a place is as good as the place
const PLACE = /(?<![\d.])(-?\d+), ?(-?\d+), ?(-?\d+)(?!\.?\d)/g; // whole numbers: where the player stands is told with decimals, and is no secret
const ENTITY = /\b(?:id|entity) (\d+)/g;

/**
 * The places and creatures that outside agents were told of in see-all. An agent remembers what it was told after the owner
 * has switched back, so in sight it is refused what it can only have from there.
 *
 * In the file they are hashes, so that it cannot be read as a list of what see-all found. Who tries every place around the
 * player could still work them out: it guards against reading it by chance, and no more.
 */
export class ToldPlaces {
    /** @param {string | null} file - nothing is kept without one. */
    constructor(file = null) {
        this.file = file;
        this.told = new Set();
        try {
            const [salt, ...told] = file ? readFileSync(file, 'utf8').split('\n').filter(line => line) : [];
            this.salt = salt;
            this.told = new Set(told.slice(-MOST));
        } catch (err) {
            if (err.code !== 'ENOENT') console.error('Could not read what outside agents know from see-all:', err.message);
        }
        this.salt ??= randomBytes(16).toString('hex');
    }

    get any() {
        return this.told.size > 0;
    }

    _hash(where, what) {
        return createHash('sha256').update(JSON.stringify([this.salt, where, what])).digest('base64').slice(0, 16);
    }

    /** Takes in what an agent was told, or itself asked for, in see-all. where: the world and dimension. */
    learn(where, text) {
        const found = [...text.matchAll(PLACE)].map(([, ...at]) => at.map(Number).join());
        found.push(...[...text.matchAll(ENTITY)].map(([, id]) => `entity ${id}`));
        const fresh = [...new Set(found.map(what => this._hash(where, what)))].filter(hash => !this.told.has(hash));
        if (!fresh.length) return;
        const first = !this.told.size;
        fresh.forEach(hash => this.told.add(hash));
        const full = this.told.size > MOST;
        if (full) this.told = new Set([...this.told].slice(-Math.floor(MOST * 0.9)));
        if (!this.file) return;
        try {
            if (first || full) {
                mkdirSync(path.dirname(this.file), { recursive: true });
                writeFileSync(this.file, [this.salt, ...this.told].join('\n') + '\n');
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
        if (Array.isArray(params) && params.length === 3 && params.every(n => typeof n === 'number')) return this._isPlace(where, params.map(Math.floor), memory);
        return Object.entries(params).some(([name, value]) => name === 'entity_id'
            ? this.told.has(this._hash(where, `entity ${value}`)) && !memory.entity(value)
            : this.names(where, value, memory));
    }

    _isPlace(where, [x, y, z], memory) {
        if (memory.get(x, y, z)) return false;
        for (let dx = -NEAR; dx <= NEAR; dx++) for (let dy = -NEAR; dy <= NEAR; dy++) for (let dz = -NEAR; dz <= NEAR; dz++) {
            if (this.told.has(this._hash(where, [x + dx, y + dy, z + dz].join()))) return true;
        }
        return false;
    }
}
