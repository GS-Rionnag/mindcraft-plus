import { SimBody } from './sim_body.js';

// A simulated player among creatures that walk, hit, shoot and blow up at the speeds and distances of the game, on normal
// difficulty. It says whether a way of fighting is sound. Only a real client shows whether it works.

const KINDS = { // speed in blocks per tick
    zombie: { health: 20, speed: 0.1165, damage: 3, width: 0.6, height: 1.95, enemy: true },
    spider: { health: 16, speed: 0.198, damage: 2, width: 1.4, height: 0.9, enemy: true, angry: true },
    skeleton: { health: 20, speed: 0.1377, damage: 3, width: 0.6, height: 1.99, enemy: true, holds: 'bow' },
    creeper: { health: 20, speed: 0.1377, damage: 22, width: 0.6, height: 1.7, enemy: true },
    wolf: { health: 40, speed: 0.1, damage: 0, width: 0.6, height: 0.85, tame: true },
    cow: { health: 10, speed: 0, damage: 0, width: 0.9, height: 1.4 },
    iron_golem: { health: 100, speed: 0.1, damage: 7, width: 1.4, height: 2.7 },
    villager: { health: 20, speed: 0, damage: 0, width: 0.6, height: 1.95 },
    player: { health: 20, speed: 0, damage: 0, width: 0.6, height: 1.8, player: 'Steve' },
};
const AIR = 300; // ticks under water
const UNDER_WATER = 7; // blocks an arrow gets there
const LEAD = 2 / 11 * 20; // ticks
const SWEEP = 1.4, SWEEP_NOW = 1.1, REMEMBERED = 60, LOST = 10; // as Motor.java and Spared.java have them
const SWORDS = { diamond_sword: [7, 12.5], iron_sword: [6, 12.5], stone_sword: [5, 12.5], wooden_sword: [4, 12.5] };
const AXES = { iron_axe: [9, 22.2], stone_axe: [9, 25] };
const SHOWS = 3; // ticks until the player sees what a blow did. Then it flies up and back for a dozen, as recorded in the real client
const THROWN = 0.17, THROWN_RUNNING = 0.36; // blocks in the first tick of that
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
        this.air = AIR;
        this.drowned = 0; // health
        this.unasked = 0; // arrows and bolts that left without the check for whom they would hit
        this.loose = []; // arrows that left because the button was let go of: {drawn, met}, who stood in line
        this.last_seen = new Map(); // id: {x, z, at}, of those to spare
        this.unseen = 0;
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
        if (foe && this._sees(foe)) {
            // as Motor.java, as far ahead as the view is behind
            const off = { id: foe.id, x: foe.x - this.player.pos.x, z: foe.z - this.player.pos.z };
            const was = this.off?.id === foe.id ? this.off : off;
            this.off = off;
            this.goes = this.goes?.id === foe.id ? this.goes : { id: foe.id, x: 0, z: 0 };
            for (const axis of ['x', 'z']) this.goes[axis] = (this.goes[axis] + off[axis] - was[axis]) / 2;
            this.aim = { point: { x: foe.x + this.goes.x * LEAD, y: Math.min(Math.max(this.player.pos.y + 1.62, foe.y + foe.height * 0.4), foe.y + foe.height * 0.65), z: foe.z + this.goes.z * LEAD } };
        }
        this._mobs();
        this._follow(foe);
        const shield = this.has_control && this.keys.includes('use') && this.items.some(({ slot, name }) => slot === 40 && name === 'shield') && !/bow$/.test(this.holding);
        this.blocking = shield ? this.blocking + 1 : 0;
        const draws = this.has_control && this.keys.includes('use') && this.holding === 'bow' && !this.let_go;
        if (!this.keys.includes('use')) this.let_go = false;
        // the game shoots when the button comes up with the bow still in hand, whoever asked for that
        if (this.drawn >= 3 && !draws && this.has_control && this.holding === 'bow') this._loose();
        this.drawn = draws ? this.drawn + 1 : 0;
        if (this.drawn >= 20 && this.orders?.speed && foe && this._sees(foe) && !this._inLine(this._spared(), foe, 12).length) {
            this.shots++;
            this.drawn = 0;
            this.let_go = true; // use counts again once it was up
            this._fly(foe, 2.5);
        }
        this._crossbow(foe);
        for (const answer of this.answers) if (--answer.ticks === 0) answer.give();
        for (const arrow of this.flying) if (--arrow.ticks === 0 && !arrow.foe.gone) this._reach(arrow.foe, 8);
        const { onGround, pos } = this.player;
        // as Jump.java has it
        const went = pos.y - (this.before ?? pos.y);
        this.stopped = !onGround && this.rise > 0 && went < this.rise - 0.01;
        this.rise = onGround ? 0.42 : this.stopped ? 0 : (went - 0.08) * 0.98;
        this.sinks = went < 0;
        this.before = pos.y;
        if (onGround) this.stood = pos.y;
        const [damage, period] = SWORDS[this.holding] ?? AXES[this.holding] ?? [1, 5];
        this.charge = Math.min(this.charge + 1, period);
        this.strength = this.charge / period;
        this.beside = !!foe && this._isBeside(foe);
        if (this.has_control && foe && this.orders?.strike && !shield && this.strength >= 0.95 && !foe.red && this._isTime() && this._onIt(foe) && this._free()) this._strike(foe, damage);
        super.tick();
    }

    _underWater() {
        const { x, y, z } = this.player.pos;
        return !!this.world.kind(...[x, y + 1.62, z].map(Math.floor)).seen.liquid;
    }

    _breathe() {
        this.air = this._underWater() ? this.air - 1 : AIR;
        if (this.air > 0 || this.air % 20) return;
        this.drowned += 2;
        this.harm(2, 'drown');
    }

    /** Hurts without a blow, as poison, hunger and fire do. */
    harm(damage, kind) {
        this.health -= damage;
        this.hurt_at = this.ticks;
        this.hurt = { count: this.hurt.count + 1, kind };
        if (this.health <= 0) this._die();
    }

    _die() {
        this.dead = true;
        this.failed = new Error('dead');
        this.emit('state', this._state()); // whoever waits for the next state learns it from the one after
    }

    _fly(foe, speed) {
        const away = Math.hypot(foe.x - this.player.pos.x, foe.z - this.player.pos.z);
        if (this._underWater() && away > UNDER_WATER) return;
        this.flying.push({ foe, ticks: Math.max(1, Math.round(away / speed)) });
    }

    /** The mod lets go of a creature that is out of view for a while, and with it of the order to hit it. */
    _follow(foe) {
        for (const id of this.orders?.spare ?? []) {
            const mob = this.mobs.find(other => other.id === id);
            if (mob && this._sees(mob)) this.last_seen.set(id, { id, type: mob.type, width: mob.width, x: mob.x, z: mob.z, at: this.ticks });
        }
        if (!this.orders) return;
        this.unseen = foe && !foe.hidden && this._sees(foe) ? 0 : this.unseen + 1;
        if (this.unseen > LOST) {
            this.orders = null;
            this.aim = null;
            this.unseen = 0;
        }
    }

    /** Whether the server may have it on the ground when a blow gets there. */
    _lands() {
        const { vel, pos } = this.player;
        return this.sinks && pos.y + (vel.y - 0.08) * 0.98 <= (this.stood ?? 64) + 0.01;
    }

    _falls() {
        return !this.player.onGround && this.sinks && !this._lands();
    }

    /** The mod waits for the way down, and further down with nobody to spare beside the enemy. */
    _isTime() {
        const { onGround, isInWater, pos } = this.player;
        return onGround || isInWater || (this.beside ? this.sinks || this.stopped : this.sinks && pos.y < (this.stood ?? 64) + 0.55);
    }

    _spared() {
        return (this.orders?.spare ?? []).map(id => this.last_seen.get(id)).filter(last => last && this.ticks - last.at < REMEMBERED);
    }

    /** Whether the sweep of a sword reaches one to spare, where it was seen last. */
    _isBeside(foe) {
        return !!SWORDS[this.holding] && (this._bystander(foe) || this._spared().some(({ x, z, width, at }) => {
            const room = SWEEP + (foe.width + width) / 2 + (this.ticks > at ? 0.6 : 0);
            return Math.abs(x - foe.x) < room && Math.abs(z - foe.z) < room;
        }));
    }

    /** The mod holds a sweep back for others too, seen or not, and does not say so. */
    _bystander(foe) {
        const known = [foe.id, ...this.orders?.fair ?? []];
        const { x, z } = this.player.pos;
        return this.mobs.some(mob => {
            const room = SWEEP_NOW + (foe.width + mob.width) / 2;
            return !known.includes(mob.id) && !mob.gone && !mob.dying && (!mob.enemy || mob.named) && Math.abs(mob.x - foe.x) < room && Math.abs(mob.z - foe.z) < room && Math.hypot(mob.x - x, mob.z - z) < 3.1;
        });
    }

    /** A blow in the air has no sweep. */
    _free() {
        return !this.beside || !this.player.onGround && !this._lands();
    }

    /** Those of a list that are near the way of an arrow along the view. */
    _inLine(list, foe, past = 0) {
        const { x, z } = this.player.pos;
        const way = { x: -Math.sin(this.yaw * Math.PI / 180), z: Math.cos(this.yaw * Math.PI / 180) };
        const far = foe ? Math.hypot(foe.x - x, foe.z - z) + past : 30;
        return list.filter(mob => {
            const ahead = (mob.x - x) * way.x + (mob.z - z) * way.z;
            return ahead > 0 && ahead < far && Math.abs((mob.x - x) * way.z - (mob.z - z) * way.x) < mob.width / 2 + (past ? 1 : 0.2);
        });
    }

    _loose() {
        this.unasked++;
        const met = this._inLine(this.mobs.filter(({ gone, dying }) => !gone && !dying)).sort((a, b) => Math.hypot(a.x - this.player.pos.x, a.z - this.player.pos.z) - Math.hypot(b.x - this.player.pos.x, b.z - this.player.pos.z));
        this.loose.push({ drawn: this.drawn, met: met.map(({ type }) => type) });
        if (met[0]) this._reach(met[0], 4);
    }

    /** Held for 25 ticks and let go it is loaded, and then the next press shoots. */
    _crossbow(foe) {
        const item = this.items.find(({ slot }) => slot === this.selected);
        if (item?.name !== 'crossbow' || !this.has_control) return;
        const use = this.keys.includes('use') && !item.loaded; // the mod does not press it with a bolt in it
        const fire = () => {
            item.loaded = false;
            this.pull = 0;
            if (foe) this._fly(foe, 3.15);
        };
        if (item.loaded && this.orders?.loaded && !use && foe && this._sees(foe)) {
            this.shots++;
            this.orders.loaded = false;
            fire();
        } else if (item.loaded && use && !this.used) {
            this.unasked++;
            fire();
        } else if (!item.loaded) {
            if (this.pull >= (this.loads ?? 25)) item.loaded = true; // while the button is held yet
            this.pull = use ? (this.pull ?? 0) + 1 : 0;
        }
        this.used = use;
    }

    _strike(foe, damage) {
        this.strikes++;
        const { strength } = this;
        damage *= 0.2 + 0.8 * strength ** 2;
        this.charge = 0;
        if (this._falls() && !this.sprinting && !this.player.isInWater) {
            damage *= 1.5;
            this.criticals = (this.criticals ?? 0) + 1;
        }
        const reached = [foe, ...SWORDS[this.holding] && strength > 0.9 && !this.sprinting && (this.player.onGround || this._lands()) ? this.mobs.filter(mob => mob !== foe && !mob.gone && this._isSwept(mob, foe)) : []];
        for (const mob of reached) this._reach(mob, mob === foe ? damage : 1, mob === foe && this.sprinting ? THROWN_RUNNING : THROWN);
    }

    /** As the game has it: a block around the box of the one that is hit, and within three of the player. */
    _isSwept(mob, foe) {
        const { x, z } = this.player.pos, room = 1 + (foe.width + mob.width) / 2;
        return Math.abs(mob.x - foe.x) < room && Math.abs(mob.z - foe.z) < room && Math.hypot(mob.x - x, mob.z - z) < 3;
    }

    _reach(mob, damage, push = THROWN) {
        const { x, z } = this.player.pos;
        this.hits.push({ id: mob.id, type: mob.type });
        mob.health -= damage;
        mob.red = 10;
        const away = Math.hypot(mob.x - x, mob.z - z) || 1;
        mob.thrown = { in: SHOWS, x: (mob.x - x) / away * push, z: (mob.z - z) / away * push, up: 0.4, high: 0 };
        if (mob.health <= 0) mob.dying = mob.dying || 1;
    }

    _onIt(foe) {
        const { x, z } = this.player.pos;
        const away = Math.hypot(foe.x - x, foe.z - z);
        const off = Math.abs(wrap(Math.atan2(x - foe.x, foe.z - z) * 180 / Math.PI - this.yaw));
        if (foe.fenced?.(this.player.pos)) return false; // something stands between, though it is seen over that
        const eye = this.player.pos.y + 1.62, up = Math.max(0, eye - foe.y - foe.height, foe.y - eye);
        return away < Math.sqrt(Math.max(0, 2.9 ** 2 - up ** 2)) + foe.width / 2 && Math.sin(off * Math.PI / 180) * away < foe.width / 2 - 0.05 && off < 90
            && !this.mobs.some(mob => mob !== foe && !mob.gone && Math.hypot(mob.x - x, mob.z - z) < away - 0.3 && Math.abs(wrap(Math.atan2(x - mob.x, mob.z - z) * 180 / Math.PI - this.yaw)) < 8);
    }

    _sees({ x, z, hidden }) {
        if (hidden) return false;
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
            mob.y = this._floor(mob);
            if (mob.thrown && --mob.thrown.in < 0) {
                const { thrown } = mob;
                mob.x += thrown.x;
                mob.z += thrown.z;
                thrown.high += thrown.up;
                thrown.up = (thrown.up - 0.08) * 0.98;
                thrown.x *= 0.91;
                thrown.z *= 0.91;
                if (thrown.high > 0) {
                    mob.y += thrown.high;
                    continue;
                }
                mob.thrown = null;
            }
            let speed = mob.speed * (this.world.kind(...[mob.x, mob.y, mob.z].map(Math.floor)).seen.liquid ? 0.5 : 1);
            if (!mob.enemy && !mob.damage) speed = mob.still || away < 2 ? 0 : speed;
            if (mob.type === 'skeleton') {
                if (away < 15) speed = 0;
                if (mob.draw > 0 && ++mob.draw > 20) {
                    mob.draw = 0;
                    mob.wait = 40;
                    this.arrows.push({ x: pos.x + (this.random() - 0.5) * away * 0.06, z: pos.z + (this.random() - 0.5) * away * 0.06, ticks: Math.round(away / 1.6), damage: mob.damage, from: mob });
                } else if (!mob.draw && --mob.wait <= 0) mob.draw = 1;
            } else if (mob.type === 'creeper') {
                mob.lit = away < 3 || !!mob.lit && away < 7; // once it goes out, it lights again only from near by
                mob.swell = Math.max(0, mob.swell + (mob.lit ? 1 : -1));
                if (mob.lit) speed = 0;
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

    /** The height of the ground where one stands, through water. */
    _floor({ x, y, z }) {
        for (let at = Math.floor(y) + 1; at > y - 5; at--) if (this.world.kind(Math.floor(x), at, Math.floor(z)).boxes.length) return at + 1;
        return y;
    }

    // a name is drawn only from near by, and the mod says of others just that there is one
    _told({ id, type, x, y, z, width, height, enemy, tame, baby, name_tag, holds, angry, player, dying, draw, swell }) {
        return { id, type, x, y, z, width, height, living: true, enemy, tame, baby, named: name_tag !== undefined || undefined, holds, angry, player, dying: !!dying || undefined, using: draw || undefined, swelling: swell ? swell / 30 : undefined };
    }

    _hurt(damage, mob) {
        const { pos } = this.player;
        const yaw = Math.atan2(pos.x - mob.x, mob.z - pos.z) * 180 / Math.PI;
        this.blocked = this.blocking > 5 && Math.abs(wrap(yaw - this.yaw)) < 90;
        if (this.blocked || this.ticks - this.hurt_at < 10) return; // it is red yet
        this.hurt_at = this.ticks;
        this.health -= damage;
        this.hurt = { count: this.hurt.count + 1, from: yaw, kind: mob.type === 'creeper' ? 'explosion' : mob.type === 'skeleton' ? 'arrow' : mob.player ? 'player' : 'mob', by: this._sees(mob) ? mob.id : undefined };
        if (this.health <= 0) this._die();
    }

    _state() {
        const seen = this.orders && this.mobs.find(mob => mob.id === this.orders.id && this._sees(mob));
        return { ...super._state(), health: this.health, charge: this.strength, strikes: this.strikes, shots: this.shots, hurt: { ...this.hurt, ago: this.hurt_at === undefined ? undefined : this.ticks - this.hurt_at }, food: this.food, on_fire: this.on_fire, in_lava: this.in_lava, using: this.blocking || this.drawn || this.pull || undefined,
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
