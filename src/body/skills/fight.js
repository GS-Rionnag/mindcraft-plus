import { along, step, wayOut } from './footwork.js';
import { hitsAt, isShooter, isThreat, kitOf, reachTo, spared, toSpare } from './foes.js';
import { lineOver } from './ground.js';
import { distance, flatDistance, settle, yawTo } from './look.js';
import { travelTo } from './walk.js';

// Fighting. The mod keeps the view on the creature and clicks when that hits. What is decided here, 20 times a second, is whom to
// face, with what, and where to step: in when the weapon is ready, out while it is not.

const FRESH_MS = 450; // creatures in view are told of five times a second
const LOST_MS = 4000; // out of view for longer than this, one that was fought is gone
export const LOW_HEALTH = 6;
const NOTICE = 16; // blocks at which another enemy matters
const HURT_AGAIN = 10; // states in which a second hit does nothing
const CREEPER_OUT = 7.3; // blocks from which it goes out again
const CREEPER_LIGHTS = 3; // blocks at which it lights
const CREEPER_MS = 6000; // one that went out of view is still coming for so long
const CREEPER_PACE = 2.6; // blocks a second
const SHOOT_FROM = 6; // blocks. Nearer than this a bow is too slow
const DRAW_STATES = 80; // of a bow that finds no free way
const NO_WAY = 3; // journeys that led nowhere
const MAX_STATES = 20 * 180;
const REACTS = /chest|barrel|shulker|furnace|smoker|table|anvil|door|gate|button|lever|bed$|sign|cake|bell|jukebox|note_block|repeater|comparator|hopper|dispenser|dropper|pot$|beacon|lectern|candle|frame|log$|wood$|stem$|hyphae$|copper/;

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const nameOf = (entity) => entity.player ?? entity.type;

/** Lets another skill go on until something comes up. */
class CutShort extends Error {}
function cutShort(ctx, comesUp) {
    const own = Object.create(ctx);
    own.nextState = async () => {
        const state = await ctx.nextState();
        if (comesUp(state)) throw new CutShort();
        return state;
    };
    return own;
}

/** The hands and feet in a fight: they ask only for what is new, and do not wait for the answers, which would cost ticks. */
class Stance {
    constructor(ctx) {
        this.ctx = ctx;
        this.body = ctx.body;
        this.held = null;
        this.aimed = null;
        this.keys = [];
    }

    _ask(promise) {
        promise.catch(error => { this.error ??= error; });
    }

    async next() {
        const state = await this.ctx.nextState();
        if (this.error) throw this.error;
        return state;
    }

    hold(keys) {
        const text = [...keys].sort().join();
        this.keys = keys;
        if (text === this.held) return;
        this.held = text;
        this._ask(this.body.hold(keys));
    }

    face(id, orders = {}) {
        const text = JSON.stringify([id, orders]);
        if (text === this.aimed) return;
        this.aimed = text;
        this._ask(this.body.aimAtCreature(id, orders));
    }

    along(yaw, pitch) {
        if (Array.isArray(this.aimed) && Math.abs(wrap(yaw - this.aimed[0])) < 6 && Math.abs(pitch - this.aimed[1]) < 4) return;
        this.aimed = [yaw, pitch];
        this._ask(this.body.aimAlong(yaw, pitch));
    }

    /** Something else had the body meanwhile. */
    forget() {
        this.held = this.aimed = null;
    }
}

export class Fight {
    /**
     * @param {function(Object): boolean} wanted - whether an entity is one to fight, of those in view.
     * @param {Object} [options]
     * @param {number} [options.low] - the health at which to give up.
     * @param {function(Object, number): boolean} [options.also] - who else is fought when it comes near, by entity and distance.
     */
    constructor(ctx, wanted, { low = LOW_HEALTH, also } = {}) {
        this.ctx = ctx;
        this.body = ctx.body;
        this.memory = ctx.body.memory;
        this.wanted = wanted;
        this.low = low;
        this.also = also ?? ((entity, away) => isThreat(entity, away, this.hurt_by) && away < NOTICE);
        this.stance = new Stance(ctx);
        this.killed = []; // names
        this.fought = new Map(); // id: name, of those that were hit
        this.target = null;
        this.target_seen = 0;
        this.since_strike = 100;
        this.states = 0;
        this.no_way = 0;
        this.side = 1;
        this.left_alone = new Map(); // id: why
    }

