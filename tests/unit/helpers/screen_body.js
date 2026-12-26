import { setImmediate } from 'node:timers';
import { isDeepStrictEqual } from 'node:util';
import { MiningBody } from './mining_body.js';
import { FUEL, SMELTING, recipesFor } from '../../../src/body/recipes.js';

const ARMOR = ['helmet', 'chestplate', 'leggings', 'boots']; // slots 39 to 36 of the inventory
const maxOf = (name) => /_(pickaxe|axe|sword|shovel|helmet|chestplate|leggings|boots)$|^shield$/.test(name) ? 1 : ['ender_pearl', 'bucket', 'honey_bottle'].includes(name) ? 16 : 64;
const OPENS = /^(crafting_table|chest|furnace)$/; // a click on these places nothing
const PLACED = /^(crafting_table|cobblestone|dirt)$|_planks$|_log$/;
const EMPTY = { count: 0 };
// what stays of an item that is crafted with or burned
const REMAINS = { honey_bottle: 'glass_bottle', milk_bucket: 'bucket', lava_bucket: 'bucket' };
const OPENING = 60; // states the mod waits for a screen

/**
 * A MiningBody with inventory screens that follow the game's rules, written apart from what the skills expect of them.
 * Options: chests and furnaces as {'x,y,z': [{slot, name, count}]}, slips: how likely a move of the cursor ends on the slot
 * next to it (seed: which of them do), stop_at: the click at which the owner takes over, speed: states for one smelted item,
 * lag: states until a screen that was asked for opens, pace: states a click takes, undo: the server does not allow clicks in
 * a chest or furnace, and sets each of them right so many states later, only_box: it does allow those on the player's own
 * slots, late: states until what is in a chest or furnace is shown in its screen, back: states until what was on the cursor or
 * in the grid is back in the inventory, refusal: what the mod says instead of waiting for a screen.
 */
export class ScreenBody extends MiningBody {
    constructor({ chests = {}, furnaces = {}, slips = 0, seed = 1, stop_at = 0, speed = 3, lag = 0, pace = 0, undo = 0, only_box = false, late = 0, back = 0, refusal = null, ...options } = {}) {
        super(options);
        Object.assign(this, { slips, seed, stop_at, speed, lag, pace, undo, only_box, late, back, refusal, coming_back: [], answers: [], uses: 0, use_delay: 0, coming: [], clicks: 0, thrown: {}, open: null, cursor: { ...EMPTY }, boxes: {} });
        for (const [at, items] of Object.entries(chests)) this.boxes[at] = this._box(27, items);
        for (const [at, items] of Object.entries(furnaces)) this.boxes[at] = Object.assign(this._box(3, items), { fire: 0, done: 0 });
    }

    _random() {
        this.seed = (this.seed * 48271) % 2147483647;
        return this.seed / 2147483647;
    }

    _box(size, items) {
        const slots = Array.from({ length: size }, () => ({ ...EMPTY }));
        for (const { slot, ...item } of items) slots[slot] = item;
        return slots;
    }

    // ---- what the player has ----

    _own(slot) {
        return this.items.find(item => item.slot === slot) ?? { ...EMPTY };
    }

    _setOwn(slot, stack) {
        this.items = this.items.filter(item => item.slot !== slot);
        if (stack.count) this.items.push({ name: stack.name, count: stack.count, slot });
    }

    /** Everything there is, wherever it is, by name. */
    everything() {
        const all = { ...this.thrown };
        const add = ({ name, count }) => { if (count) all[name] = (all[name] ?? 0) + count; };
        [...this.items, this.cursor, ...this.coming_back.map(({ stack }) => stack), ...Object.values(this.boxes).flat(), ...(this.open?.grid ?? [])].forEach(add);
        return all;
    }

    inventory() {
        return super.inventory().then(({ items, ...rest }) => ({ ...rest, items: items.map(item => ({ ...item, plain: !item.named, ...(PLACED.test(item.name) && { block: true }) })) }));
    }

    _use(held, target) {
        if (this.open || OPENS.test(target?.name)) return;
        if (PLACED.test(held.name)) held.block = true;
        super._use(held, target);
    }

    // ---- screens ----

