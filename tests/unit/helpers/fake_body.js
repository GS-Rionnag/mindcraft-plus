import { EventEmitter } from 'node:events';
import { Notebook } from '../../../src/body/remember/notebook.js';

/** A flat world of grass at y 63, with changes as {'x,y,z': name or null for not seen}. Feet are at 64. */
export const world = (changes = {}) => (x, y, z) => {
    const change = changes[`${x},${y},${z}`];
    if (change === null) return null;
    const name = change ?? (y <= 63 ? 'grass_block' : 'air');
    if (name === 'air' || name === 'short_grass') return { x, y, z, name };
    if (name === 'water' || name === 'lava') return { x, y, z, name, liquid: true };
    return { x, y, z, name, bottom: 0, top: name.endsWith('_slab') ? 0.5 : name.endsWith('_fence') ? 1.5 : 1 };
};

export const START = { x: 0.5, y: 64, z: 0.5 };
export const SOUTH = { x: 0, z: 1 };

/** Everything but what the world says was not seen. */
class FakeMemory extends EventEmitter {
    constructor(world) {
        super();
        this.world = world;
        this.entities = [];
        this.learned = 0;
    }
    get(x, y, z) { return this.world(x, y, z) ?? undefined; }
    get names() { return []; }
    nearest() { return undefined; }
    all() { return []; }
    sawBeyond() { return true; }
    entity(id) { return this.entities.find(entity => entity.id === id); }
}

/** A body in a small simulated world. */
export class FakeBody extends EventEmitter {
    constructor({ blocks = {}, view = { blocks: {}, entities: [] } } = {}) {
        super();
        this.world = world(blocks);
        this.seen = view;
        this.state = { ...START, eye: 65.62, yaw: 0, pitch: 0, on_ground: true, air: 300, health: 20, food: 20 };
        this.keys = [];
        this.has_control = false;
        this.log = [];
        this.memory = new FakeMemory(this.world);
        this.notes = new Notebook(null, (x, y, z) => this.memory.get(x, y, z));
        this.notes.enter('single:fake', 'overworld');
        this.timer = setInterval(() => this.tick(), 1);
    }

    tick() {
        const { state } = this;
        if (this.aim) Object.assign(state, this.aim(state));
        state.aimed = !!this.aim;
        if (this.has_control && !state.waiting_for && this.keys.includes('forward')) {
            const speed = this.keys.includes('sprint') ? 0.28 : 0.2;
            state.x -= Math.sin(state.yaw * Math.PI / 180) * speed;
            state.z += Math.cos(state.yaw * Math.PI / 180) * speed;
        }
        this.emit('state', { ...state });
    }

    nextState() { return new Promise(resolve => { this.once('state', resolve); }); }
    view() { return Promise.resolve(this.seen); }
    blocksAt(positions) { return Promise.resolve(positions.map(at => this.world(...at)).filter(block => block)); }
    aimAt({ x, z }) { return this._act('aimAt', () => { this.aim = s => ({ yaw: Math.atan2(-(x - s.x), z - s.z) * 180 / Math.PI }); }); }
    aimAlong(yaw) { return this._act('aimAlong', () => { this.aim = () => ({ yaw }); }); }
    /** It is at the end at once. */
    lookRound({ turn }) { const yaw = this.state.yaw + turn; return this._act('lookRound', () => { this.aim = () => ({ yaw }); }); }
    hold(keys) { return this._act('hold', () => { this.keys = keys; }); }
    takeControl(driver) { this.has_control = true; this.log.push('take'); this.driver = driver; return Promise.resolve(); }
    releaseControl() { this.owner('released'); return Promise.resolve(); }

    _act(name, act) {
        if (!this.has_control) return Promise.reject(new Error('The owner has control.'));
        act();
        return Promise.resolve();
    }

    /** The owner takes control, as the mod does it: every key is let go first. */
    owner(reason) {
        this.keys = [];
        this.has_control = false;
        this.emit('control', { bot: false, reason });
    }
}