    async start() {
        this.state = await this.stance.next();
        this.strikes = this.state.strikes;
        this.shots = this.state.shots;
        this.hurts = this.state.hurt?.count ?? 0;
        this.health = this.state.health;
        await this.look();
    }

    /** What there is to fight with, as it is now. */
    async look() {
        const { items, selected } = await this.body.inventory();
        this.ctx.check();
        this.kit = kitOf(items, selected);
        this.selected = selected;
    }

    /** Takes a slot in hand without waiting for it. */
    take(slot) {
        if (this.selected === slot) return;
        this.selected = slot;
        this.stance._ask(this.body.select(slot));
    }

    /** Those in view or just gone out of it, with away. */
    around() {
        const now = Date.now();
        return this.memory.entities.filter(({ living, seen_at, type, dying }) => living && now - seen_at < (type === 'creeper' && !dying ? CREEPER_MS : 1200))
            .map(entity => entity.id === this.state.creature?.id ? { ...entity, ...this.state.creature } : entity)
            .map(entity => ({ ...entity, away: flatDistance(entity, this.state), fresh: now - entity.seen_at < FRESH_MS || entity.id === this.state.creature?.id }))
            // nobody sees it come, so it is taken to be as near as it can be by now
            .map(entity => entity.type === 'creeper' && !entity.fresh ? { ...entity, away: Math.max(1, entity.away - (now - entity.seen_at) / 1000 * CREEPER_PACE) } : entity);
    }

    /**
     * Fights until none is left that is wanted, or it has to stop.
     * @param {number} [num] - how many of the wanted to kill.
     * @returns {Promise<{ended: 'killed' | 'gone' | 'hurt' | 'no way' | 'too long', name}>}
     */
    async run(num = 1) {
        await this.start();
        try {
            for (;;) {
                const ended = this._decide(num);
                if (ended) return ended;
                if (this.way) await this._goNear();
                this.state = await this.stance.next();
                this._notice();
                if (++this.states % 12 === 0) this.stance._ask(this.look());
                if (this.states > MAX_STATES) return { ended: 'too long', name: this.name };
            }
        } finally {
            if (this.body.has_control) await this.body.hold([]).catch(() => {});
        }
    }

    /** What the last state tells: hits given and taken, and who fell. */
    _notice() {
        const { state } = this;
        this.since_strike++;
        if (state.strikes !== this.strikes) {
            this.strikes = state.strikes;
            this.since_strike = 0;
            if (this.target) this.fought.set(this.target.id, nameOf(this.target));
        }
        if (state.shots !== this.shots) {
            this.shots = state.shots;
            this.drawn_for = 0;
            if (this.target) this.fought.set(this.target.id, nameOf(this.target));
        }
        if (state.hurt && state.hurt.count !== this.hurts) {
            this.hurts = state.hurt.count;
            this.hurt_from = state.hurt.from;
            this.hurt_by = state.hurt.by ?? this.hurt_by;
            this.hurt_ago = 0;
        } else {
            this.hurt_ago = (this.hurt_ago ?? 1000) + 1;
        }
        for (const entity of this.around()) {
            if (!entity.dying) continue;
            if (this.fought.has(entity.id)) {
                this.killed.push(nameOf(entity));
                if (this.wanted(entity)) this.done = (this.done ?? 0) + 1;
            } else if (entity.id === this.target?.id) {
                this.fell_by_itself = true; // it burned, or something else got it
            }
            this.fought.delete(entity.id);
            this.memory.forgetEntity(entity.id);
            this.left_alone.set(entity.id, 'is dead');
            if (entity.id === this.target?.id) this.target = null;
        }
    }

