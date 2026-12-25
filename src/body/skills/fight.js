import { REACTION_TICKS } from '../human.js';
import { approachOf, situation } from './danger.js';
import { backOut } from './evade.js';
import { blowAt, hitsAt, isLit, isShooter, isThreat, kitOf, reachTo, spared, toSpare, wouldUse } from './foes.js';
import { along, step, wayOut } from './footwork.js';
import { lineOver } from './ground.js';
import { distance, find, flatDistance, yawTo } from './look.js';
import { CutShort, Stance, cutShort, wrap } from './stance.js';
import { travelTo } from './walk.js';

// Fighting. Whether to fight, whom, with a blow, a bow or the feet, and down to what health, is for the model to say, by the task it runs.
// What is decided here, 20 times a second, is only what comes too fast for it: whom to face of those that are at it, and where to step: in
// when the weapon is ready, out while it is not. The mod keeps the view on the creature and clicks when that hits.

const FRESH_MS = 450; // creatures in view are told of five times a second
const TOLD_STATES = 10; // in which all that is in view has been told of
const KNOWN_MS = 120_000;
const LOST_MS = 4000; // out of view for longer than this, one that was fought is gone
const NOTICE = 16; // blocks at which another enemy matters
const HURT_AGAIN = 10; // states in which a second hit does nothing
const CREEPER_OUT = 7.3; // blocks from which it goes out again
const CREEPER_LIGHTS = 3; // blocks at which it lights
const CREEPER_LURKS = 5; // blocks at which it is backed away from while another is fought
const CREEPER_MS = 6000; // one that went out of view is still coming for so long
const CREEPER_PACE = 2.6; // blocks a second
const SHOOT_FROM = 6; // blocks. Nearer than this a bow is too slow
const DRAW_STATES = 80; // of a bow that finds no free way
const LOADED = 26; // states of a crossbow
const NO_WAY = 3; // journeys that led nowhere
const LOSSES = 3; // times it goes out of view
const MAX_STATES = 20 * 180;

const nameOf = (entity) => entity.player ?? entity.type;

export class Fight {
    /**
     * @param {function(Object): boolean} wanted - whether an entity is one to fight, of those in view.
     * @param {Object} [options]
     * @param {number} options.low - the health at which it ends. Whoever asks for a fight has to say that.
     * @param {boolean} [options.once] - it ends with the first blow at one that is wanted.
     * @param {'leave' | 'fight'} [options.shoot] - with the bow or crossbow, and what to do once one is too near for that.
     * @param {number} [options.hurt_from] - the yaw from which it was hurt just now.
     * @param {function(Object, number): boolean} [options.also] - who else is fought when it comes near, by entity and distance.
     */
    constructor(ctx, wanted, { low, also, once = false, shoot = null, hurt_from }) {
        this.ctx = ctx;
        this.body = ctx.body;
        this.memory = ctx.body.memory;
        this.wanted = wanted;
        this.low = low;
        this.once = once;
        this.shoot = shoot;
        this.hurt_from = hurt_from;
        this.hurt_ago = hurt_from === undefined ? 1000 : 0;
        this.also = also ?? ((entity, away) => isThreat(entity, away, this.hurt_by) && away < NOTICE);
        this.stance = new Stance(ctx);
        this.killed = []; // names
        this.fought = new Map(); // id: name, of those that were hit
        this.target = null;
        this.since_strike = 100;
        this.states = 0;
        this.no_way = 0;
        this.side = 1;
        this.left_alone = new Map(); // id: why
        this.hissing = new Set(); // ids of creepers
        this.noticed = new Map(ctx.body.memory.entities.map(({ id }) => [id, -REACTION_TICKS])); // id: the state in which it was first seen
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
     * @returns {Promise<{ended: 'killed' | 'hit' | 'gone' | 'hurt' | 'near' | 'no shot' | 'no arrows' | 'no way' | 'too long', name}>}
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
            if (this.target && this.wanted(this.target)) this.struck = true;
        }
        if (state.shots !== this.shots) {
            this.shots = state.shots;
            this.drawn_for = 0;
            if (this.kit.bow) this.kit.bow.loaded = false;
            if (this.target) this.fought.set(this.target.id, nameOf(this.target));
        }
        if (state.hurt && state.hurt.count !== this.hurts) {
            this.hurts = state.hurt.count;
            this.hurt_from = state.hurt.from;
            this.hurt_by = state.hurt.by ?? this.hurt_by;
            this.hurt_ago = 0;
        } else {
            this.hurt_ago++;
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
        // seen to hiss once, it does until it is over
        this.hissing = new Set(all.filter(entity => isLit(entity) || entity.swelling > 0 && this.hissing.has(entity.id)).map(({ id }) => id));
        for (const { id } of all) if (!this.noticed.has(id)) this.noticed.set(id, this.states);
        const all_noticed = all.filter(({ id }) => this.states - this.noticed.get(id) >= REACTION_TICKS);
        this.unnoticed = all_noticed.length < all.length;
        const threats = this.threats = all_noticed.filter(entity => this.also(entity, entity.away) && !entity.player);
        const wanted = all_noticed.filter(entity => this.wanted(entity));
        const cost = (entity) => entity.away - (entity.id === this.target?.id ? 1.2 : 0) - (entity.type === 'creeper' ? entity.swelling ? 4 : 2 : 0) + (entity.fresh ? 0 : 3);
        const near = threats.filter(({ away, type }) => away < (type === 'creeper' ? 7 : 5));
        // the one that was asked for, unless another is at one's throat
        const from = near.length ? [...near, ...wanted.filter(({ away }) => away < 5)] : wanted.length ? wanted : threats.filter(({ away }) => away < 10);
        const chosen = from.sort((a, b) => cost(a) - cost(b))[0];
        if (chosen) {
            this.target = chosen;
            this.name = nameOf(chosen);
        }
        return chosen;
    }

