import { ScreenBody } from './screen_body.js';

const NONE = { count: 0 };
const SEEN_EVERY = 4;
const REACH = 3;

/**
 * A ScreenBody with creatures to click on, a villager that trades by the game's rules, and blocks that tools change.
 * creatures: [{id, type, x, y, z, height, walks: [dx, dz] a state, offers, player}]. An offer is {costs: [[name, count]],
 * result: [name, count], left}. deny: the server takes back every trade. deaf: it takes no click, as one that sleeps or that
 * somebody else trades with, and the game uses what is in both hands: that is noted in wasted.
 */
export class MarketBody extends ScreenBody {
    constructor({ creatures = [], sources = [], deny = false, ...options }) {
        super(options);
        const plain = this.world;
        this.world = (x, y, z) => {
            const block = plain(x, y, z);
            return block?.name === 'water' && sources.includes(`${x},${y},${z}`) ? { ...block, source: true } : block;
        };
        Object.assign(this, { creatures, deny, states: 0, seen_now: [], pay: [], chosen: 0, entity_uses: [], wasted: [], clicked: [] });
        Object.defineProperty(this.memory, 'entities', { get: () => [...this.seen_now, ...this.drops.map(drop => ({ ...drop, seen_at: Date.now() }))] });
        this.memory.nearest = () => undefined;
    }

    async view() {
        const { blocks } = await super.view();
        const { x, y, z } = this.state;
        for (let dx = -7; dx <= 7; dx++) for (let dy = -3; dy <= 3; dy++) for (let dz = -7; dz <= 7; dz++) {
            const at = [Math.floor(x) + dx, Math.floor(y) + dy, Math.floor(z) + dz];
            if (this.at(at) === 'water') (blocks.water ??= { count: 0, nearest: [] }).nearest.push(at);
        }
        return { blocks, entities: [...this.creatures.map(({ walks, offers, ...entity }) => entity), ...this.drops.map(drop => ({ ...drop }))] };
    }

    tick() {
        if (!this.creatures) return super.tick(); // the timer of FakeBody
        for (const creature of this.creatures) if (creature.walks && !this.open) [creature.x, creature.z] = [creature.x + creature.walks[0], creature.z + creature.walks[1]];
        if (this.states++ % SEEN_EVERY === 0) this.seen_now = this.creatures.map(({ walks, offers, ...entity }) => ({ ...entity, seen_at: Date.now() }));
        const { point, state } = this;
        const on = point && this.creatures.find(({ x, y, z, height }) => Math.hypot(point[0] - x, point[2] - z) < 0.3 && point[1] >= y && point[1] <= y + height &&
            Math.hypot(x - state.x, z - state.z) < REACH);
        this.blocker = on ? { entity: on.id } : null;
        const pressed = this.has_control && !this.open && this.keys.includes('use');
        if (pressed && !this.was_pressed) this._click_on(on);
        this.was_pressed = pressed;
        return super.tick();
    }

    _held() {
        return this.items.find(({ slot }) => slot === this.selected);
    }

    _swap(held, name) {
        held.count--;
        if (!held.count) this.items.splice(this.items.indexOf(held), 1);
        this.give(name);
    }

    _click_on(creature) {
        const held = this._held();
        this.clicked.push([creature ? creature.type : 'no creature', held?.name].join());
        if (creature?.deaf) return void this.wasted.push(...[held, this._own(40)].filter(item => item?.count).map(({ name }) => name));
        if (creature?.type.endsWith('_minecart')) this.open = { type: 'generic_9x3', foreign: true, box: this._box(27, []) };
        if (creature) {
            this.entity_uses.push([creature.id, held?.name].join());
            if (creature.type === 'cow' && held?.name === 'bucket') this._swap(held, 'milk_bucket');
            if (creature.type === 'sheep' && held?.name === 'shears' && !creature.sheared) {
                creature.sheared = true;
                this.drops.push({ id: 900 + creature.id, type: 'item', item: 'white_wool', x: creature.x, y: creature.y, z: creature.z, height: 0.25, age: 0, stuck: true });
            }
            if (creature.offers) {
                this.trader = creature;
                this.pay = [{ ...NONE }, { ...NONE }];
                this.open = { type: 'merchant', foreign: !this.opening };
                this.opening?.resolve(this._show());
                this.opening = null;
            }
            return;
        }
        const at = this.point?.map(Math.floor);
        const name = at && this.at(at);
        if (held?.name === 'bucket' && name === 'water' && this.world(...at).source) this._swap(held, 'water_bucket');
        if (held?.name.endsWith('_hoe') && ['dirt', 'grass_block'].includes(name)) this.changes[at.join()] = 'farmland';
    }