    /** Whom to face: the nearest of those that matter, but not another one every moment. */
    _choose() {
        const all = this.around().filter(({ id }) => !this.left_alone.has(id));
        this.all = all;
        const threats = this.threats = all.filter(entity => this.also(entity, entity.away) && !entity.player);
        const wanted = all.filter(entity => this.wanted(entity));
        const cost = (entity) => entity.away - (entity.id === this.target?.id ? 1.2 : 0) - (entity.type === 'creeper' ? entity.swelling ? 4 : 2 : 0) + (entity.fresh ? 0 : 3);
        const near = threats.filter(({ away, type }) => away < (type === 'creeper' ? 7 : 5));
        // the one that was asked for, unless another is at one's throat
        const from = near.length ? [...near, ...wanted.filter(({ away }) => away < 5)] : wanted.length ? wanted : threats.filter(({ away }) => away < 10);
        const chosen = from.sort((a, b) => cost(a) - cost(b))[0];
        if (chosen) {
            this.target = chosen;
            this.name = nameOf(chosen);
            this.target_seen = Math.max(this.memory.entity(chosen.id)?.seen_at ?? 0, chosen.id === this.state.creature?.id ? Date.now() : 0);
        }
        return chosen;
    }

    _decide(num) {
        const { state, stance } = this;
        if (this.done >= num) return { ended: 'killed', name: this.name };
        const foe = this._choose();
        // against several there has to be enough left to get away from them
        const crowded = this.threats.filter(({ away }) => away < 5).length - 1;
        if (state.health <= this.low + Math.min(Math.max(crowded, 0) * 2, 6)) return { ended: 'hurt', name: this.name };
        if (!foe) return this._search();
        this.looked_round = 0;
        if (state.in_water) return this._inWater(foe);
        if (!foe.fresh && foe.type === 'creeper') return this._lookFor(foe);
        const line = lineOver(this.memory, state, foe, 0.02);
        const reach = reachTo(foe, state);
        const free = foe.away - 1.2 < line.length || foe.away < reach;
        const crowd = this.threats.filter(({ id, away }) => id !== foe.id && away < 5);
        if (this._shoots(foe, crowd)) return this._shoot(foe);
        this.drawn_for = 0;
        this.take(this.kit.melee.slot);
        if (!free) {
            if (this.no_way >= NO_WAY) return { ended: 'no way', name: this.name };
            this.way = foe;
            return undefined;
        }
        this.way = null;
        if (this._leavesLit()) return undefined;

        const spare = toSpare(this.all, foe.id, new Set(this.threats.map(({ id }) => id)));
        // the click waits for the crosshair in any case
        const strike = foe.away < reach + 1.5;
        const ready = Math.max((0.95 - (state.charge ?? 1)) * this.kit.melee.ticks, HURT_AGAIN - this.since_strike, 0);
        const shield = this._shields(foe, crowd, ready, reach);
        stance.face(foe.id, { strike: strike && !shield, spare });
        const { wish, sprint } = this._where(foe, crowd, ready, reach, line);
        const steps = wish && step(this.memory, state, wish, { last: stance.keys });
        this.cornered = !!wish && !steps;
        const keys = steps ? [...steps.keys] : [];
        if (steps?.jump) keys.push('jump');
        if (sprint && keys.includes('forward') && !keys.includes('left') && !keys.includes('right') && state.food > 6 && !shield) keys.push('sprint');
        if (shield) keys.push('use');
        stance.hold(keys);
        return undefined;
    }

    /** A creeper that was there a moment ago: looks where it is now, before anything else, and backs off meanwhile. */
    _lookFor(foe) {
        const { state, stance } = this;
        const last = this.memory.entity(foe.id);
        const yaw = yawTo(state, last);
        stance.along(yaw, 15);
        const off = { x: state.x - last.x, z: state.z - last.z };
        stance.hold(foe.away < 5 ? step(this.memory, state, off, { last: stance.keys })?.keys ?? [] : []);
        // it is not there any more
        if (Math.abs(wrap(yaw - state.yaw)) < 15 && Date.now() - last.seen_at > 1200) this.memory.forgetEntity(foe.id);
        return undefined;
    }

