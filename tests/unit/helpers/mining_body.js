import { FakeBody } from './fake_body.js';
import { GameClock } from './game_clock.js';
import { useVersion } from '../../../src/utils/mcdata.js';

useVersion('26.1'); // the names of all blocks, which ClientAgent gives the skills in play

const FALLS = new Set(['sand', 'gravel']);
const PASSABLE = new Set(['air', 'short_grass', 'torch']);
const DROPS = { grass_block: 'dirt', stone: 'cobblestone', short_grass: null, glass: null };
const same = (a, b) => a && b && a.every((n, i) => n === b[i]);

/** A FakeBody whose blocks can be dug and placed and whose items can be used. The crosshair is on whatever was aimed at. */
export class MiningBody extends FakeBody {
    /** @param {Object} options - those of FakeBody, items: [{slot, name, count, ...}], and unbreakable: names. */
    constructor({ items = [], unbreakable = [], protect = false, ...options } = {}) {
        const clock = new GameClock();
        clock.start(); // before the timer that ticks
        super(options);
        this.game_clock = clock;
        this.changes = { ...options.blocks };
        const flat = this.world;
        this.world = (x, y, z) => {
            const name = this.changes[`${x},${y},${z}`];
            if (name === undefined) return flat(x, y, z);
            if (name === null) return null;
            return PASSABLE.has(name) ? { x, y, z, name } : { x, y, z, name, bottom: 0, top: 1, ...(['lava', 'water'].includes(name) && { liquid: true, top: undefined }) };
        };
        // it has seen all there is, just now
        const now = (block) => block && { ...block, seen_at: Date.now() };
        this.memory.get = (x, y, z) => now(this.world(x, y, z) ?? undefined);
        Object.defineProperty(this.memory, 'entities', { get: () => this.drops.map(now) });
        Object.assign(this, { items, unbreakable, protect, selected: 0, drops: [], broken: [], hits: [], progress: 0 });
        this.state.gamemode = 'survival';
    }

    at([x, y, z]) { return this.world(x, y, z)?.name; }
    aimAt(point) { this.point = [point.x, point.y, point.z]; return super.aimAt(point); }
    aimAlong(yaw, pitch) {
        const { x, eye, z } = this.state;
        const [turn, tilt] = [yaw * Math.PI / 180, pitch * Math.PI / 180];
        const way = [-Math.sin(turn) * Math.cos(tilt), -Math.sin(tilt), Math.cos(turn) * Math.cos(tilt)];
        this.point = null;
        for (let d = 0.1; d < 4.5 && !this.point; d += 0.05) {
            const point = [x, eye, z].map((v, i) => v + way[i] * d);
            if (this.at(point.map(Math.floor)) !== 'air') this.point = point;
        }
        return super.aimAlong(yaw);
    }
    inventory() { return Promise.resolve({ items: this.items.map(item => ({ ...item })), selected: this.selected }); }
    select(slot) { return this._act('select', () => { this.selected = slot; }); }
    hold(keys, on) { return this._act('hold', () => { this.keys = keys; this.only = on; }); }

    /** The blocks near the player, and the drops. */
    view() {
        const blocks = {};
        const { x, y, z } = this.state;
        for (let dx = -7; dx <= 7; dx++) for (let dy = -2; dy <= 7; dy++) for (let dz = -7; dz <= 7; dz++) {
            const block = this.world(Math.floor(x) + dx, Math.floor(y) + dy, Math.floor(z) + dz);
            if (!block || block.name === 'air' || block.liquid) continue;
            (blocks[block.name] ??= { count: 0, nearest: [] }).nearest.push([block.x, block.y, block.z]);
        }
        return Promise.resolve({ blocks, entities: this.drops.map(drop => ({ ...drop })) });
    }

