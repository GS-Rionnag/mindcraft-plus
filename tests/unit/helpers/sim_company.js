import { SimBody } from './sim_body.js';

// A SimBody that is not alone: another player walks about by the same movement of the game, and is known only while in view. It has an
// inventory, and what is thrown out of that flies, lies about and is picked up as in the game, by whoever is nearest.

const EMPTY = { count: 0 };
const SIGHT_EVERY = 4;
const REACH = 1.425; // from the middle of a body to that of an item
const PICKUP_DELAY = 40;
const VIEW_TAKES = 18; // states, for a look over the whole view
const TAG_OVER = 0.5; // blocks from the top of a body to its name tag

/** The other player. drive(friend, tick) is called before each tick and may set yaw, keys, or its place. */
class Friend extends SimBody {
    constructor(world, start, name) {
        super(world, start);
        this.stop(); // moves with the body it is company for, and not by itself
        this.has_control = true;
        this.name = name;
        this.got = {};
        this.id = 77;
    }

    async _run() { /* see above */ }
    _look() { /* nobody asks what it sees */ }
    get pos() { return this.player.pos; }
}

export class SimCompany extends SimBody {
    constructor(world, { friend, items = [], random = () => 0.5, ...start } = {}) {
        super(world, start);
        this.player_state = null;
        this.friend = friend ? new Friend(world, friend, friend.name ?? 'Friend') : null;
        this.drive = friend?.drive;
        this.tag = friend?.tag ?? null; // (friend, body) => the text on their name tag, or null while the game draws none
        this.others = friend?.others ?? []; // more tags: {id, text, x, y, z of the tag, player}
        this.late = friend?.late ?? 0; // ticks until what they do is seen, as in the game over a connection
        this.smooth = friend?.smooth; // as another client shows them: every second tick it hears where they are, and goes there in three
        this.was = []; // where they were in the last ticks
        this.random = random;
        this.own = Array.from({ length: 36 }, (_, slot) => ({ ...items.find(item => item.slot === slot) ?? EMPTY }));
        this.carried = { ...EMPTY };
        this.lying = [];
        this.next_id = 1000;
        this.ticks = 0;
        this.pushed = 0; // ticks in which the two bodies are in each other
        this.looks = [];
    }

    tick() {
        if (!this.lying) return super.tick(); // SimBody begins while it is being made
        this.ticks++;
        const { friend } = this;
        const { keys, aim } = this;
        if (this.open) Object.assign(this, { keys: [], aim: null }); // the mod neither moves nor turns while there is a screen
        if (friend) {
            this.drive?.(friend, this.ticks, this);
            friend.tick();
            const { x, y, z } = friend.pos;
            if (this.smooth) {
                const shown = this.was.at(-1) ?? { x, y, z };
                if (this.ticks % 2 === 0) this.heard = { x, y, z, left: 3 };
                const { heard } = this;
                const part = heard?.left ? 1 / heard.left-- : 0;
                this.was.push(part ? { x: shown.x + (heard.x - shown.x) * part, y: shown.y + (heard.y - shown.y) * part, z: shown.z + (heard.z - shown.z) * part } : shown);
            } else {
                this.was.push({ x, y, z });
            }
            if (this.was.length > this.late + 1) this.was.shift();
        }
        this._fly();
        if (this.ticks % SIGHT_EVERY === 0) this._tellEntities();
        super.tick();
        if (this.open) Object.assign(this, { keys, aim });
        if (friend && Math.abs(friend.pos.x - this.player.pos.x) < 0.6 && Math.abs(friend.pos.z - this.player.pos.z) < 0.6 && Math.abs(friend.pos.y - this.player.pos.y) < 1.8) this.pushed++;
    }

    _state() {
        return { ...super._state(), gamemode: 'survival', screen: !!this.open };
    }

    // ---- what is seen of others ----

    _seen(x, y, z, height, through = false) {
        const forward = this._forward();
        const right = [-Math.cos(this.yaw * Math.PI / 180), 0, -Math.sin(this.yaw * Math.PI / 180)];
        const up = [right[1] * forward[2] - right[2] * forward[1], right[2] * forward[0] - right[0] * forward[2], right[0] * forward[1] - right[1] * forward[0]];
        const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        return [0.5, 0.95, 0.05].some(part => {
            const to = [x - this.player.pos.x, y + height * part - this.player.pos.y - 1.62, z - this.player.pos.z];
            const depth = dot(to, forward);
            return depth > 0 && Math.abs(dot(to, right)) <= depth * 1.24 && Math.abs(dot(to, up)) <= depth * 0.7 && (through || this._free(to));
        });
    }

