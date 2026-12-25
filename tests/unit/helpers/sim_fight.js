import { SimBody } from './sim_body.js';

// A simulated player among creatures that walk, hit, shoot and blow up at the speeds and distances of the game, on normal
// difficulty. It says whether a way of fighting is sound. Only a real client shows whether it works.

const KINDS = { // speed in blocks per tick
    zombie: { health: 20, speed: 0.1165, damage: 3, width: 0.6, height: 1.95, enemy: true },
    spider: { health: 16, speed: 0.198, damage: 2, width: 1.4, height: 0.9, enemy: true, angry: true },
    skeleton: { health: 20, speed: 0.1377, damage: 3, width: 0.6, height: 1.99, enemy: true, holds: 'bow' },
    creeper: { health: 20, speed: 0.1377, damage: 22, width: 0.6, height: 1.7, enemy: true },
    wolf: { health: 40, speed: 0.1, damage: 0, width: 0.6, height: 0.85, tame: true },
    villager: { health: 20, speed: 0, damage: 0, width: 0.6, height: 1.95 },
    player: { health: 20, speed: 0, damage: 0, width: 0.6, height: 1.8, player: 'Steve' },
};
const SWORDS = { iron_sword: [6, 12.5], stone_sword: [5, 12.5], wooden_sword: [4, 12.5] };
const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

export class SimFight extends SimBody {
    constructor(world, start, { items = [], mobs = [], health = 20, random = Math.random, clock = () => {} } = {}) {
        super(world, start);
        this.random = random;
        this.clock = clock; // called every tick, to let 50 ms pass: how long ago something was seen counts
        this.items = items;
        this.selected = 0;
        this.on_fire = this.in_lava = false;
        this.food = 20;
        this.health = health;
        this.charge = 100;
        this.strikes = this.shots = 0;
        this.hurt = { count: 0 };
        this.orders = null;
        this.blocking = 0;
        this.drawn = 0; // ticks of a bow
        this.unasked = 0; // bolts that left without the check for whom they would hit
        this.answers = []; // what the inventory was, on its way
        this.hits = []; // who was struck: {id, type, damage}
        this.arrows = [];
        this.flying = []; // the player's
        this.ticks = 0;
        this.mobs = mobs.map(({ type, ...at }, i) => ({ id: 100 + i, type, y: 64, wait: 0, red: 0, vx: 0, vz: 0, swell: 0, draw: 0, ...KINDS[type], ...at }));
    }

    get holding() {
        return this.items.find(({ slot }) => slot === this.selected)?.name;
    }

    tick() {
        if (!this.mobs || this.dead) return; // the first tick comes from within the constructor of SimBody
        this.clock();
        this.ticks++;
        const foe = this.orders && this.mobs.find(({ id }) => id === this.orders.id);
        if (foe && this._sees(foe)) this.aim = { point: { x: foe.x, y: Math.min(Math.max(this.player.pos.y + 1.62, foe.y + foe.height * 0.3), foe.y + foe.height * 0.85), z: foe.z } };
        this._mobs();
        const shield = this.has_control && this.keys.includes('use') && this.items.some(({ slot, name }) => slot === 40 && name === 'shield') && !/bow$/.test(this.holding);
        this.blocking = shield ? this.blocking + 1 : 0;
        const draws = this.has_control && this.keys.includes('use') && this.holding === 'bow' && !this.let_go;
        if (!this.keys.includes('use')) this.let_go = false;
        this.drawn = draws ? this.drawn + 1 : 0;
        if (this.drawn >= 20 && this.orders?.speed && foe && this._sees(foe) && this.arrows_left !== 0) {
            this.shots++;
            this.drawn = 0;
            this.let_go = true; // use counts again once it was up
            this.flying.push({ foe, ticks: Math.round(Math.hypot(foe.x - this.player.pos.x, foe.z - this.player.pos.z) / 2.5) });
        }
        this._crossbow(foe);
        for (const answer of this.answers) if (--answer.ticks === 0) answer.give();
        for (const arrow of this.flying) if (--arrow.ticks === 0 && !arrow.foe.gone) this._reach(arrow.foe, 8);
        const [damage, period] = SWORDS[this.holding] ?? [1, 5];
        this.charge = Math.min(this.charge + 1, period);
        this.strength = this.charge / period;
        if (this.has_control && foe && this.orders.strike && !shield && this.strength >= 0.95 && !foe.red && this._onIt(foe)) this._strike(foe, damage);
        super.tick();
    }