    // ---- the trader's screen ----

    _slots() {
        if (this.open.type !== 'merchant') return super._slots();
        const own = (slot, container) => ({ container, get: () => this._own(slot), set: stack => this._setOwn(slot, stack), takes: () => true, limit: 64 });
        const pay = (i) => ({ container: 'payment', get: () => this.pay[i], set: stack => { this.pay[i] = stack; }, takes: () => true, limit: 64 });
        return [pay(0), pay(1), { container: 'result', get: () => this._offered(), takes: () => false, limit: 64 },
            ...Array.from({ length: 27 }, (_, i) => own(i + 9, 'inventory')), ...Array.from({ length: 9 }, (_, i) => own(i, 'hotbar'))];
    }

    /** The first offer the payment is enough for, or the one that was chosen. */
    _bought() {
        const enough = ({ costs, left }) => left > 0 && costs.every(([name, count], i) => this.pay[i].name === name && this.pay[i].count >= count) && (costs.length > 1 || !this.pay[1].count);
        const { offers } = this.trader;
        return this.chosen > 0 ? [offers[this.chosen]].find(enough) : offers.find(enough);
    }

    _offered() {
        const offer = this._bought();
        return offer ? { name: offer.result[0], count: offer.result[1] } : { ...NONE };
    }

    _show() {
        const screen = super._show();
        if (this.open?.type !== 'merchant') return screen;
        const stack = ([name, count]) => ({ name, count, max: 64, kind: name, plain: true });
        return { ...screen, offers: this.trader.offers.map(({ costs, result, left }) => ({ costs: costs.map(stack), result: stack(result), out_of_stock: left <= 0 })) };
    }

    clickOffer(index) {
        if (!this.has_control || this.open?.type !== 'merchant') return Promise.reject(new Error('No screen of yours is open.'));
        this.chosen = index;
        this._refund();
        const { costs } = this.trader.offers[index];
        costs.forEach(([name], i) => {
            for (const item of [...this.items]) {
                if (item.name !== name) continue;
                const put = Math.min(item.count, 64 - this.pay[i].count);
                this.pay[i] = put ? { name, count: this.pay[i].count + put } : this.pay[i];
                item.count -= put;
                if (!item.count) this.items.splice(this.items.indexOf(item), 1);
            }
        });
        return Promise.resolve(this._show());
    }

    _refund() {
        this.pay = this.pay.map(stack => {
            if (stack.count) {
                const left = this._insert(stack, super._slots.call({ ...this, open: {}, _own: slot => this._own(slot), _setOwn: (slot, it) => this._setOwn(slot, it) }));
                if (left.count) this._drop(left);
            }
            return { ...NONE };
        });
    }

    _takeResult(slots, shift) {
        if (this.open.type !== 'merchant') return super._takeResult(slots, shift);
        const offer = this._bought();
        if (!offer || this.deny) return undefined;
        const [name, count] = offer.result;
        if (this.cursor.count && (this.cursor.name !== name || this.cursor.count + count > 64)) return undefined;
        offer.costs.forEach(([, cost], i) => { this.pay[i] = this.pay[i].count > cost ? { ...this.pay[i], count: this.pay[i].count - cost } : { ...NONE }; });
        offer.left--;
        this.cursor = { name, count: this.cursor.count + count };
        return undefined;
    }

    _leave() {
        if (this.open?.type === 'merchant') this._refund();
        super._leave();
    }
}