    /** Turns round and runs from a creeper that is about to blow up, when the ground behind is not known well enough to step back on. */
    _leavesLit() {
        const { state, stance } = this;
        const lit = this.all.find(entity => entity.type === 'creeper' && entity.swelling > 0);
        if (lit) this.lit = lit;
        if (!lit || lit.away > CREEPER_OUT) return this.running = false;
        const off = { x: state.x - lit.x, z: state.z - lit.z };
        if (!this.running && step(this.memory, state, off, { least: 0.6 })) return false;
        this.running = true;
        const out = wayOut(this.memory, state, this.threats.filter(({ away }) => away < 10));
        // where nothing is known yet, a look there tells
        const yaw = out?.yaw ?? Math.atan2(-off.x, off.z) * 180 / Math.PI;
        stance.along(yaw, 20);
        const steps = step(this.memory, state, along(yaw), { last: stance.keys });
        const keys = steps ? [...steps.keys] : [];
        if (steps?.jump) keys.push('jump');
        if (keys[0] === 'forward' && !keys.includes('left') && !keys.includes('right') && state.food > 6) keys.push('sprint');
        stance.hold(keys);
        return true;
    }

    /** Where to go, as a direction, or nothing to stand. */
    _where(foe, crowd, ready, reach, line) {
        const { state } = this;
        const to = { x: (foe.x - state.x) / (foe.away || 1), z: (foe.z - state.z) / (foe.away || 1) };
        const across = { x: -to.z * this.side, z: to.x * this.side };
        const mix = (a, b, share) => ({ x: a.x + b.x * share, z: a.z + b.z * share });
        const back = { x: -to.x, z: -to.z };
        if (this.states % 14 === 0 && !this.cornered) this.side = Math.random() < 0.5 ? -this.side : this.side;
        if (this.cornered) this.side = -this.side;

        // away from the others, the more the nearer they are
        const push = { x: 0, z: 0 };
        for (const other of crowd) {
            const weight = Math.max(0, hitsAt(other) + 2 - other.away) * (other.type === 'creeper' ? 2 : 1);
            push.x += (state.x - other.x) / (other.away || 1) * weight;
            push.z += (state.z - other.z) / (other.away || 1) * weight;
        }
        const pushed = (wish) => ({ x: wish.x + push.x, z: wish.z + push.z });

        const lit = this.all.find(entity => entity.type === 'creeper' && entity.swelling > 0 && entity.away < CREEPER_OUT);
        if (lit) { // whoever else is there, away from it, until it has gone out
            const off = { x: (state.x - lit.x) / (lit.away || 1), z: (state.z - lit.z) / (lit.away || 1) };
            const straight = step(this.memory, state, off, { least: 0.6 });
            return { wish: straight ? off : { x: off.x - off.z * this.side, z: off.z + off.x * this.side } };
        }
        const hits = hitsAt(foe);
        // with a creeper about the others are let come, away from it
        const lurks = foe.type !== 'creeper' && this.all.find(entity => entity.type === 'creeper' && entity.away < 9);
        if (lurks && foe.away > reach) return { wish: { x: (state.x - lurks.x) / lurks.away, z: (state.z - lurks.z) / lurks.away } };
        if (foe.type === 'creeper') {
            // it lights at 3 blocks and a blow reaches a little further: in only for the blow, and out again
            if (this.since_strike < 12) return { wish: pushed(back) };
            if (ready > 2) return { wish: foe.away < CREEPER_LIGHTS + 1.5 ? pushed(back) : null };
            return { wish: foe.away > reach - 0.1 ? to : null, sprint: foe.away > reach + 0.5 };
        }
        if (isShooter(foe)) {
            // not straight at it while it can still aim, and close to it once there
            if (foe.away > 6) return { wish: mix(to, across, 0.45), sprint: true };
            return { wish: foe.away > Math.min(reach, 2.2) ? to : across, sprint: foe.away > reach + 0.5 };
        }
        if (foe.away > reach + 1.5) return { wish: pushed(to), sprint: line.length > 3 };
        // in to be there when the weapon is, and out of its reach until then
        if (ready <= 3) return { wish: foe.away > reach - 0.2 ? to : foe.away < hits ? pushed(back) : crowd.length ? pushed({ x: 0, z: 0 }) : null, sprint: true };
        if (foe.away < reach + 0.2) return { wish: pushed(this.cornered ? across : back) };
        return { wish: crowd.length ? pushed({ x: 0, z: 0 }) : null };
    }