    _slots() {
        const { type, box, grid } = this.open;
        const part = (container, get, set, extra) => ({ container, get, set, ...extra });
        const own = (slot, container, takes = () => true, limit = 64) => part(container, () => this._own(slot), stack => this._setOwn(slot, stack), { takes, limit });
        const cell = (list, i, container, takes = () => true) => part(container, () => list[i], stack => { list[i] = stack; }, { takes, limit: 64 });
        const slots = [];
        if (grid) {
            slots.push(part('result', () => this._result(), null, { takes: () => false, limit: 64 }));
            grid.forEach((_, i) => slots.push(cell(grid, i, 'grid')));
        }
        if (type === 'inventory') ARMOR.forEach((kind, i) => slots.push(own(39 - i, 'armor', name => name.endsWith(kind), 1)));
        if (type === 'furnace') {
            slots.push(cell(box, 0, 'input'), cell(box, 1, 'fuel', name => name in FUEL), cell(box, 2, 'output', () => false));
        } else if (box) {
            box.forEach((_, i) => slots.push(cell(box, i, 'container')));
        }
        for (let i = 9; i < 36; i++) slots.push(own(i, 'inventory'));
        for (let i = 0; i < 9; i++) slots.push(own(i, 'hotbar'));
        if (type === 'inventory') slots.push(own(40, 'offhand'));
        return slots;
    }

    _result() {
        const { grid } = this.open;
        const width = Math.sqrt(grid.length);
        const filled = grid.map((stack, i) => ({ name: stack.name, row: Math.floor(i / width), column: i % width, count: stack.count })).filter(({ count }) => count);
        if (!filled.length) return { ...EMPTY };
        const top = Math.min(...filled.map(({ row }) => row));
        const side = Math.min(...filled.map(({ column }) => column));
        // the only things the tests craft
        for (const name of ['oak_planks', 'birch_planks', 'spruce_planks', 'bamboo_planks', 'stick', 'crafting_table', 'wooden_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'chest', 'oak_door', 'campfire',
            'iron_ingot', 'iron_nugget', 'torch', 'sugar']) {
            for (const { cells, count } of recipesFor(name)) {
                if (cells.length !== filled.length) continue;
                const cell_top = Math.min(...cells.map(({ row }) => row));
                const cell_side = Math.min(...cells.map(({ column }) => column));
                const fits = cells.every(({ row, column, options }) => filled.some(it => it.row - top === row - cell_top && it.column - side === column - cell_side && options.includes(it.name)));
                if (fits) return { name, count };
            }
        }
        return { ...EMPTY };
    }

    _show() {
        if (!this.open) return null;
        const show = (stack) => !stack.count ? { count: 0 } : { name: stack.name, count: stack.count, max: maxOf(stack.name), kind: stack.name, plain: !stack.named };
        return {
            type: this.open.type, title: 'Chest', named: false,
            slots: this._slots().map((slot, index) => ({ index, container: slot.container, ...show(this.open.unseen > 0 && this.open.box?.includes(slot.get()) ? EMPTY : slot.get()) })),
            carried: this.cursor.count ? show(this.cursor) : null,
            ...(this.open.type === 'furnace' && { lit: this.open.box.fire > 0 }),
        };
    }

    /** What the bot is shown: only the screen that opened for it. */
    _own_screen() { return this.open?.foreign ? null : this._show(); }
    /** Not before the answers to earlier requests. */
    async screen() {
        await new Promise(resolve => { setImmediate(resolve); });
        return this._own_screen();
    }

    openInventory() {
        return this._open({ type: 'inventory', grid: this._box(4, []) });
    }

    _open(screen) {
        if (!this.has_control) return Promise.reject(new Error('The owner has control.'));
        this.open = screen;
        return Promise.resolve(this._show());
    }

    containerOpens() {
        if (this.refusal) return Promise.reject(new Error(this.refusal));
        return new Promise((resolve, reject) => {
            this.opening = { resolve, reject, left: OPENING };
        });
    }

    closeScreen() {
        this.cursor_at_close = { ...this.cursor };
        if (!this.open?.foreign) this._leave();
        return Promise.resolve();
    }

    /** The server gives back what is on the cursor and in the grid, and drops what has no room. */
    _leave() {
        if (!this.open) return;
        for (const stack of [this.cursor, ...(this.open.grid ?? [])]) {
            if (this.back && stack.count) {
                this.coming_back.push({ stack, left: this.back });
                continue;
            }
            const left = this._insert({ ...stack }, this._slots().filter(({ container }) => ['hotbar', 'inventory'].includes(container)));
            if (left.count) this._drop(left);
        }
        this.cursor = { ...EMPTY };
        // the game takes no corrections for a chest it has closed, and goes on showing what the clicks should have done
        this.truth?.box.forEach((stack, i) => { this.open.box[i] = stack; });
        this.truth = null;
        this.answers = [];
        this.open = null;
        this.closed = (this.closed ?? 0) + 1;
    }

    owner(reason) {
        this._leave();
        super.owner(reason);
    }

    _dropRest(stack) {
        if (stack.count) this._drop(stack);
    }