    _decide(num) {
        const { state, stance } = this;
        if (this.done >= num) return { ended: 'killed', name: this.name };
        if (this.once && this.struck) return { ended: 'hit', name: this.name };
        const foe = this._choose();
        if (state.health <= this.low) return { ended: 'hurt', name: this.name };
        if (!foe) return this._search();
        this.search_yaw = undefined;
        if (state.in_water) return this._inWater(foe);
        if (!foe.fresh && foe.type === 'creeper') return this._lookFor(foe);
        const line = lineOver(this.memory, state, foe, 0.02);
        const reach = reachTo(foe, state);
        const free = foe.away - 1.2 < line.length || foe.away < reach;
        const crowd = this.threats.filter(({ id, away }) => id !== foe.id && away < 5);
        if (this.shoot) {
            if (!this.kit.bow) return { ended: 'no arrows', name: this.name };
            if (this._shoots(foe, crowd)) return this._shoot(foe);
            if (this.shoot === 'leave' && this.no_shot === foe.id) return { ended: 'no shot', name: this.name };
            if (this.shoot === 'leave' && [foe, ...crowd].some(({ away }) => away < SHOOT_FROM)) return { ended: 'near', name: this.name };
        }
        this.drawn_for = 0;
        this.take(this.kit.melee.slot);
        if (!free) {
            if (this.no_way >= NO_WAY) return { ended: 'no way', name: this.name };
            this.way = foe;
            return undefined;
        }
        this.way = null;
        if (this._leavesLit()) return undefined;

        const ready = Math.max((0.95 - (state.charge ?? 1)) * this.kit.melee.ticks, HURT_AGAIN - this.since_strike, 0);
        const shield = this._shields(foe, crowd, ready, reach);
        stance.face(foe.id, blowAt(foe, state, this.all, this.threats, !shield));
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
        const lit = this.all.find(({ id }) => this.hissing.has(id));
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

        const lit = this.all.find(({ id, away }) => this.hissing.has(id) && away < CREEPER_OUT);
        if (lit) { // whoever else is there, away from it, until it has gone out
            const off = { x: (state.x - lit.x) / (lit.away || 1), z: (state.z - lit.z) / (lit.away || 1) };
            const straight = step(this.memory, state, off, { least: 0.6 });
            return { wish: straight ? off : { x: off.x - off.z * this.side, z: off.z + off.x * this.side } };
        }
        const hits = hitsAt(foe);
        // with a creeper near the others are let come, away from it. From further off it would go on for ever, since all walk at one pace
        const lurks = foe.type !== 'creeper' && this.all.find(entity => entity.type === 'creeper' && entity.away < CREEPER_LURKS);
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
        if (!up && wouldUse(state, foe, this.kit.melee.name)) return false;
        const drawn = isShooter(foe) && foe.using >= REACTION_TICKS + 3;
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
        const spare = toSpare(this.all, foe.id, this.threats);
        const crossbow = bow.name === 'crossbow';
        const loading = crossbow && !bow.loaded;
        stance.face(foe.id, { speed: loading ? 0 : crossbow ? 3.15 : 3, loaded: crossbow && !loading, spare });
        // sideways while it can shoot back, or away from what comes nearer
        const to = { x: foe.x - state.x, z: foe.z - state.z };
        const wish = isShooter(foe) ? { x: -to.z * this.side, z: to.x * this.side } : foe.away < 9 ? { x: -to.x, z: -to.z } : null;
        if (this.states % 20 === 0) this.side = -this.side;
        const keys = wish && step(this.memory, state, wish, { last: stance.keys })?.keys || [];
        const clickable = !state.using && wouldUse(state);
        // a crossbow is let go of when it is loaded, and the mod shoots it
        // Until it is known whether it is loaded, use stays up: with a bolt in it that would shoot, whoever stands in the way
        if (loading && state.using > LOADED && !this.loaded_at) this.loaded_at = this.states;
        if (this.loaded_at && !this.asked && this.states - this.loaded_at >= 2) {
            this.asked = true;
            stance._ask(this.look().then(() => { this.loaded_at = this.asked = undefined; }));
        }
        const press = crossbow ? loading && !this.loaded_at : true;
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

    /** None is in view: turns once to where it was hurt from, or where the last one was. To look all round is for whoever asked. */
    _search() {
        const { state, stance } = this;
        stance.hold([]);
        if (this.unnoticed || this.hurt_ago < REACTION_TICKS) return undefined;
        const lost = this.target && this.memory.entity(this.target.id);
        const to = this.hurt_ago < 40 && this.hurt_from !== undefined ? this.hurt_from : lost ? yawTo(state, lost) : undefined;
        if (this.search_yaw === undefined || to !== undefined && this.hurt_ago === REACTION_TICKS) {
            if (to === undefined) return { ended: 'gone', name: this.name };
            this.search_yaw = to;
            this.searching = this.searched = 0;
            stance.along(to, Math.min(Math.max(state.pitch, -10), 25));
            return undefined;
        }
        // what it said of the view before the turn may still be on its way. Then a moment to take in what is there
        if (++this.searching > 3 && state.aimed) this.searched++;
        return this.searched > 6 || this.searching > 50 ? { ended: 'gone', name: this.name } : undefined;
    }

    /** Afloat there are no steps to choose: towards it with the head out, hitting when it can. */
    _inWater(foe) {
        this.take(this.kit.melee.slot);
        this.stance.face(foe.id, blowAt(foe, this.state, this.all, this.threats));
        const near = foe.away < reachTo(foe, this.state) - 0.4;
        this.stance.hold(['jump', ...near ? [] : ['forward']]);
        return undefined;
    }
}

// ---- tasks ----

const listed = (names) => Object.entries(Object.groupBy(names, name => name)).map(([name, all]) => `${all.length} ${name}`).join(' and ');

/** One to fight that is in view, looking for it when there is none. Null when there is none, with the reason told. */
async function findOne(ctx, target, wanted, range) {
    const { memory } = ctx.body;
    const nearest = (state, ms) => memory.entities.filter(entity => !entity.dying && Date.now() - entity.seen_at < ms && wanted(entity) && distance(entity, state) <= range)
        .sort((a, b) => distance(a, state) - distance(b, state))[0];
    const seen = nearest(await ctx.nextState(), FRESH_MS);
    if (seen) return seen;
    const found = await find(ctx, target, range);
    if (!found) return null;
    if (wanted(found.entity)) return found.entity;
    // find takes the nearest of its kind, also one that is spared. Another may stand beside it, told of a moment later, or elsewhere
    for (let i = 0; i < TOLD_STATES; i++) {
        const other = nearest(await ctx.nextState(), FRESH_MS);
        if (other) return other;
    }
    const known = nearest(await ctx.nextState(), KNOWN_MS);
    if (known) return (await find(ctx, { entity_id: known.id }, range))?.entity ?? null;
    ctx.fail(`The only ${nameOf(found.entity)} you see is left alone: entity ${found.entity.id} ${spared(found.entity) ?? 'is dying'}.`);
    return null;
}

/**
 * Fights those that are wanted and reports.
 * @param {Object} target - as find takes it.
 * @param {string} what - their name, for the report.
 * @param {Object} [options] - num to kill, min_health to stop at, and once and shoot as Fight has them.
 */
async function fightThem(ctx, target, wanted, what, { num = 1, min_health, once = false, shoot = null, range = 48 }) {
    approachOf(ctx.body);
    const killed = [];
    let mine = 0, losses = 0, hurt_from, last = null;
    const so_far = () => killed.length ? `You killed ${listed(killed)}. ` : '';
    const over = async (text) => ctx.fail(`${so_far()}${text} ${await situation(ctx)}`);
    while (mine < num) {
        const { hurt } = await ctx.nextState();
        try {
            // a look round is no time to be hit from behind
            const own = last ? cutShort(ctx, state => state.hurt?.count !== hurt?.count) : ctx;
            if (hurt_from === undefined && !await findOne(own, target, wanted, range)) return ctx.log(`${so_far()}${last ? `The ${last} got away. ` : ''}${await situation(ctx)}`);
        } catch (error) {
            if (!(error instanceof CutShort)) throw error;
            hurt_from = (await ctx.nextState()).hurt?.from;
        }
        const fight = new Fight(ctx, wanted, { low: min_health, once, shoot, hurt_from });
        const { ended, name = what } = await fight.run(num - mine);
        hurt_from = undefined;
        mine += fight.done ?? 0;
        killed.push(...fight.killed);
        if (ended === 'killed') continue;
        const from = (entity, away) => fight.fought.has(entity.id) || isThreat(entity, away, fight.hurt_by);
        if (ended === 'hit') return ctx.log(`${so_far()}You hit the ${name} once. ${await situation(ctx)}`);
        if (ended === 'gone') {
            if (fight.fell_by_itself) return over(`The ${what} died, but not by your hand.`);
            if (ctx.body.memory.entity(fight.lit?.id)?.swelling > 0.6) return over('The creeper blew up.'); // the last that was seen of it
            last = name;
            if (++losses < LOSSES) continue;
            return over(`The ${name} keeps getting out of view, so you stopped.`);
        }
        if (ended === 'hurt') return over(`You stopped fighting the ${name}, because your health was down to ${Math.round(fight.state.health)}, and your limit is ${min_health}. ${await backOut(ctx, from)}`);
        if (ended === 'near') return over(`The ${name} came too near to shoot. ${await backOut(ctx, from)}`);
        if (ended === 'no shot') return over(`You have no free shot at the ${name}: something is in the way, or one that must not be hit.`);
        if (ended === 'no arrows') return over('You have no bow or crossbow in your hotbar, or no arrows.');
        if (ended === 'no way') return over(`You cannot get to the ${name}${fight.why ? `: ${fight.why}` : ''}.`);
        return over(`You fought the ${name} for three minutes and it is still alive, so you stopped.`);
    }
    ctx.log(`${so_far()}${await situation(ctx)}`);
}

/** Checks a target that is no player, and fights it as options say. */
function fightTarget(ctx, target, options) {
    const { entity_type, entity_id } = target;
    if (entity_id !== undefined) {
        const entity = ctx.body.memory.entity(entity_id);
        if (!entity) return ctx.fail(`You have not seen an entity ${entity_id}.`);
        if (entity.player !== undefined) return ctx.fail(`Entity ${entity_id} is the player ${entity.player}. You attack a player only when the owner asks for it by name, with attackPlayer.`);
        if (!entity.living) return ctx.fail(`Entity ${entity_id} is ${entity.type}, which cannot be fought.`);
        return fightThem(ctx, target, ({ id }) => id === entity_id, entity.type, { ...options, num: 1 });
    }
    if (!entity_type) return ctx.fail('Say what to attack: an entity_type or an entity_id.');
    if (entity_type === 'player') return ctx.fail('You attack a player only when the owner asks for it by name, with attackPlayer.');
    return fightThem(ctx, target, entity => entity.living && entity.type === entity_type && !spared(entity), entity_type, options);
}

/** Task: fight hand to hand until it is dead. Params: target, num, min_health. */
export const attack = (ctx, { target, num, min_health }) => fightTarget(ctx, target, { num, min_health });

/** Task: go to one, hit it once, and be done. Params: target, min_health. */
export const hitOnce = (ctx, { target, min_health }) => fightTarget(ctx, target, { min_health, once: true });

/** Task: shoot at one until it is dead. Params: target, num, when_near, min_health. */
export const shoot = (ctx, { target, num, when_near, min_health }) => fightTarget(ctx, target, { num, min_health, shoot: when_near === 'fight' ? 'fight' : 'leave' });

/** Task: attack a player. Only for an owner who asked for it by name. Params: player_name, min_health. */
export function attackPlayer(ctx, { player_name, min_health }) {
    const name = player_name.trim().toLowerCase();
    if (!name) return ctx.fail('Say which player, by name.');
    if (name === ctx.body.player?.toLowerCase()) return ctx.fail('That is the player you are playing as.');
    return fightThem(ctx, { player: player_name.trim() }, entity => entity.player?.toLowerCase() === name, player_name, { min_health });
}