    /** Whether to have the shield up now. */
    _shields(foe, crowd, ready, reach) {
        if (!this.kit.shield) return false;
        const { state } = this;
        const up = state.using > 0;
        const { target } = state;
        // the same button opens, strips and trades with what is under the crosshair
        if (!up && target && (target.block ? REACTS.test(target.name) || /axe$/.test(this.kit.melee.name ?? '') : target.entity !== foe.id)) return false;
        const drawn = isShooter(foe) && foe.using >= 8;
        if (drawn && !(foe.away < reach && ready <= 1)) return true;
        const boom = this.all.some(entity => entity.type === 'creeper' && entity.swelling > 0.6 && entity.away < 5);
        if (boom) return true;
        const near = [foe, ...crowd].some(entity => !isShooter(entity) && entity.away < hitsAt(entity) + 0.4);
        // it takes a moment to come up, and has to be down for the blow
        return near && ready > (up ? 2 : 6) && (this.cornered || crowd.length > 0);
    }

    // ---- bow ----

    _shoots(foe, crowd) {
        const { bow } = this.kit;
        if (!bow || !foe.fresh || crowd.some(({ away }) => away < SHOOT_FROM - 1) || this.no_shot === foe.id) return false;
        return foe.away > (this.selected === bow.slot ? SHOOT_FROM - 1.5 : SHOOT_FROM) && foe.away < 40;
    }

    _shoot(foe) {
        const { stance, state } = this;
        const { bow } = this.kit;
        this.way = null;
        this.drawn_for = (this.drawn_for ?? 0) + 1;
        if (this.drawn_for > DRAW_STATES) { // something to spare stands there, or a wall
            this.no_shot = foe.id;
            this.take(this.kit.melee.slot); // which puts the arrow back
            return undefined;
        }
        this.take(bow.slot);
        const spare = toSpare(this.all, foe.id, new Set(this.threats.map(({ id }) => id)));
        const crossbow = bow.name === 'crossbow';
        const loading = crossbow && !bow.loaded;
        stance.face(foe.id, { speed: loading ? 0 : crossbow ? 3.15 : 3, loaded: crossbow && !loading, spare });
        // sideways while it can shoot back, or away from what comes nearer
        const to = { x: foe.x - state.x, z: foe.z - state.z };
        const wish = isShooter(foe) ? { x: -to.z * this.side, z: to.x * this.side } : foe.away < 9 ? { x: -to.x, z: -to.z } : null;
        if (this.states % 20 === 0) this.side = -this.side;
        const keys = wish && step(this.memory, state, wish, { last: stance.keys })?.keys || [];
        const { target } = state;
        const clickable = !state.using && target && (target.entity !== undefined || REACTS.test(target.name));
        // a crossbow is let go of when it is loaded, and the mod shoots it
        const press = crossbow ? loading && !(state.using > 26) : true;
        if (crossbow && loading && state.using > 26) stance._ask(this.look());
        // letting go of the button and pressing it again are two states
        const again = this.shots_held !== state.shots;
        this.shots_held = state.shots;
        stance.hold([...keys, ...press && !clickable && !again ? ['use'] : []]);
        return undefined;
    }