    partOf(at) {
        const { x, z, eye } = this.state;
        const middle = at.map(n => n + 0.5);
        if (Math.hypot(middle[0] - x, middle[1] - eye, middle[2] - z) > 4.6 || !this.world(...at)) return Promise.resolve({});
        return Promise.resolve({ x: middle[0], y: middle[1] + 0.49, z: middle[2], side: 'up' });
    }

    digging(at) {
        const name = this.at(at);
        const stone = ['stone', 'iron_ore'].includes(name);
        const tools = Array.from({ length: 36 }, (_, slot) => {
            const item = this.items.find(it => it.slot === slot)?.name ?? '';
            const correct = stone && item.endsWith('_pickaxe') && !(name === 'iron_ore' && item === 'wooden_pickaxe');
            return { slot, speed: correct ? 2 : 1, correct, wears: /_(pickaxe|sword)$/.test(item) };
        });
        return Promise.resolve({ needs_tool: stone, tools, ...(!this.unbreakable.includes(name) && { ticks: 4 }) });
    }

    give(name, count = 1) {
        const had = this.items.find(item => item.name === name);
        if (had) had.count += count;
        else this.items.push({ slot: Array.from({ length: 36 }, (_, i) => i).find(i => !this.items.some(item => item.slot === i)), name, count });
    }

    tick() {
        this.game_clock.tick();
        const { state } = this;
        const at = this.point?.map((n, i) => Math.floor(i === 1 ? n - 0.01 : n));
        const name = at && this.at(at);
        state.target = this.blocker ?? (name && name !== 'air' ? { block: at, name } : null);
        const only = this.only && (Array.isArray(this.only[0]) ? this.only : [this.only]);
        const buttons = !only || only.some(place => same(state.target?.block, place));
        if (this.has_control && buttons && state.target?.block && this.keys.includes('attack')) {
            this.hits.push(at.join());
            if (++this.progress >= 4 && !this.stubborn) this._break(at, name);
        } else {
            this.progress = 0;
        }
        const held = this.items.find(item => item.slot === this.selected);
        if (this.has_control && buttons && this.keys.includes('use') && held) this._use(held, state.target);
        for (const drop of [...this.drops]) {
            if (++drop.age < 10 || drop.stuck || Math.hypot(drop.x - state.x, drop.z - state.z) > 1.3) continue;
            this.drops.splice(this.drops.indexOf(drop), 1);
            this.give(drop.item);
        }
        // it stands on whatever is under its middle, also in a hole it dug
        const [x, z] = [Math.floor(state.x), Math.floor(state.z)];
        const solid = (y) => this.world(x, y, z)?.top !== undefined;
        let y = Math.floor(state.y);
        if (solid(y)) y++;
        else while (y > 50 && !solid(y - 1)) y--;
        state.eye += y - state.y;
        state.y = y;
        super.tick();
    }

    _break(at, name) {
        this.progress = 0;
        this.broken.push([...at, name].join());
        if (this.protect) return;
        const [x, y, z] = at;
        let top = y;
        while (FALLS.has(this.at([x, top + 1, z]))) {
            this.changes[`${x},${top},${z}`] = this.at([x, top + 1, z]);
            top++;
        }
        this.changes[`${x},${top},${z}`] = 'air';
        const item = name in DROPS ? DROPS[name] : name;
        if (item) this.drops.push({ id: this.broken.length, type: 'item', item, x: x + 0.5, y, z: z + 0.5, height: 0.25, age: 0 });
    }

    _use(held, target) {
        this.used = (this.used ?? 0) + 1;
        if (held.food && this.used >= 32) {
            this.used = 0;
            held.count--;
            this.state.food = Math.min(20, this.state.food + 5);
        } else if (held.block && target?.block && (!held.food || /^(grass_block|dirt|farmland)$/.test(target.name)) && this.used % 4 === 1) {
            const [x, y, z] = target.block;
            this.changes[`${x},${y + 1},${z}`] = held.name;
            held.count--;
        }
        if (!held.count) this.items.splice(this.items.indexOf(held), 1);
    }
}