    _drop({ name, count }) {
        this.thrown[name] = (this.thrown[name] ?? 0) + count;
    }

    /** Puts a stack into slots, first where there is some of it. Returns what is left. */
    _insert(stack, slots) {
        for (const filled of [true, false]) {
            for (const slot of slots) {
                const has = slot.get();
                if (!stack.count || !!has.count !== filled || (filled && has.name !== stack.name) || !slot.takes(stack.name)) continue;
                const put = Math.min(stack.count, Math.max(0, Math.min(maxOf(stack.name), slot.limit) - has.count));
                if (!put) continue;
                slot.set({ name: stack.name, count: has.count + put });
                stack = { ...stack, count: stack.count - put };
            }
        }
        return stack.count ? stack : { ...EMPTY };
    }

    async clickSlot(index, { button = 'left', shift = false, times = 1 } = {}) {
        for (let i = 0; i < this.pace; i++) await this.nextState();
        if (!this.has_control || !this.open || this.open.foreign) throw new Error('You have no screen open.');
        // the cursor goes to the slot once, however often it clicks there
        const slipped = this._random() < this.slips && index >= 0;
        for (let i = 0; i < times; i++) {
            this.clicks++;
            if (this.clicks === this.stop_at) {
                this.owner('key');
                throw new Error('The owner has control.');
            }
            const slots = this._slots();
            const click = () => this._click(this._slots(), slipped ? (index + 1) % slots.length : index, button, shift);
            if (this.undo && this.open.box) this._ask(click, this.only_box && !shift && ['hotbar', 'inventory'].includes(slots[index]?.container));
            else click();
        }
        return this._show();
    }

    // ---- a server that does not allow clicks: truth is what it knows, and the rest what the game shows ----

    _shown() {
        return structuredClone({ items: this.items, cursor: this.cursor, box: [...this.open.box] });
    }

    _setShown({ items, cursor, box }) {
        Object.assign(this, { items, cursor });
        box.forEach((stack, i) => { this.open.box[i] = stack; });
    }

    /** The game does the click at once. The server answers when it then knows something else than the game shows. */
    _ask(click, allowed) {
        this.truth ??= this._shown();
        if (allowed) {
            const shown = this._shown();
            this._setShown(this.truth);
            click();
            this.truth = this._shown();
            this._setShown(shown);
        }
        click();
        if (!isDeepStrictEqual(this._shown(), this.truth)) this.answers.push(this.undo);
    }

    _answer() {
        this.answers = this.answers.map(left => left - 1);
        if (!(this.answers[0] <= 0)) return;
        this.answers.shift();
        this._setShown(structuredClone(this.truth));
    }

    give(name, count = 1) {
        super.give(name, count);
        if (!this.truth) return;
        const shown = this.items;
        this.items = this.truth.items;
        super.give(name, count);
        this.truth.items = this.items;
        this.items = shown;
    }

    _click(slots, index, button, shift) {
        const { cursor } = this;
        if (index < 0) {
            const count = button === 'left' ? cursor.count : Math.min(1, cursor.count);
            if (count) this._drop({ name: cursor.name, count });
            this.cursor = cursor.count > count ? { ...cursor, count: cursor.count - count } : { ...EMPTY };
            return;
        }
        const slot = slots[index];
        const has = { ...slot.get() };
        if (slot.container === 'result') return this._takeResult(slots, shift);
        if (shift) {
            if (has.count) slot.set(this._insert(has, this._shiftTo(slots, slot, has)));
            return;
        }
        if (!cursor.count) {
            if (!has.count) return;
            const taken = button === 'left' ? has.count : Math.ceil(has.count / 2);
            this.cursor = { name: has.name, count: taken };
            slot.set(has.count > taken ? { ...has, count: has.count - taken } : { ...EMPTY });
        } else if (!slot.takes(cursor.name)) {
            if (has.name !== cursor.name || has.count + cursor.count > maxOf(has.name)) return;
            this.cursor = { name: has.name, count: cursor.count + has.count };
            slot.set({ ...EMPTY });
        } else if (!has.count || has.name === cursor.name) {
            const put = Math.min(button === 'left' ? cursor.count : 1, Math.min(maxOf(cursor.name), slot.limit) - has.count);
            if (put <= 0) return;
            slot.set({ name: cursor.name, count: has.count + put });
            this.cursor = cursor.count > put ? { ...cursor, count: cursor.count - put } : { ...EMPTY };
        } else if (cursor.count <= slot.limit) {
            slot.set({ ...cursor });
            this.cursor = has;
        }
    }