    // ---- when it is not simply there ----

    /** Goes to it as one goes anywhere, until it can be fought. */
    async _goNear() {
        const { way: foe, stance } = this;
        this.way = null;
        const before = await this.stance.next();
        const { hurt, health } = before;
        const comesUp = (state) => {
            this.state = state;
            if (state.health <= this.low || state.hurt?.count !== hurt?.count) return true;
            const at = this.memory.entity(foe.id);
            if (!at || Date.now() - at.seen_at > LOST_MS + 4000) return true;
            const others = this.around().some(entity => entity.id !== foe.id && this.also(entity, entity.away) && entity.away < 4 && !this.left_alone.has(entity.id));
            const away = flatDistance(at, state);
            return others || state.on_ground && away < 6 && Date.now() - at.seen_at < FRESH_MS && lineOver(this.memory, state, at, 0.02).length > away - 1.2;
        };
        let reason = null;
        try {
            reason = await travelTo(cutShort(this.ctx, comesUp), { name: foe.type, point: foe, entity: foe }, 1.5);
        } catch (error) {
            if (!(error instanceof CutShort)) throw error;
        }
        stance.forget();
        this.state = await stance.next();
        // hit on the way, it is not that there is no way
        if (reason || distance(before, this.state) < 0.5 && this.state.health >= health) this.no_way++;
        else this.no_way = 0;
        this.why = reason ?? this.why;
    }

    /** None is in view: looks where it hurt from, and then around, for a little while. */
    _search() {
        const { state, stance } = this;
        stance.hold([]);
        this.look_states = this.looked_round ? (this.look_states ?? 0) + 1 : 0;
        this.looked_round ||= 1;
        const lost = this.target && this.memory.entity(this.target.id);
        if (this.look_states === 0) {
            const from = this.hurt_ago < 10 ? this.hurt_from : lost ? yawTo(state, lost) : undefined;
            this.search_yaw = from ?? state.yaw + 80;
            stance.along(this.search_yaw, Math.min(Math.max(state.pitch, -10), 25));
        } else if (state.aimed || this.look_states % 25 === 0) {
            // a moment to take in what is there
            this.rested = (this.rested ?? 0) + 1;
            if (this.rested < 6) return undefined;
            this.rested = 0;
            if (++this.looked_round > 5) return { ended: 'gone', name: this.name };
            this.search_yaw += 72;
            stance.along(this.search_yaw, Math.min(Math.max(state.pitch, -10), 25));
        }
        return undefined;
    }

    /** Afloat there are no steps to choose: towards it with the head out, hitting when it can. */
    _inWater(foe) {
        this.take(this.kit.melee.slot);
        this.stance.face(foe.id, { strike: true, spare: toSpare(this.all, foe.id, new Set(this.threats.map(({ id }) => id))) });
        const near = foe.away < reachTo(foe, this.state) - 0.4;
        this.stance.hold(['jump', ...near ? [] : ['forward']]);
        return undefined;
    }
}

const RUN_FRESH_MS = 6000; // where one who chases was seen counts for so long
const SAFE = 18; // blocks
const BLIND = 48; // states to look for a way out

/**
 * Gets away from whatever attacks, running, and looks back once it is some way off.
 * @param {function(Object, number): boolean} from - whom to get away from, by entity and distance.
 * @returns {Promise<{away: boolean, nearest: number}>} whether it got clear of them. nearest is where the nearest is that is known of.
 */
