import { SimBody } from './sim_body.js';

// A SimBody that can dig, with blocks that drop items. The items fall, lie about and are picked up as in the game.

const DROPS = { grass_block: 'dirt', stone: 'cobblestone' };
const FACES = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
const SIDES = ['up', 'down', 'east', 'west', 'south', 'north']; // as FACES
const ACROSS = [0, 0.35, -0.35, 0.7, -0.7];
const REACH = 4.4;

export class SimMiner extends SimBody {
    /** @param {function(): number} random - where drops jump to. */
    constructor(world, start, random = Math.random) {
        super(world, start);
        this.random = random;
        this.items = {}; // how many, by name. The first is in the first slot
        this.selected = 0;
        this.placed = []; // 'x,y,z,name'
        this.lying = [];
        this.broken = [];
        this.hold_state = { down: false, under: null, crack: 0, digging: false, pause: 0 };
        this.destroying = false; // else the game keeps the crack when the button comes up
        this.delay = 0;
        this.presses = 0; // of attack
        this.pauses = []; // ticks from a block that broke to the first crack in the next
        this.next_id = 1;
        this.falling = []; // places whose block may come down
        this.flying = []; // sand and gravel on their way
        this.buried = 0; // ticks with sand or gravel in the head
        this.turned = 0;
        this.gives_back = null; // ticks after which a server that protects the place puts a block back
        this.flows = false; // whether lava does
        this.in_lava = 0; // ticks
        this.tool = 1; // how much faster than by hand
        this.back = [];
        this.full = false; // no room in the inventory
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
        while (this.back[0]?.[0] <= this.trace.length) {
            const [, at, text] = this.back.shift();
            this.world.set(...at, text);
        }
        this._fall();
        this._flow();
        this._items();
    }

    /**
     * Sand and gravel come down 2 ticks after what they lay on is gone. Until they land they are no block, and nothing
     * shows in their place. They hurt whoever has them in the head.
     */
    _fall() {
        const now = this.trace.length;
        for (const [x, y, z, when = now + 2] of this.falling.splice(0)) {
            if (when > now) {
                this.falling.push([x, y, z, when]);
                continue;
            }
            const { name } = this.world.kind(x, y, z).seen;
            if (!/^(sand|gravel)$/.test(name) || this.world.kind(x, y - 1, z).boxes.length) continue;
            this.world.set(x, y, z, 'air');
            this.flying.push({ x, y, z, name, speed: 0 });
            // what lay on it or hangs beside it is told, too
            this.falling.push(...FACES.map(([dx, dy, dz]) => [x + dx, y + dy, z + dz]));
        }
        for (const drop of this.flying.splice(0)) {
            const { x, z, name } = drop;
            drop.speed = (drop.speed + 0.04) * 0.98;
            let left = drop.speed;
            let landed = false;
            while (left > 0 && !landed) {
                const cell = Math.ceil(drop.y - 1e-9) - 1; // the one it comes into
                const go = Math.min(left, drop.y - cell);
                landed = this.world.kind(x, cell, z).boxes.length > 0;
                if (!landed) drop.y -= go;
                left -= go;
            }
            if (!landed) this.flying.push(drop);
            else this.world.set(x, Math.round(drop.y), z, name);
        }
        const { x, y, z } = this.player.pos;
        if (/^(sand|gravel)$/.test(this.world.kind(Math.floor(x), Math.floor(y + 1.62), Math.floor(z)).seen.name)) this.buried++;
    }