    /** The name tags on the screen, as Tags.java tells them: through walls, but not of somebody who sneaks. */
    _tags() {
        const { x, y, z } = this.was[0] ?? this.friend?.pos ?? {};
        const text = this.friend && this.tag?.(this.friend, this);
        const sneaks = !!this.friend?.keys.includes('sneak');
        const height = sneaks ? 1.5 : 1.8;
        const eye = [this.player.pos.x, this.player.pos.y + 1.62, this.player.pos.z];
        const own = text ? [{ id: this.friend.id, text, player: this.friend.name, x, y: y + height + TAG_OVER, z, seen: this._seen(x, y, z, height), sneaks }] : [];
        return { eye, tags: [...own, ...this.others.map(tag => ({ seen: false, ...tag }))].flatMap(({ sneaks, ...tag }) => {
            const to = [tag.x - eye[0], tag.y - eye[1], tag.z - eye[2]];
            const away = Math.hypot(...to);
            const free = this._free(to);
            if (away >= (sneaks ? 32 : 64) || sneaks && !free || !this._seen(tag.x, tag.y, tag.z, 0, true)) return [];
            const told = tag.seen ? 1 : 1.1 ** Math.round(Math.log(away) / Math.log(1.1)) / away;
            return [{ ...tag, x: eye[0] + to[0] * told, y: eye[1] + to[1] * told, z: eye[2] + to[2] * told, ...free ? {} : { behind: true } }];
        }) };
    }

    _free(to) {
        const length = Math.hypot(...to);
        let free = true;
        this._ray(to.map(v => v / length), length - 0.05, (cell, kind, hit) => {
            free = !hit || kind.seen.name === 'glass';
            return !free;
        });
        return free;
    }

    _entities() {
        const list = this.lying.map(({ id, item, x, y, z }) => ({ id, type: 'item', item, x, y, z, height: 0.25 }));
        const { x, y, z } = this.was[0] ?? this.friend?.pos ?? {};
        if (this.friend) list.push({ id: this.friend.id, type: 'player', player: this.friend.name, x, y, z, height: 1.8 });
        return list.filter(({ x, y, z, height }) => this._seen(x, y, z, height));
    }

    _tellEntities() {
        const entities = this._entities();
        const { eye, tags } = this._tags();
        if (entities.length || tags.length) this.memory.learn({ world: 'sim', dimension: 'overworld', types: [], cells: [], entities, eye, tags });
    }

    async view() {
        for (let i = 0; i < VIEW_TAKES; i++) await this.nextState();
        return { blocks: {}, entities: this._entities() };
    }

    // ---- items ----

    _throw(name, count) {
        const [a, b] = [this.yaw, this.pitch].map(degrees => degrees * Math.PI / 180);
        const { x, y, z } = this.player.pos;
        const angle = this.random() * 2 * Math.PI, aside = 0.02 * this.random();
        this.lying.push({
            id: this.next_id++, item: name, count, x, y: y + 1.32, z, age: 0,
            speed: [-Math.sin(a) * Math.cos(b) * 0.3 + Math.cos(angle) * aside, -Math.sin(b) * 0.3 + 0.1 + (this.random() - this.random()) * 0.1, Math.cos(a) * Math.cos(b) * 0.3 + Math.sin(angle) * aside],
        });
    }

    _fly() {
        const solid = (x, y, z) => this.world.kind(...[x, y, z].map(Math.floor)).boxes.some(box => [x, y, z].every((v, i) => v - Math.floor(v) >= box[i] && v - Math.floor(v) < box[i + 3]))
            || this.world.kind(...[x, y - 1, z].map(Math.floor)).boxes.some(box => box[4] > 1 + y - Math.floor(y) && [0, 2].every(i => [x, y, z][i] - Math.floor([x, y, z][i]) >= box[i] && [x, y, z][i] - Math.floor([x, y, z][i]) < box[i + 3])); // a fence
        for (const item of [...this.lying]) {
            item.age++;
            item.speed[1] -= 0.04;
            for (const [axis, name] of [[0, 'x'], [2, 'z'], [1, 'y']]) {
                const to = { x: item.x, y: item.y + 0.01, z: item.z };
                to[name] += item.speed[axis] + (axis === 1 ? 0 : Math.sign(item.speed[axis]) * 0.125);
                if (!solid(to.x, to.y, to.z)) item[name] += item.speed[axis];
                else {
                    if (axis === 1 && item.speed[1] < 0) item.lands = true;
                    item.speed[axis] = 0;
                }
            }
            item.speed = item.speed.map((v, axis) => v * (axis === 1 ? 0.98 : item.lands ? 0.588 : 0.98));
            if (item.age <= PICKUP_DELAY) continue;
            for (const [who, take] of [[this.friend, () => { this.friend.got[item.item] = (this.friend.got[item.item] ?? 0) + item.count; }], [this, () => this._gain(item.item, item.count)]]) {
                const pos = who?.player.pos;
                if (!pos || who.takes_nothing || Math.abs(item.x - pos.x) > REACH || Math.abs(item.z - pos.z) > REACH || item.y < pos.y - 0.75 || item.y > pos.y + 2.3) continue;
                this.lying.splice(this.lying.indexOf(item), 1);
                if (who === this) this.took_back = true;
                take();
                break;
            }
        }
    }