export async function getAway(ctx, from = (entity, away) => isThreat(entity, away), { far = SAFE, states = 400 } = {}) {
    const { memory } = ctx.body;
    const stance = new Stance(ctx);
    const start = await stance.next();
    let state = start, heading, hurts = state.hurt?.count, side_from = null, quiet = 0, looks = 0, blind = 0;
    const others = () => memory.entities.filter(entity => entity.living && Date.now() - entity.seen_at < RUN_FRESH_MS && from(entity, distance(entity, state)));
    const nearest = () => Math.min(Infinity, ...others().map(entity => distance(entity, state)));
    try {
        for (let i = 0; i < states; i++) {
            if (state.hurt && state.hurt.count !== hurts) {
                hurts = state.hurt.count;
                quiet = 0;
                if (state.hurt.from !== undefined) { // from behind, by one not seen
                    const way = along(state.hurt.from);
                    side_from = { x: state.x + way.x * 3, z: state.z + way.z * 3 };
                }
            }
            quiet++;
            const list = others();
            if (!list.length && side_from) list.push(side_from);
            const ran = distance(start, state);
            if ((!list.length || nearest() > far) && quiet > 40 && (ran > 8 || !list.length)) {
                if (looks >= 2 || !list.length && ran < 1) return { away: true, nearest: nearest() };
                looks++; // a look back, where they would come from
                stance.hold([]);
                const back = list[0] ?? start;
                await ctx.body.aimAlong(yawTo(state, back), 5);
                stance.forget();
                await settle(ctx, 25);
                for (let n = 0; n < 5; n++) state = await stance.next();
                if (nearest() > far * 0.7) return { away: true, nearest: nearest() };
                continue;
            }
            const out = wayOut(memory, state, list.length ? list : [start], heading);
            if (!out) { // nothing free is known: a look the other way, and all round
                if (++blind > BLIND) return { away: false, nearest: nearest() };
                stance.hold([]);
                const at = list[0] ?? start;
                stance.along(yawTo(at, state) + Math.floor(blind / 12) * 90, 25);
                state = await stance.next();
                continue;
            }
            blind = 0;
            heading = out.yaw;
            stance.along(out.yaw, Math.min(Math.max(state.pitch, 5), 25));
            const steps = step(memory, state, along(out.yaw), { last: stance.keys, look: Math.min(out.room, 1.6) });
            const keys = steps ? [...steps.keys] : [];
            if (steps?.jump || state.in_water) keys.push('jump');
            if (keys.includes('forward') && keys.length === 1 + !!steps?.jump && state.food > 6) keys.push('sprint');
            stance.hold(keys);
            state = await stance.next();
        }
        return { away: nearest() > far * 0.7, nearest: nearest() };
    } finally {
        if (ctx.body.has_control) await ctx.body.hold([]).catch(() => {});
    }
}

// ---- tasks ----

const LOOKS_AROUND = 5;

/** Finds one to fight, turning round for it. @returns {Promise<Object | null>} */
async function seek(ctx, wanted, range) {
    const { body } = ctx;
    for (let i = 0; i <= LOOKS_AROUND; i++) {
        for (let n = 0; n < 5; n++) await ctx.nextState();
        const state = await ctx.nextState();
        const near = (max_ms) => body.memory.entities.filter(entity => Date.now() - entity.seen_at < max_ms && !entity.dying && wanted(entity) && distance(entity, state) <= range)
            .sort((a, b) => distance(a, state) - distance(b, state))[0];
        const found = near(FRESH_MS);
        if (found) return found;
        if (i === LOOKS_AROUND) return near(120_000) ?? null;
        // first where one was seen last
        const known = i === 0 && near(120_000);
        await body.aimAlong(known ? yawTo(state, known) : state.yaw + 360 / LOOKS_AROUND, Math.min(Math.max(state.pitch, -10), 25));
        await settle(ctx);
    }
    return null;
}

const lost = (health, now) => now < health ? ` Your health went from ${Math.round(health)} to ${Math.round(now)} of 20.` : ` Your health is ${Math.round(now)} of 20.`;
const listed = (names) => Object.entries(Object.groupBy(names, name => name)).map(([name, all]) => `${all.length} ${name}`).join(', ');