    /** Lava goes down, or three blocks to the side, one block in 30 ticks. */
    _flow() {
        const { x, y, z } = this.player.pos;
        if ([0, 1].some(up => this.world.kind(Math.floor(x), Math.floor(y + up), Math.floor(z)).seen.name === 'lava')) this.in_lava++;
        if (!this.flows || this.trace.length % 30) return;
        for (const [at, text] of [...this.world.blocks]) {
            if (!text.startsWith('lava')) continue;
            const far = Number(text.split('far=')[1] ?? 0);
            const [lx, ly, lz] = at.split(',').map(Number);
            const empty = (...to) => /^(air|(wall_)?torch)$/.test(this.world.kind(...to).seen.name);
            if (empty(lx, ly - 1, lz)) this.world.set(lx, ly - 1, lz, 'lava far=0');
            else if (far < 3 && !this.world.kind(lx, ly - 1, lz).seen.liquid) for (const [dx, , dz] of FACES.slice(2)) if (empty(lx + dx, ly, lz + dz)) this.world.set(lx + dx, ly, lz + dz, `lava far=${far + 1}`);
        }
    }

    /** Whether attack may be down, as AttackHold.java. */
    _holds(block, speed) {
        const { hold_state: hold } = this;
        const may = block && (!this.only || this.only.some(at => at.join() === block.join()));
        if (hold.under && !this.world.kind(...hold.under.split(',').map(Number)).boxes.length) {
            if (hold.crack >= 0.75) hold.pause = 5;
            Object.assign(hold, { under: null, digging: false });
        }
        if (!hold.down) hold.pause = 0;
        if (!hold.down && !may) return this._comesUp();
        if (!block) hold.digging = false;
        if (!block || hold.pause > 0) {
            if (block) hold.pause--;
            return true;
        }
        const after = hold.down && hold.under === block.join() ? hold.crack + speed : speed >= 1 ? 1 : 0;
        if (!may && (speed >= 0.5 || after >= 0.5)) {
            return this._comesUp();
        }
        if (speed < 1) Object.assign(hold, { under: block.join(), crack: after, digging: true });
        return true;
    }

    _comesUp() {
        const { hold_state: hold } = this;
        Object.assign(hold, { crack: hold.digging ? 0 : hold.crack, digging: false, pause: 0 });
        return false;
    }

    /** Digs what the crosshair is on, as the game: it waits 5 ticks after each block, but only while the button is held on one. */
    _dig() {
        const block = this.has_control && this.keys.includes('attack') ? this.state.target?.block : undefined;
        if (!this.has_control || !this.keys.includes('attack')) this.hold_state.down = this._comesUp();
        const name = this.state.target?.name;
        const speed = block ? 1 / this._ticks(name) : 0;
        const down = this.has_control && this.keys.includes('attack') && this._holds(block, speed);
        const pressed = down && !this.hold_state.down;
        if (pressed) this.presses++;
        this.hold_state.down = down;
        if (!down || !block) {
            if (this.destroying) this.progress = 0;
            this.destroying = false;
            return;
        }
        if (this.delay > 0) {
            this.delay--;
            return;
        }
        const begins = pressed && !this.destroying || this.cracked !== block.join();
        if (begins && speed < 1) {
            Object.assign(this, { cracked: block.join(), progress: 0, destroying: true });
            return;
        }
        const at_once = begins; // which leaves the crack in the other block as it is
        if (!at_once) this.progress += speed;
        if ((at_once || this.progress > 0) && this.broke_at) {
            this.pauses.push(this.trace.length - this.broke_at);
            this.broke_at = null;
        }
        if (!at_once && this.progress < 0.9999) return;
        if (!at_once) Object.assign(this, { cracked: null, destroying: false });
        this.delay = speed < 1 ? 5 : 0;
        this.broke_at = this.trace.length;
        this.broken.push([...block, name].join());
        if (this.gives_back) this.back.push([this.trace.length + this.gives_back, block, this.world.blocks.get(block.join()) ?? 'grass_block']);
        this.world.set(...block, 'air');
        this.falling.push(...FACES.map(face => face.map((v, i) => v + block[i])));
        if (/_leaves$/.test(name)) return;
        const [x, y, z] = block;
        const off = () => 0.5 + (this.random() - 0.5) * 0.5;
        this.lying.push({ id: this.next_id++, type: 'item', item: DROPS[name] ?? name, x: x + off(), y: y + 0.3, z: z + off(), height: 0.25,
            speed: [(this.random() - 0.5) * 0.2, 0.2, (this.random() - 0.5) * 0.2], age: 0 });
    }

