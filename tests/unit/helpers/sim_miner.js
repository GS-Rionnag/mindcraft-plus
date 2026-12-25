import { SimBody } from './sim_body.js';

// A SimBody that can dig, with blocks that drop items. The items fall, lie about and are picked up as in the game.

const DROPS = { grass_block: 'dirt', stone: 'cobblestone' };
const FACES = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
const ACROSS = [0, 0.35, -0.35, 0.7, -0.7];
const REACH = 4.4;

export class SimMiner extends SimBody {
    /** @param {function(): number} random - where drops jump to. */
    constructor(world, start, random = Math.random) {
        super(world, start);
        this.random = random;
        this.items = {};
        this.lying = [];
        this.broken = [];
        this.next_id = 1;
        this.turned = 0;
    }

    _state() {
        return { ...super._state(), gamemode: 'survival' };
    }

    tick() {
        if (!this.lying) return super.tick(); // SimBody begins while it is being made
        const before = [this.yaw, this.pitch];
        super.tick();
        this.turned += Math.hypot((this.yaw - before[0]) * Math.cos(this.pitch * Math.PI / 180), this.pitch - before[1]);
        this._dig();
        this._items();
    }

    _dig() {
        const block = this.state.target?.block;
        const on = this.only ?? block;
        if (!this.has_control || !this.keys.includes('attack') || !block || block.join() !== on.join()) {
            this.progress = 0;
            return;
        }
        const { name } = this.state.target;
        this.progress = (this.progress ?? 0) + 1;
        if (this.progress < this._ticks(name)) return;
        this.progress = 0;
        this.broken.push([...block, name].join());
        this.world.set(...block, 'air');
        if (/_leaves$/.test(name)) return;
        const [x, y, z] = block;
        const off = () => 0.5 + (this.random() - 0.5) * 0.5;
        this.lying.push({ id: this.next_id++, type: 'item', item: DROPS[name] ?? name, x: x + off(), y: y + 0.3, z: z + off(), height: 0.25,
            speed: [(this.random() - 0.5) * 0.2, 0.2, (this.random() - 0.5) * 0.2], age: 0 });
    }

    _ticks(name) {
        return /_leaves$/.test(name) ? 6 : /_log$/.test(name) ? 60 : 18;
    }

    _items() {
        const { x, y, z } = this.player.pos;
        const solid = (at) => this.world.kind(...at.map(Math.floor)).boxes.length > 0;
        for (const item of [...this.lying]) {
            item.age++;
            item.speed[1] -= 0.04;
            for (const [axis, name] of [[0, 'x'], [2, 'z'], [1, 'y']]) {
                const to = { ...item, [name]: item[name] + item.speed[axis] };
                if (solid([to.x, to.y, to.z])) {
                    if (axis === 1) item.y = item.speed[1] < 0 ? Math.floor(to.y) + 1 : item.y;
                    item.speed[axis] = 0;
                } else item[name] = to[name];
            }
            item.speed = item.speed.map((v, axis) => v * (axis === 1 || item.speed[1] !== 0 ? 0.98 : 0.6));
            if (item.age > 10 && Math.abs(item.x - x) < 1.4 && Math.abs(item.z - z) < 1.4 && item.y < y + 2.3 && item.y + 0.25 > y - 0.5) {
                this.lying.splice(this.lying.indexOf(item), 1);
                this.items[item.item] = (this.items[item.item] ?? 0) + 1;
            }
        }
        const entities = this.lying.filter(item => this._shows([item.x, item.y + 0.12, item.z])).map(({ speed, age, ...item }) => item);
        if (entities.length) this.memory.learn({ world: 'sim', dimension: 'overworld', types: [], cells: [], entities });
    }

    _to(point) {
        const { pos } = this.player;
        const to = [point[0] - pos.x, point[1] - pos.y - 1.62, point[2] - pos.z];
        const length = Math.hypot(...to);
        return { way: to.map(v => v / length), length };
    }