    _gain(name, count) {
        const slot = this.own.find(stack => stack.name === name && stack.count) ?? this.own.find(stack => !stack.count);
        Object.assign(slot, { name, count: slot.count + count });
    }

    inventory() {
        return Promise.resolve({ items: this.own.flatMap(({ name, count }, slot) => count ? [{ slot, name, count }] : []), selected: 0 });
    }

    has(name) {
        return this.own.filter(stack => stack.count && stack.name === name).reduce((sum, { count }) => sum + count, 0);
    }

    // ---- the inventory screen, with the slots of the inventory and the cursor ----

    screen() {
        const show = ({ name, count }) => count ? { name, count, max: 64, kind: name, plain: true } : { count: 0 };
        const slots = this.own.map((stack, i) => ({ index: i, container: i < 9 ? 'hotbar' : 'inventory', ...show(stack) }));
        return Promise.resolve(this.open ? { type: 'inventory', title: '', slots, carried: this.carried.count ? show(this.carried) : null } : null);
    }

    openInventory() {
        if (!this.has_control) return Promise.reject(new Error('The owner has control.'));
        this.open = true;
        return this.screen();
    }

    closeScreen() {
        if (this.carried.count) this._gain(this.carried.name, this.carried.count);
        this.carried = { ...EMPTY };
        this.open = false;
        return Promise.resolve();
    }

    async clickSlot(index, { button = 'left', times = 1 } = {}) {
        for (let i = 0; i < 5; i++) await this.nextState(); // for the cursor to get there
        if (!this.has_control || !this.open) throw new Error('You have no screen open.');
        for (let i = 0; i < times; i++) this._click(index, button);
        return this.screen();
    }

    _click(index, button) {
        const { carried } = this;
        if (index < 0) {
            const count = button === 'left' ? carried.count : Math.min(1, carried.count);
            if (count) this._throw(carried.name, count);
            this.carried = { ...carried, count: carried.count - count };
            return;
        }
        const slot = this.own[index];
        if (!carried.count) {
            const taken = button === 'left' ? slot.count : Math.ceil(slot.count / 2);
            this.carried = { ...slot, count: taken };
            this.own[index] = { ...slot, count: slot.count - taken };
        } else if (!slot.count || slot.name === carried.name) {
            const put = Math.min(button === 'left' ? carried.count : 1, 64 - slot.count);
            this.own[index] = { name: carried.name, count: slot.count + put };
            this.carried = { ...carried, count: carried.count - put };
        } else {
            [this.own[index], this.carried] = [carried, slot];
        }
    }
}

/** Runs a task on a body, and gives {status, message, body}. */
export async function runOn(body, task, params) {
    const log = [];
    let failed = false;
    // SimBody keeps its physics where ClientBody has the name of the account
    const seen_by_skill = new Proxy(body, { get: (of, name) => name === 'player' ? 'Me' : typeof of[name] === 'function' ? of[name].bind(of) : of[name] });
    const ctx = {
        body: seen_by_skill, run: {},
        check() { if (ctx.interrupted) throw new Error('interrupted'); },
        log(text) { log.push(text); },
        fail(text) { log.push(text); failed = true; },
        left(params) { ctx.run.params = params; },
        async nextState() {
            if (body.ticks > (body.most ?? 4000)) throw new Error(`still going after ${body.ticks} states: ${log.join(' ')}`);
            const state = await body.nextState();
            ctx.check();
            return state;
        },
    };
    body.ctx = ctx;
    await body.takeControl();
    try {
        await task(ctx, params);
    } catch (error) {
        if (error.message !== 'interrupted') throw error;
    } finally {
        body.stop();
    }
    return { failed, message: log.join('\n'), body };
}