async function fightThem(ctx, wanted, what, num, range = 48) {
    const start = await ctx.nextState();
    if (start.health <= LOW_HEALTH) return ctx.fail(`Your health is ${Math.round(start.health)} of 20, which is too low to start a fight. Eat and wait first.`);
    const killed = [];
    let mine = 0;
    while (mine < num) {
        const found = await seek(ctx, wanted, range);
        if (!found) {
            const others = ctx.body.memory.entities.filter(entity => entity.type === what && spared(entity)).map(entity => `entity ${entity.id} ${spared(entity)}`);
            ctx.fail(`${killed.length ? `You killed ${listed(killed)}. ` : ''}You looked around and see no ${mine ? 'other ' : ''}${what} to attack within ${range} blocks.` +
                (others.length ? ` You left alone: ${others.join('; ')}.` : ''));
            return;
        }
        const fight = new Fight(ctx, wanted);
        const { ended, name } = await fight.run(num - mine);
        mine += fight.done ?? 0;
        killed.push(...fight.killed);
        if (ended === 'killed') continue;
        const so_far = killed.length ? `You killed ${listed(killed)}. ` : '';
        if (ended === 'gone') {
            if (fight.fell_by_itself) return ctx.fail(`${so_far}The ${what} died, but not by your hand.`);
            if (ctx.body.memory.entity(fight.lit?.id)?.swelling > 0.6) // the last that was seen of it
                return ctx.fail(`${so_far}The creeper blew up.${lost(start.health, (await ctx.nextState()).health)}`);
            return ctx.fail(`${so_far}The ${name ?? what} got away: you looked around and do not see it any more.${lost(start.health, (await ctx.nextState()).health)}`);
        }
        if (ended === 'hurt') {
            const { away, nearest } = await getAway(ctx, (entity, at) => fight.fought.has(entity.id) || isThreat(entity, at));
            const { health } = await ctx.nextState();
            return ctx.fail(`${so_far}You stopped fighting ${name}, because your health was down to ${Math.round(fight.state.health)} of 20, and ` +
                (away ? 'got away.' : `ran, but it is still ${Number.isFinite(nearest) ? `${Math.round(nearest)} blocks away` : 'near'}.`) + ` Your health is ${Math.round(health)} now. Eat before you fight again.`);
        }
        if (ended === 'no way') return ctx.fail(`${so_far}You cannot get to the ${name}${fight.why ? `: ${fight.why}` : ''}.${lost(start.health, (await ctx.nextState()).health)}`);
        return ctx.fail(`${so_far}You fought the ${name} for three minutes and it is still alive, so you stopped.`);
    }
    ctx.log(`You killed ${listed(killed)}.${lost(start.health, (await ctx.nextState()).health)}`);
}

/** Task: attack the nearest of a kind, or one by its id. Params: target, num. */
export function attack(ctx, { target, num = 1 }) {
    const { entity_type, entity_id } = target;
    if (entity_id !== undefined) {
        const entity = ctx.body.memory.entity(entity_id);
        if (!entity) return ctx.fail(`You have not seen an entity ${entity_id}.`);
        if (entity.player !== undefined) return ctx.fail(`Entity ${entity_id} is the player ${entity.player}. You attack a player only when the owner asks for it by name, with attackPlayer.`);
        if (!entity.living) return ctx.fail(`Entity ${entity_id} is ${entity.type}, which cannot be fought.`);
        return fightThem(ctx, ({ id }) => id === entity_id, entity.type, 1);
    }
    if (!entity_type) return ctx.fail('Say what to attack: an entity_type or an entity_id.');
    if (entity_type === 'player') return ctx.fail('You attack a player only when the owner asks for it by name, with attackPlayer.');
    return fightThem(ctx, entity => entity.living && entity.type === entity_type && !spared(entity), entity_type, num);
}

/** Task: attack a player. Only for an owner who asked for it by name. Params: player_name. */
export function attackPlayer(ctx, { player_name }) {
    const name = player_name.trim().toLowerCase();
    if (!name) return ctx.fail('Say which player, by name.');
    if (name === ctx.body.player?.toLowerCase()) return ctx.fail('That is the player you are playing as.');
    return fightThem(ctx, entity => entity.player?.toLowerCase() === name, player_name, 1);
}