    /** Places what is in hand against the side the crosshair is on, again every 4 ticks. */
    _use() {
        const target = this._aimedSide();
        if (this.only && !this.only.some(at => at.join() === target?.block.join())) return;
        if (this.wait_to_use > this.trace.length) return;
        this.wait_to_use = this.trace.length + 4;
        const name = Object.keys(this.items)[this.selected];
        if (!target || !name) return super._use();
        const at = target.block.map((v, i) => v + target.side[i]);
        const { x, y, z } = this.player.pos;
        const torch = name === 'torch';
        const inBody = Math.abs(at[0] + 0.5 - x) < 0.8 && Math.abs(at[2] + 0.5 - z) < 0.8 && at[1] < y + 1.8 && at[1] + 1 > y;
        const before = this.world.kind(...at);
        if (before.boxes.length || inBody && !torch || torch && target.side[1] < 0) return;
        this.world.set(...at, torch && target.side[1] === 0 ? `wall_torch facing=${SIDES[FACES.findIndex(face => face.join() === target.side.join())]}` : name);
        this.placed.push([...at, name].join());
        if (--this.items[name] === 0) delete this.items[name];
    }

    /** {block, side}: what the crosshair is on, and which way the side of it looks. */
    _aimedSide() {
        let last = null, found = null;
        this._ray(this._forward(), 4.5, (cell, kind, hit) => {
            if (hit) found = last && { block: [...cell], side: last.map((v, i) => v - cell[i]) };
            last = [...cell];
            return hit;
        });
        return found;
    }

    _ticks(name) {
        return (/_leaves$/.test(name) ? 6 : /_log$/.test(name) ? 60 : 18) / this.tool;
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
            if (!this.full && item.age > 10 && Math.abs(item.x - x) < 1.4 && Math.abs(item.z - z) < 1.4 && item.y < y + 2.3 && item.y + 0.25 > y - 0.5) {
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
        if (!this.world.kind(...at).boxes.length) return [0, 0.35, -0.35].some(off => this._shows([middle[0], middle[1] + off, middle[2]]));
        return FACES.some(face => [0, 0.35, -0.35].some(off => this._shows(middle.map((v, i) => v + face[i] * 0.51 + (face[i] ? 0 : off)))));
    }

    // ---- as ClientBody ----

    /** Only what is in view at this moment, as the mod answers. */
    blocksAt(positions) {
        return Promise.resolve(positions.filter(at => this._visible(at)).map(([x, y, z]) => ({ x, y, z, ...this.world.kind(x, y, z).seen })));
    }

    partOf(at, side) {
        const kind = this.world.kind(...at);
        if (!kind.boxes.length) return Promise.resolve({});
        let best = null, behind = null;
        for (const face of FACES) {
            if (side && SIDES[FACES.indexOf(face)] !== side) continue;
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
        return Promise.resolve({ items: Object.entries(this.items).map(([name, count], slot) => ({ slot, name, count, block: true })), selected: this.selected });
    }

    select(slot) {
        return this._act(() => { this.selected = slot; });
    }

    /** What it remembers stands for what it sees: the mod sends both from the same look. */
    view() {
        const blocks = {};
        for (const [key] of this.world.blocks) {
            const at = key.split(',').map(Number);
            const { name } = this.memory.get(...at) ?? {};
            if (name && name !== 'air' && this.world.kind(...at).seen.name === name && this._visible(at)) (blocks[name] ??= { count: 0, nearest: [] }).nearest.push(at);
        }
        return Promise.resolve({ blocks, entities: [] });
    }

    hold(keys, on) {
        return this._act(() => {
            this.keys = keys;
            this.steps = null;
            this.only = on && (on.length && !Array.isArray(on[0]) ? [on] : on);
        });
    }
}
