import { SimBody } from './sim_body.js';

const AROUND = 28; // blocks that see-all sends without being asked, as Seen.java
const [DOWN, UP] = [14, 10];
const CELLS_PER_TICK = 5000; // of a region, as Everything.java
const COLUMN = 16;
const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

/** A SimBody with see-all: it knows all that is near, and is told of the rest when it asks. */
export class SeeingBody extends SimBody {
    constructor(world, start) {
        super(world, start);
        this.sees_all = true;
        this.entities = [];
        this.parts = 0; // of regions, that were asked for
        this.has = new Set();
    }

    _learn(from, to) {
        const types = [], cells = [], ids = new Map();
        for (let x = from[0]; x <= to[0]; x++) for (let y = from[1]; y <= to[1]; y++) for (let z = from[2]; z <= to[2]; z++) {
            const { seen } = this.world.kind(x, y, z);
            if (!ids.has(seen)) ids.set(seen, types.push(seen) - 1);
            cells.push(ids.get(seen), x, y, z);
        }
        this.memory.learn({ world: 'sim', dimension: 'overworld', types, cells, entities: this.entities });
    }

    /** All that is around, once in a while: the test would take minutes with that in every tick. */
    _look() {
        const at = ['x', 'y', 'z'].map(axis => Math.floor(this.player.pos[axis]));
        if (this.last && Math.hypot(...at.map((n, i) => n - this.last[i])) < 4) return;
        this.last = at;
        this._learn([at[0] - AROUND, at[1] - DOWN, at[2] - AROUND], [at[0] + AROUND, at[1] + UP, at[2] + AROUND]);
    }

    async learnRegion(from, to, check = () => {}) {
        const [low, high] = [from, to].map(at => at.map(n => Math.floor(n / COLUMN)));
        for (let x = low[0]; x <= high[0]; x++) for (let z = low[2]; z <= high[2]; z++) {
            const missing = [];
            for (let y = low[1]; y <= high[1]; y++) if (!this.has.has([x, y, z].join())) missing.push(y);
            if (!missing.length) continue;
            check();
            this.parts++;
            for (let left = missing.length * COLUMN ** 3; left > 0; left -= CELLS_PER_TICK) await this.nextState();
            for (const y of missing) {
                this.has.add([x, y, z].join());
                this._learn([x, y, z].map(n => n * COLUMN), [x, y, z].map(n => n * COLUMN + COLUMN - 1));
            }
        }
    }

    view(range, only, open) {
        const { x, y, z } = this.state;
        const blocks = {};
        for (const [key, text] of this.world.blocks) {
            const [name] = text.split(' ');
            const at = key.split(',').map(Number);
            const away = Math.hypot(at[0] + 0.5 - x, at[1] + 0.5 - y, at[2] + 0.5 - z);
            if (name === 'air' || away > range || only && !only.includes(name)) continue;
            const found = blocks[name] ??= { count: 0, nearest: [] };
            found.count++;
            if (!open || SIDES.some(side => !this.world.kind(...at.map((n, i) => n + side[i])).opaque)) found.nearest.push(at);
        }
        for (const { nearest } of Object.values(blocks)) nearest.sort((a, b) => Math.hypot(a[0] - x, a[1] - y, a[2] - z) - Math.hypot(b[0] - x, b[1] - y, b[2] - z));
        return Promise.resolve({ blocks, entities: this.entities });
    }
}
