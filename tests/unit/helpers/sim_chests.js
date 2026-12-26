import { ScreenBody } from './screen_body.js';
import { SimBody } from './sim_body.js';

const REACH = 4.5;
const screens = ScreenBody.prototype;

/**
 * A SimBody, which sees only what is in view and has to walk, with chests that it can open. Their screens are those of
 * ScreenBody. boxes: {'x,y,z': [{slot, name, count}]}, with the same list for both halves of a double chest.
 * opened has the place of each chest that was opened, in order.
 */
export class SimChests extends SimBody {
    constructor(world, start, boxes, notes) {
        super(world, start, notes);
        Object.assign(this, { items: [], opened: [], coming: [], answers: [], clicks: 0, slips: 0, seed: 1, stop_at: 0, pace: 0, lag: 0, late: 0, uses: 0, use_delay: 0, thrown: {}, cursor: { count: 0 }, open: null });
        const made = new Map();
        for (const items of Object.values(boxes)) if (!made.has(items)) made.set(items, this._box(Object.values(boxes).filter(other => other === items).length > 1 ? 54 : 27, items));
        this.boxes = Object.fromEntries(Object.entries(boxes).map(([at, items]) => [at, made.get(items)]));
    }

    tick() {
        if (!this.boxes) return super.tick(); // SimBody begins while it is being made
        const before = this.open;
        this._useBlock();
        if (this.open && this.open !== before) this.opened.push(this.state.target.block.join());
        if (this.opening && --this.opening.left <= 0) {
            this.opening.reject(new Error('No screen opened.'));
            this.opening = null;
        }
        const { keys, aim } = this;
        if (this.open) Object.assign(this, { keys: [], aim: null });
        super.tick();
        if (this.open) Object.assign(this, { keys, aim });
    }

    _state() {
        return { ...super._state(), gamemode: 'survival', bot: this.has_control, ...(this.open && { screen: true }) };
    }

    inventory() { return Promise.resolve({ items: this.items.map(item => ({ ...item })), selected: 0 }); }
    count(name) { return this.items.filter(item => item.name === name).reduce((sum, item) => sum + item.count, 0); }

    /** The middle of a side of it that a ray from the eye reaches. */
    partOf(at) {
        const { x, y, z } = this.player.pos;
        const eye = [x, y + 1.62, z];
        let behind = {};
        for (const axis of [1, 0, 2]) {
            const point = at.map(n => n + 0.5);
            point[axis] = eye[axis] > point[axis] ? at[axis] + 0.98 : at[axis] + 0.02;
            const way = point.map((v, i) => v - eye[i]), away = Math.hypot(...way);
            if (away > REACH - 0.1) continue;
            let seen = false, before = null; // what one sees through but cannot click through
            this._ray(way.map(v => v / away), REACH, (cell, kind, hit) => {
                seen = hit && cell.every((n, i) => n === at[i]);
                if (hit && kind.seen.name === 'glass') before ??= { behind: [...cell], name: 'glass' };
                return hit && kind.seen.name !== 'glass';
            });
            if (seen && before) behind = before;
            else if (seen) return Promise.resolve({ x: point[0], y: point[1], z: point[2] });
        }
        return Promise.resolve(behind);
    }

    /** The owner takes the controls. */
    owner(reason) {
        this._leave();
        this.keys = [];
        this.aim = null;
        this.has_control = false;
        this.emit('control', { bot: false, reason });
    }
}

for (const name of ['_box', '_own', '_setOwn', '_slots', '_show', '_own_screen', 'screen', '_open', 'openInventory', 'containerOpens', 'closeScreen', '_leave', '_insert', '_drop', '_random', 'clickSlot', '_click', '_shiftTo', '_useBlock'])
    SimChests.prototype[name] = screens[name];
