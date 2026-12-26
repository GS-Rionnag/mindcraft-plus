import { SimBody } from './sim_body.js';

// A simulated player with hands, a clock and beds: digs, puts blocks down against the side it clicks, picks up what falls, and sleeps.

const SIDES = { up: [0, 1, 0], down: [0, -1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] };
const same = (a, b) => !!a && !!b && a.every((n, i) => n === b[i]);
const DROPS = { grass_block: 'dirt', stone: null };

export class SimNight extends SimBody {
    constructor(world, start, { items = [], time = 13000, seen_from = -Infinity } = {}) {
        super(world, start);
        Object.assign(this, { items, seen_from, selected: 0, time, sleeping: false, progress: 0, drops: [], ready: true });
    }

    tick() {
        if (!this.ready) return;
        this.time = (this.time + 1) % 24000;
        if (this.sleeping && ++this.slept > 100) [this.sleeping, this.time] = [false, 0];
        const target = this._aimedBlock();
        const on = target && (!this.only || same(target.block, this.only));
        const holds = (key) => this.has_control && this.keys.includes(key);
        if (on && holds('attack')) {
            if (++this.progress >= 15) this._break(target.block);
        } else this.progress = 0;
        if (on && holds('use')) {
            if (this.uses++ % 4 === 0) this._click(target.block);
        } else this.uses = 0;
        const { pos } = this.player;
        this.drops = this.drops.filter(drop => {
            if (++drop.age < 10 || Math.hypot(drop.x - pos.x, drop.z - pos.z) > 1.3 || drop.y < pos.y - 0.75 || drop.y > pos.y + 2.3 || !this._hasRoom(drop.item)) return true; // as the game reaches for them
            this.give(drop.item);
            return false;
        });
        super.tick();
        this.memory.learn({ world: 'sim', dimension: 'overworld', types: [], cells: [], entities: this.drops.filter(({ y }) => y >= this.seen_from).map(drop => ({ type: 'item', height: 0.25, ...drop })) });
    }

    _state() {
        return { ...super._state(), sleeping: this.sleeping, bed_says: this.bed_says };
    }

    _hasRoom(name) {
        return this.items.length < 36 || this.items.some(item => item.name === name);
    }

    give(name) {
        const had = this.items.find(item => item.name === name);
        if (had) had.count++;
        else this.items.push({ slot: [...Array(36).keys()].find(slot => !this.items.some(item => item.slot === slot)), name, count: 1, block: true });
    }

    _break([x, y, z]) {
        this.progress = 0;
        const { name } = this.world.kind(x, y, z).seen;
        this.world.set(x, y, z, 'air');
        for (const drop of this.drops) if (Math.floor(drop.x) === x && Math.floor(drop.z) === z && drop.y === y + 1) drop.y--;
        const item = name in DROPS ? DROPS[name] : name;
        let lies = y; // it falls to the ground
        while (!this.world.kind(x, lies - 1, z).boxes.length) lies--;
        if (item) this.drops.push({ id: this.last_id = (this.last_id ?? 500) + 1, item, x: x + 0.5, y: lies, z: z + 0.5, age: 0 });
    }

    /** The side of a block that the crosshair is on. */
    _side([x, y, z]) {
        const forward = this._forward();
        const eye = [this.player.pos.x, this.player.pos.y + 1.62, this.player.pos.z];
        const enters = [x, y, z].map((low, i) => forward[i] === 0 ? -Infinity : ((forward[i] > 0 ? low : low + 1) - eye[i]) / forward[i]);
        const axis = enters.indexOf(Math.max(...enters));
        return [0, 1, 2].map(i => i === axis ? -Math.sign(forward[i]) : 0);
    }

    _click(block) {
        const { name } = this.world.kind(...block).seen;
        if (name.endsWith('_bed')) {
            if (this.time < 12542) this.bed_says = 'block.minecraft.bed.no_sleep';
            else [this.sleeping, this.slept] = [true, 0];
            return;
        }
        const held = this.items.find(({ slot }) => slot === this.selected);
        if (!held?.block) return;
        const side = this._side(block);
        const at = block.map((n, i) => n + side[i]);
        if (this.world.kind(...at).boxes.length) return;
        const { pos } = this.player;
        if (Math.abs(at[0] + 0.5 - pos.x) < 0.8 && Math.abs(at[2] + 0.5 - pos.z) < 0.8 && at[1] + 1 > pos.y && at[1] < pos.y + 1.8) return; // the player is in the way
        this.world.set(...at, held.name);
        if (!--held.count) this.items.splice(this.items.indexOf(held), 1);
    }

    partOf(at, side) {
        const eye = [this.player.pos.x, this.player.pos.y + 1.62, this.player.pos.z];
        for (const [name, way] of Object.entries(SIDES)) {
            if (side && side !== name) continue;
            const axis = way.findIndex(n => n);
            for (const u of [0.5, 0.25, 0.75, 0.1, 0.9]) for (const v of [0.5, 0.25, 0.75, 0.1, 0.9]) {
                const point = at.map((n, i) => i === axis ? n + (way[i] > 0 ? 1 : 0) : n + (i === (axis + 1) % 3 ? u : v));
                const to = point.map((n, i) => n - eye[i]);
                const length = Math.hypot(...to);
                if (length > 4.4 || to[axis] * way[axis] >= 0) continue;
                let hit = null;
                this._ray(to.map(n => n / length), 4.6, (cell, kind, meets) => { if (meets) hit = [...cell]; return meets; });
                if (same(hit, at)) return Promise.resolve({ x: point[0], y: point[1], z: point[2], side: name, room: 0.05 });
            }
        }
        return Promise.resolve({});
    }

    digging(at) {
        const { name } = this.world.kind(...at).seen;
        return Promise.resolve(name === 'air' ? {} : { needs_tool: false, tools: [{ slot: this.selected, speed: 1, correct: false, wears: false }], ticks: 15 });
    }
    view() {
        const blocks = {};
        for (const [place, text] of this.world.blocks) if (text !== 'air') (blocks[text.split(' ')[0]] ??= { count: 0, nearest: [] }).nearest.push(place.split(',').map(Number));
        return Promise.resolve({ blocks, entities: [] });
    }
    hold(keys, on) { this.only = on; return super.hold(keys); }
    select(slot) { return this._act(() => { this.selected = slot; }); }
    leaveBed() { this.sleeping = false; return Promise.resolve(); }
    inventory() { return Promise.resolve({ items: this.items.map(item => ({ ...item })), selected: this.selected }); }
}