    /** Held for 25 ticks and let go it is loaded, and then the next press shoots. */
    _crossbow(foe) {
        const item = this.items.find(({ slot }) => slot === this.selected);
        if (item?.name !== 'crossbow' || !this.has_control) return;
        const use = this.keys.includes('use');
        const fire = () => {
            item.loaded = false;
            this.pull = 0;
            if (foe) this.flying.push({ foe, ticks: Math.max(1, Math.round(Math.hypot(foe.x - this.player.pos.x, foe.z - this.player.pos.z) / 3.15)) });
        };
        if (item.loaded && this.orders?.loaded && !use && foe && this._sees(foe)) {
            this.shots++;
            this.orders.loaded = false;
            fire();
        } else if (item.loaded && use && !this.used) {
            this.unasked++;
            fire();
        } else if (!item.loaded) {
            if (!use && this.pull >= 25) item.loaded = true;
            this.pull = use ? (this.pull ?? 0) + 1 : 0;
        }
        this.used = use;
    }

    _strike(foe, damage) {
        this.strikes++;
        this.charge = 0;
        const reached = [foe, ...this.holding ? this.mobs.filter(mob => mob !== foe && !mob.gone && Math.hypot(mob.x - foe.x, mob.z - foe.z) < 1.4) : []];
        for (const mob of reached) this._reach(mob, mob === foe ? damage : 1, mob === foe && this.sprinting ? 0.9 : 0.4);
    }

    _reach(mob, damage, push = 0.4) {
        const { x, z } = this.player.pos;
        this.hits.push({ id: mob.id, type: mob.type });
        mob.health -= damage;
        mob.red = 10;
        const away = Math.hypot(mob.x - x, mob.z - z) || 1;
        mob.vx = (mob.x - x) / away * push;
        mob.vz = (mob.z - z) / away * push;
        if (mob.health <= 0) mob.dying = mob.dying || 1;
    }

    _onIt(foe) {
        const { x, z } = this.player.pos;
        const away = Math.hypot(foe.x - x, foe.z - z);
        const off = Math.abs(wrap(Math.atan2(x - foe.x, foe.z - z) * 180 / Math.PI - this.yaw));
        return away < 2.9 + foe.width / 2 && Math.sin(off * Math.PI / 180) * away < foe.width / 2 - 0.05 && off < 90
            && !this.mobs.some(mob => mob !== foe && !mob.gone && Math.hypot(mob.x - x, mob.z - z) < away - 0.3 && Math.abs(wrap(Math.atan2(x - mob.x, mob.z - z) * 180 / Math.PI - this.yaw)) < 8);
    }

    _sees({ x, z }) {
        const { pos } = this.player;
        return Math.abs(wrap(Math.atan2(pos.x - x, z - pos.z) * 180 / Math.PI - this.yaw)) < 51;
    }