    _inView(way) {
        const ahead = this._forward();
        return way[0] * ahead[0] + way[1] * ahead[1] + way[2] * ahead[2] > 0.8;
    }

    /** Whether nothing is in front of a point in view. */
    _shows(point) {
        const { way, length } = this._to(point);
        if (!this._inView(way)) return false;
        let free = true;
        this._ray(way, length - 0.05, (cell, kind, hit) => {
            if (hit) free = false;
            return hit;
        });
        return free;
    }

    /** Whether any side of a block, or the middle of what has none, is in view now. */
    _visible(at) {
        const middle = at.map(v => v + 0.5);
        if (!this.world.kind(...at).boxes.length) return this._shows(middle);
        return FACES.some(face => [0, 0.35, -0.35].some(off => this._shows(middle.map((v, i) => v + face[i] * 0.51 + (face[i] ? 0 : off)))));
    }

    // ---- as ClientBody ----

    /** Only what is in view at this moment, as the mod answers. */
    blocksAt(positions) {
        return Promise.resolve(positions.filter(at => this._visible(at)).map(([x, y, z]) => ({ x, y, z, ...this.world.kind(x, y, z).seen })));
    }

    partOf(at) {
        const kind = this.world.kind(...at);
        if (!kind.boxes.length) return Promise.resolve({});
        let best = null, behind = null;
        for (const face of FACES) {
            for (const a of ACROSS) for (const b of ACROSS) {
                const across = face[0] ? [0, a, b] : face[1] ? [a, 0, b] : [a, b, 0];
                const point = at.map((v, i) => v + 0.5 + (face[i] + across[i]) / 2);
                const { way, length } = this._to(point);
                if (length > REACH || !this._inView(way) || way[0] * face[0] + way[1] * face[1] + way[2] * face[2] >= 0) continue;
                let first = null;
                this._ray(way, length + 0.05, (cell, other, hit) => {
                    if (hit) first = [...cell];
                    return hit;
                });
                if (first?.join() !== at.join()) {
                    behind ??= first;
                    continue;
                }
                const ahead = this._forward();
                const cost = Math.max(Math.abs(a), Math.abs(b)) * 0.05 - (way[0] * ahead[0] + way[1] * ahead[1] + way[2] * ahead[2]);
                if (!best || cost < best.cost) best = { cost, x: point[0], y: point[1], z: point[2], room: 0.1 };
            }
        }
        if (best) return Promise.resolve({ x: best.x, y: best.y, z: best.z, room: best.room, side: 'any' });
        return Promise.resolve(behind ? { behind, name: this.world.kind(...behind).seen.name } : {});
    }

    digging(at) {
        const { name } = this.world.kind(...at).seen;
        return Promise.resolve({ ticks: this._ticks(name), needs_tool: false, tools: Array.from({ length: 36 }, (_, slot) => ({ slot, speed: 1, correct: false, wears: false })) });
    }

    inventory() {
        return Promise.resolve({ items: Object.entries(this.items).map(([name, count], slot) => ({ slot, name, count })), selected: 0 });
    }

    /** What it remembers stands for what it sees: the mod sends both from the same look. */
    view() {
        const { x, y, z } = this.state;
        const blocks = {};
        for (const [key] of this.world.blocks) {
            const at = key.split(',').map(Number);
            const { name } = this.memory.get(...at) ?? {};
            if (name && name !== 'air' && this.world.kind(...at).seen.name === name && this._shows(at.map((v, i) => v + 0.5 + Math.sign([x, y + 1.62, z][i] - v - 0.5) * 0.51))) (blocks[name] ??= { count: 0, nearest: [] }).nearest.push(at);
        }
        return Promise.resolve({ blocks, entities: [] });
    }

    hold(keys, on) {
        return this._act(() => {
            this.keys = keys;
            this.only = on;
        });
    }
}