    /** Where a shift-click sends a stack. */
    _shiftTo(slots, slot, { name }) {
        const parts = (...names) => slots.filter(({ container }) => names.includes(container));
        const mine = ['hotbar', 'inventory'].includes(slot.container);
        if (!mine) return parts('hotbar', 'inventory');
        const worn = parts('armor').filter(it => it.takes(name) && !it.get().count);
        if (worn.length) return worn;
        if (this.open.type === 'furnace' && name in SMELTING) return parts('input');
        if (this.open.type === 'furnace' && name in FUEL) return parts('fuel');
        if (this.open.box && this.open.type !== 'furnace') return parts('container');
        return parts(slot.container === 'hotbar' ? 'inventory' : 'hotbar');
    }

    _takeResult(slots, shift) {
        const { grid } = this.open;
        let result;
        const first = this._result().name;
        while ((result = this._result()).count && result.name === first) {
            if (!shift && this.cursor.count && (this.cursor.name !== result.name || this.cursor.count + result.count > maxOf(result.name))) return;
            const mine = slots.filter(({ container }) => ['hotbar', 'inventory'].includes(container));
            grid.forEach((stack, i) => {
                if (!stack.count) return;
                grid[i] = stack.count > 1 ? { ...stack, count: stack.count - 1 } : { ...EMPTY };
                if (!REMAINS[stack.name]) return;
                const rest = { name: REMAINS[stack.name], count: 1 };
                if (!grid[i].count) grid[i] = rest;
                else this._dropRest(this._insert(rest, mine));
            });
            if (!shift) {
                this.cursor = { name: result.name, count: this.cursor.count + result.count };
                return;
            }
            // the game fills from the last slot of the hotbar backwards
            const left = this._insert(result, slots.filter(({ container }) => ['hotbar', 'inventory'].includes(container)).reverse());
            if (left.count) this._drop(left);
        }
    }

    tick() {
        for (const box of Object.values(this.boxes)) if ('fire' in box) this._smelt(box);
        this._answer();
        if (this.open?.unseen) this.open.unseen--;
        this.coming_back.forEach(it => { if (--it.left <= 0) this.give(it.stack.name, it.stack.count); });
        this.coming_back = this.coming_back.filter(({ left }) => left > 0);
        this._useBlock();
        if (this.opening && --this.opening.left <= 0) {
            this.opening.reject(new Error('No screen opened.'));
            this.opening = null;
        }
        this.state.screen = !!this.open && !this.open.foreign;
        if (this.open?.foreign) this.state.waiting_for = 'menu';
        else delete this.state.waiting_for;
        // the mod neither moves nor turns while the bot's screen is open
        const { keys, aim } = this;
        if (this.state.screen) Object.assign(this, { keys: [], aim: null });
        super.tick();
        if (this.state.screen && this.has_control) Object.assign(this, { keys, aim }); // the owner can have taken over in it
    }

    /** While the button is down the game clicks every 4 ticks. The server opens a screen for each click, in place of the last. */
    _useBlock() {
        const { target } = this.state;
        if (this.use_delay) this.use_delay--;
        if (this.has_control && !this.open && !this.use_delay && this.keys.includes('use') && target?.block) {
            this.use_delay = 4;
            this.uses++;
            const type = this.boxes[target.block.join()]?.length === 54 ? 'generic_9x6' : { crafting_table: 'crafting', chest: 'generic_9x3', barrel: 'generic_9x3', furnace: 'furnace' }[target.name];
            if (type && !this.stuck_lid) this.coming.push({ left: this.lag, type, at: target.block.join() });
        }
        for (const screen of this.coming) screen.left--;
        while (this.coming.length && this.coming[0].left < 0) {
            const { type, at } = this.coming.shift();
            this._leave();
            this.open = { type, box: this.boxes[at], foreign: !this.opening, unseen: this.late, ...(type === 'crafting' && { grid: this._box(9, []) }) };
            this.keys = [];
            this.opening?.resolve(this._show());
            this.opening = null;
        }
    }

    _smelt(box) {
        const [input, fuel, output] = box;
        const result = SMELTING[input.name];
        const can = input.count && (!output.count || (output.name === result && output.count < 64));
        if (!box.fire && can && fuel.count) {
            box.fire = Math.round(FUEL[fuel.name] * this.speed);
            box[1] = fuel.count > 1 ? { ...fuel, count: fuel.count - 1 } : REMAINS[fuel.name] ? { name: REMAINS[fuel.name], count: 1 } : { ...EMPTY };
        }
        if (!box.fire) return;
        box.fire--;
        if (!can || ++box.done < this.speed) return;
        box.done = 0;
        box[0] = input.count > 1 ? { ...input, count: input.count - 1 } : { ...EMPTY };
        box[2] = { name: result, count: output.count + 1 };
    }
}