    _mobs() {
        const { pos, vel } = this.player;
        for (const mob of this.mobs) {
            if (mob.dying && ++mob.dying > 20) mob.gone = true;
            if (mob.dying) continue;
            if (mob.red) mob.red--;
            const dx = pos.x - mob.x, dz = pos.z - mob.z, away = Math.hypot(dx, dz) || 1e-3;
            let speed = mob.speed;
            if (!mob.enemy) speed = mob.still || away < 2 ? 0 : speed;
            if (mob.type === 'skeleton') {
                if (away < 15) speed = 0;
                if (mob.draw > 0 && ++mob.draw > 20) {
                    mob.draw = 0;
                    mob.wait = 40;
                    this.arrows.push({ x: pos.x + (this.random() - 0.5) * away * 0.06, z: pos.z + (this.random() - 0.5) * away * 0.06, ticks: Math.round(away / 1.6), damage: mob.damage, from: mob });
                } else if (!mob.draw && --mob.wait <= 0) mob.draw = 1;
            } else if (mob.type === 'creeper') {
                if (away < 3 || mob.swell > 0 && away < 7) mob.swell++;
                else mob.swell = Math.max(0, mob.swell - 1);
                if (mob.swell > 0) speed = 0;
                if (mob.swell >= 30) {
                    mob.gone = true;
                    if (away < 6) this._hurt(Math.max(1, Math.round((1 - away / 6) * mob.damage)), mob);
                }
            } else if (mob.damage && away < mob.width / 2 + 0.83 + 0.3 && --mob.wait <= 0) {
                mob.wait = 20;
                this._hurt(mob.damage, mob);
                if (!this.blocked) vel.x += dx / away * 0.4, vel.z += dz / away * 0.4;
            }
            const steps = away > 0.8 ? speed : 0;
            // they push each other apart
            for (const other of this.mobs) {
                const apart = Math.hypot(mob.x - other.x, mob.z - other.z);
                if (other !== mob && !other.gone && apart < mob.width) { mob.vx += (mob.x - other.x) * 0.1 + 0.01; mob.vz += (mob.z - other.z) * 0.1; }
            }
            mob.x += dx / away * steps + mob.vx;
            mob.z += dz / away * steps + mob.vz;
            mob.vx *= 0.6;
            mob.vz *= 0.6;
        }
        this.mobs = this.mobs.filter(({ gone }) => !gone);
        for (const arrow of this.arrows) if (--arrow.ticks === 0 && Math.hypot(arrow.x - pos.x, arrow.z - pos.z) < 0.55) this._hurt(arrow.damage, arrow.from);
        this.arrows = this.arrows.filter(({ ticks }) => ticks > 0);
        if (this.ticks % 4 === 0) this.memory.learn({ world: 'sim', dimension: 'overworld', types: [], cells: [], entities: this.mobs.filter(mob => this._sees(mob)).map(mob => this._told(mob)) });
    }

    _told({ id, type, x, y, z, width, height, enemy, tame, name_tag, holds, angry, player, dying, draw, swell }) {
        return { id, type, x, y, z, width, height, living: true, enemy, tame, name_tag, holds, angry, player, dying: !!dying || undefined, using: draw || undefined, swelling: swell ? swell / 30 : undefined };
    }

    _hurt(damage, mob) {
        const { pos } = this.player;
        const yaw = Math.atan2(pos.x - mob.x, mob.z - pos.z) * 180 / Math.PI;
        this.blocked = this.blocking > 5 && Math.abs(wrap(yaw - this.yaw)) < 90;
        if (this.blocked) return;
        this.health -= damage;
        this.hurt = { count: this.hurt.count + 1, from: yaw, kind: mob.player ? 'player' : 'mob', by: this._sees(mob) ? mob.id : undefined };
        if (this.health <= 0) {
            this.dead = true;
            this.failed = new Error('dead');
            this.emit('state', this._state()); // whoever waits for the next state learns it from the one after
        }
    }

    _state() {
        const seen = this.orders && this.mobs.find(mob => mob.id === this.orders.id && this._sees(mob));
        return { ...super._state(), health: this.health, charge: this.strength, strikes: this.strikes, shots: this.shots, hurt: { ...this.hurt }, food: this.food, on_fire: this.on_fire, in_lava: this.in_lava, using: this.blocking || this.drawn || this.pull || undefined,
            creature: seen ? this._told(seen) : undefined, target: null };
    }

    aimAt(point) { this.orders = null; return super.aimAt(point); }
    aimAlong(yaw, pitch) { this.orders = null; return super.aimAlong(yaw, pitch); }
    aimAtCreature(id, orders = {}) { return this._act(() => { this.orders = { id, ...orders }; }); }
    select(slot) { return this._act(() => { this.selected = slot; this.charge = 0; }); }
    view() { return Promise.resolve({ blocks: {}, entities: this.mobs.filter(mob => this._sees(mob)).map(mob => this._told(mob)) }); }
    inventory() {
        const now = { items: this.items.map(item => ({ ...item })), selected: this.selected };
        // the answer takes a moment, and is then of a moment ago
        return this.late ? new Promise(resolve => { this.answers.push({ ticks: 2, give: () => { resolve(now); } }); }) : Promise.resolve(now);
    }
}
