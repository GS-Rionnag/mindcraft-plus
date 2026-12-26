import { REACTION_TICKS } from '../human.js';
import { approachOf, hurters, situation } from './danger.js';
import { backOut, unseenAt } from './evade.js';
import { attacks, blowAt, hitsAt, isBlow, isLit, isShooter, isThreat, kitOf, reachTo, spared, toSpare, weaponOf, wouldUse } from './foes.js';
import { along, inShallows, inWater, lineTo, step, wayOut } from './footwork.js';
import { HOTBAR } from './hands.js';
import { distance, find, flatDistance, yawTo } from './look.js';
import { CutShort, Stance, cutShort, wrap } from './stance.js';
import { NO_WAY as NONE_NEAR } from './travel.js';
import { travelTo } from './walk.js';

// Fighting. Whether to fight, whom, with a blow, a bow or the feet, and down to what health, is for the model to say, by the task it runs.
// What is decided here, 20 times a second, is only what comes too fast for it: whom to face of those that are at it, and where to step: in
// when the weapon is ready, out while it is not. The mod keeps the view on the creature and clicks when that hits.

const FRESH_MS = 450; // creatures in view are told of five times a second
const TOLD_STATES = 10; // in which all that is in view has been told of
const KNOWN_MS = 120_000;
const LOST_MS = 4000; // out of view for longer than this, one that was fought is gone
export const NOTICE = 16; // blocks at which another enemy matters
const HURT_AGAIN = 10; // states in which a second hit does nothing
const CREEPER_OUT = 7.3; // blocks from which it goes out again
const BLAST = 6; // blocks a creeper's blast reaches. One that hisses stands still, so further off one only runs to where it goes out
const CREEPER_LIGHTS = 3; // blocks at which it lights
const CREEPER_LURKS = 5; // blocks at which it is backed away from while another is fought
const CREEPER_MS = 6000; // one that went out of view is still coming for so long
const CREEPER_PACE = 2.6; // blocks a second
const SHOOT_FROM = 6; // blocks. Nearer than this a bow is too slow
const DRAW_STATES = 80; // of a bow that finds no free way
const SPARED_MS = 3000; // where one to spare was seen counts for so long
const HELD_BACK = 6; // states a blow is held back for one to spare, before it jumps for it
const NO_REASON = 15; // states a blow with a sword does not come and nobody to spare is seen. The mod does not say whether somebody is
const ALONE = 10; // blocks to the next enemy. With one nearer, a jump that is only a try has to wait for longer
const BESIDE = 3; // blocks from the enemy at which one to spare can be what holds it back
const BEHIND = 40; // states for which one that hit and was not seen is taken to be there yet
const THROW = 2.5; // blocks a blow throws it at most
const TURN = 14; // states to turn round to it
const JUMP = 14; // states
const FALLS = 10; // states from the jump key to the one in which the mod lets the blow fall, low on the way down
const COMES_BACK = 14; // states after a blow in which the enemy is thrown up and back, which shows only a moment later. A jump in between comes down out of reach
const OFF_GROUND = 0.5; // blocks the eyes are higher then
const EARLY = 2; // states before the jump in which it walks to where it is to be
const OTHERS = 4; // blocks at which another enemy could hit it in the air. Within twice that there may be one: among more, a sweep and a push are worth more
const TOO_QUICK = /spider$|^(wolf|hoglin|zoglin|piglin_brute|vindicator|ravager|silverfish|endermite|enderman)$/; // these are there before the blow falls. In simulated fights a jump cost more health there, and won no time
const NO_NEARER = 20 * 8; // states of a journey that brings it no nearer
const STRAY = 14; // blocks. Where no known way leads to it, it would go and look at ground it does not know, ever further off
const NO_WAY = 3; // journeys that led nowhere
const NO_WAYS = 5; // of them, to whomever, after which the others are not tried either
const NO_BLOW = 20; // states with the weapon ready and it in reach, after which it goes round to hit it from elsewhere
const ROUND = 8; // states of going round, of every so many
const GIVES_UP = 100; // of the same, after which it is let be
const LOSSES = 3; // times it goes out of view
const WAITS = 200; // states at most that it stands and looks at one that comes over ground on which there is no straight line, since the last blow
const STUCK = 40; // states without a step to one that stands off
const COMING = 15; // states for which one that came is taken to be coming yet
const MAX_STATES = 20 * 180;
const MOVED = 1; // blocks
const DEAD = 'is dead', UNREACHED = 'cannot be got to', UNHIT = 'cannot be hit'; // why one is let be

const nameOf = (entity) => entity.player ?? entity.type;

/** For comparing fights with and without. */
export const HABITS = { criticals: true };

export class Fight {
    /**
     * @param {function(Object): boolean} wanted - whether an entity is one to fight, of those in view.
     * @param {Object} [options]
     * @param {number} options.low - the health at which it ends. Whoever asks for a fight has to say that.
     * @param {boolean} [options.once] - it ends with the first blow at one that is wanted.
     * @param {'leave' | 'fight'} [options.shoot] - with the bow or crossbow, and what to do once one is too near for that.
     * @param {number} [options.hurt_from] - the yaw from which it was hurt just now.
     * @param {Map<number, {why, x, z}>} [options.left_alone] - ids of those that are let be, why, and where they stood. It is added to.
     * @param {{at: {x, z} | null}} [options.set_out] - where it was when it first had to go to one, since the last blow. It is changed.
     * @param {function(Object, number): boolean} [options.also] - who else is fought when it comes near, by entity and distance.
     */
    constructor(ctx, wanted, { low, also, left_alone = new Map(), once = false, shoot = null, hurt_from, set_out = { at: null } }) {
        this.set_out = set_out;
        this.ctx = ctx;
        this.body = ctx.body;
        this.memory = ctx.body.memory;
        this.wanted = wanted;
        this.low = low;
        this.once = once;
        this.shoot = shoot;
        this.hurt_from = hurt_from;
        this.hurt_ago = hurt_from === undefined ? 1000 : 0;
        // one with a name is not hit back: that is for the one who asks to say, who is told of it
        this.also = also ?? ((entity, away) => isThreat(entity, away, this.hurt_by) && !spared(entity) && away < NOTICE);
        this.stance = new Stance(ctx);
        this.killed = []; // names
        this.fought = new Map(); // id: name, of those that were hit
        this.target = null;
        this.since_strike = 100;
        this.states = 0;
        this.no_way = new Map(); // id: journeys
        this.cut_for = new Map(); // id: states of journeys to it that something else cut short
        this.nearest = new Map(); // id: how near a journey to it got
        this.side = 1;
        this.left_alone = left_alone; // only for the choice of whom to face. One of them that comes is got out of the way of like any other
        this.waited = 0; // states
        this.came = { id: null, at: 0 }; // who came nearer last, and the state in which it did
        this.stuck = 0; // states without a step to an enemy that is out of reach
        this.held_back = 0; // states
        this.no_blow = 0; // states
        this.no_ways = 0;
        this.in_air = 0; // states
        this.hissing = new Set(); // ids of creepers
        this.going_out = new Set(); // of these, whose fuse burns back
        this.swollen = new Map(); // id: how far, when last looked at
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
        this.against ??= this.target; // not another with each enemy: a change of weapon costs its charge
        this.kit = kitOf(items, selected, this.against);
        this.selected = selected;
    }

    /** Takes a slot in hand without waiting for it. */
    take(slot) {
        if (this.selected === slot) return;
        this.selected = slot;
        this.stance._ask(this.body.select(slot));
    }

    /** Puts the arrow back. Letting go of a drawn bow shoots, whoever stands there by then: only the mod may do that, which looks. */
    putBowAway() {
        const { bow, melee } = this.kit ?? {};
        if (bow?.name === 'bow' && this.selected === bow.slot) this.take(melee.slot !== bow.slot ? melee.slot : (bow.slot + 1) % HOTBAR);
    }

    /** Those of the last seconds that a blow or an arrow must not hit, and those that are there now. */
    toSpare() {
        return this.memory.entities.filter(({ living, dying, seen_at }) => living && !dying && Date.now() - seen_at < SPARED_MS);
    }

    /** Whom a blow may reach besides the one it is for. */
    fair() {
        return [...this.threats, ...this.all.filter(entity => this.wanted(entity))];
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
     * @returns {Promise<{ended: 'killed' | 'hit' | 'gone' | 'hurt' | 'near' | 'no shot' | 'no arrows' | 'no blow' | 'no way' | 'too long', name}>}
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
            if (this.body.has_control) {
                this.putBowAway();
                await this.stance.rest();
            }
        }
    }

    /** What the last state tells: hits given and taken, and who fell. */
    _notice() {
        const { state } = this;
        this.since_strike++;
        if (state.strikes !== this.strikes) {
            this.strikes = state.strikes;
            this.since_strike = this.no_blow = this.no_ways = this.waited = 0;
            this.set_out.at = null;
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
            if (!this._isDead(state.hurt.by)) this.left_alone.delete(state.hurt.by); // it has come to where it can be fought
            this.hurt_ago = 0;
            if (state.hurt.kind?.startsWith('explosion')) this.blown_up = true;
            this.behind = state.hurt.by === undefined && state.hurt.from !== undefined && isBlow(state.hurt) ? { from: state.hurt.from, since: this.states } : null;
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
            this.left_alone.set(entity.id, { why: DEAD });
            if (entity.id === this.target?.id) this.target = null;
        }
    }

    /** Whom to face: the nearest of those that matter, but not another one every moment. */
    _choose() {
        // one that lies dying is no enemy any more, also when it fell before this fight
        const all = this.around().filter(({ id, dying }) => !dying && !this._isDead(id));
        this._takeBack(all);
        this.all = all;
        this.lit = all.find(({ id }) => id === this.lit?.id) ?? this.lit; // the last that was seen of it
        // seen to hiss once, it does until it is over
        this.going_out = new Set(all.filter(({ id, swelling = 0 }) => { // its fuse burns back: it does so only once the player is out of its reach
            const before = this.swollen.get(id) ?? 0;
            this.swollen.set(id, swelling);
            return swelling < before || swelling === before && this.going_out.has(id);
        }).map(({ id }) => id));
        this.hissing = new Set(all.filter(entity => isLit(entity) || entity.swelling > 0 && this.hissing.has(entity.id)).map(({ id }) => id));
        for (const { id } of all) if (!this.noticed.has(id)) this.noticed.set(id, this.states);
        const all_noticed = all.filter(({ id }) => this.states - this.noticed.get(id) >= REACTION_TICKS);
        this.unnoticed = all_noticed.length < all.length;
        const threats = this.threats = all_noticed.filter(entity => this.also(entity, entity.away) && !entity.player);
        const wanted = all_noticed.filter(entity => this.wanted(entity) && !this.left_alone.has(entity.id));
        const cost = (entity) => entity.away - (entity.id === this.target?.id ? 1.2 : 0) - (entity.type === 'creeper' ? entity.swelling ? 4 : 2 : 0) + (entity.fresh ? 0 : 3);
        const open = ({ id }) => !this.left_alone.has(id);
        const near = threats.filter(entity => open(entity) && entity.away < (entity.type === 'creeper' ? 7 : 5));
        // the one that was asked for, unless another is at one's throat
        const from = near.length ? [...near, ...wanted.filter(({ away }) => away < 5)] : wanted.length ? wanted : threats.filter(entity => open(entity) && entity.away < 10);
        const chosen = from.sort((a, b) => cost(a) - cost(b))[0];
        if (chosen) {
            if (chosen.id !== this.target?.id) this.no_blow = 0;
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
        if (!foe.fresh && foe.type === 'creeper') return this._lookFor(foe);
        const line = lineTo(this.memory, state, foe, 0.02, inShallows(this.memory, foe));
        const reach = reachTo(foe, state);
        const free = reach > 0 && (foe.away - 1.2 < line.length && !(this.stuck > STUCK) || foe.away < reach); // 0 for one that is too far up or down
        const crowd = this.threats.filter(({ id, away }) => id !== foe.id && away < 5);
        const behind = this._behind();
        if (behind) crowd.push(behind);
        if (behind && foe.away > 5) return this._turnRound(behind);
        if (this.shoot) {
            if (!this.kit.bow) return { ended: 'no arrows', name: this.name };
            if (this._shoots(foe, crowd)) return this._shoot(foe);
            if (this.shoot === 'leave' && this.no_shot === foe.id) return { ended: 'no shot', name: this.name };
            if (this.shoot === 'leave' && [foe, ...crowd].some(({ away }) => away < SHOOT_FROM)) return { ended: 'near', name: this.name };
        }
        this.drawn_for = 0;
        this.friend = this._besideIt(foe);
        this.take(this.kit.melee.slot);
        if (this._leavesLit()) {
            this.way = null;
            return undefined;
        }
        this.in_air = state.on_ground ? 0 : this.in_air + 1;
        if (!free) {
            if (this.in_air && this.in_air < JUMP) return undefined; // from up there the ground looks like a drop
            if (this._backsOffLit()) return undefined;
            if (this.no_way.get(foe.id) >= NO_WAY || this.no_ways >= NO_WAYS) {
                // another of them may stand where one can get to
                if (this.no_ways >= NO_WAYS || !this._leaves(foe, UNREACHED)) return { ended: 'no way', name: this.name };
                this.no_way.delete(foe.id);
                return undefined;
            }
            if (!(this.stuck > STUCK) && this._comes(foe) && this.waited++ < WAITS) {
                stance.face(foe.id, blowAt(foe, state, this.toSpare(), this.fair(), false));
                stance.hold(state.in_water ? ['jump'] : []);
                return undefined;
            }
            this.way = foe;
            return undefined;
        }
        this.way = null;
        this.no_way.delete(foe.id);
        this.cut_for.delete(foe.id);

        const ready = Math.max((0.95 - (state.charge ?? 1)) * this.kit.melee.ticks, HURT_AGAIN - this.since_strike, 0);
        const shield = this._shields(foe, crowd, ready, reach);
        this.held_back = ready <= 0 && !shield ? this.held_back + (foe.away < reach + 0.2) : 0;
        if (ready <= 0 && !shield && foe.away < reach) this.no_blow++;
        if (this.no_blow > GIVES_UP) {
            this.no_blow = 0;
            return this._leaves(foe, UNHIT) ? undefined : { ended: 'no blow', name: this.name, friend: this.friend };
        }
        // the mod lets go of one it did not see for half a second, and has to be asked again
        if (foe.fresh && state.creature?.id !== foe.id && this.states % 4 === 0) stance.aimed = null;
        stance.face(foe.id, blowAt(foe, state, this.toSpare(), this.fair(), !shield));
        if (state.on_ground) this.ground = state.y;
        if (!stance.keys.includes('forward')) this.runs = false;
        const critical = !shield && this._jumpsToHit(foe, crowd, ready);
        const { wish, sprint } = this._where(foe, crowd, ready, reach, line);
        // off the ground the steps are judged as from where it jumped
        const steps = wish && step(this.memory, this.jumped ? { ...state, y: this.ground } : state, wish, { last: stance.keys, wade: inShallows(this.memory, foe) && wish.x * (foe.x - state.x) + wish.z * (foe.z - state.z) > 0 });
        this.cornered = !!wish && !steps;
        this.stuck = this.cornered && foe.away > reach ? this.stuck + 1 : 0; // no step is known to be safe: a journey looks at the ground and plans
        const keys = steps ? [...steps.keys] : [];
        if (steps?.jump || critical || this._jumpsForIt(foe)) keys.push('jump');
        if (sprint && !this.jumped && keys.includes('forward') && !keys.includes('left') && !keys.includes('right') && state.food > 6 && !shield) keys.push('sprint');
        if (keys.includes('sprint')) this.runs = true;
        if (shield) keys.push('use');
        stance.hold(keys);
        return undefined;
    }

    /** Whether one is on its way here by itself. One waits for that and looks at it, and does not set off over steps with the eyes on the feet.
     * Not for a creeper: who stood there had not seen the ground beside, knew no step back when it lit, and was blown up.
     * Nor with others about: a skeleton shoots at who stands there, and two arrive together. */
    _comes(foe) {
        if (!foe.fresh || foe.type === 'creeper' || isShooter(foe) || !isThreat(foe, foe.away, this.hurt_by) || this.threats.some(({ id }) => id !== foe.id)) return false;
        if (this.all.some(other => other.id !== foe.id && isShooter(other) && isThreat(other, other.away))) return false; // also one that is to be left alone
        if (approachOf(this.body).comes(foe.id)) this.came = { id: foe.id, at: this.states };
        return this.came.id === foe.id && this.states - this.came.at < COMING;
    }

    /** Lets one be for another that is wanted. @returns {boolean} whether there is another, in view or not. */
    _leaves(foe, why) {
        const other = ({ id, living, dying, seen_at }) => id !== foe.id && living && !dying && Date.now() - seen_at < KNOWN_MS && !this.left_alone.has(id);
        if (!this.memory.entities.some(entity => other(entity) && this.wanted(entity))) return false;
        this.left_alone.set(foe.id, { why, x: foe.x, z: foe.z });
        return true;
    }

    _isDead(id) {
        return this.left_alone.get(id)?.why === DEAD;
    }

    /** One that was let be is no longer, once it is in view with a free line to it, or has moved from where it could not be hit. */
    _takeBack(all) {
        for (const entity of all) {
            const left = this.left_alone.get(entity.id);
            if (!left || !entity.fresh) continue;
            if (left.why === UNHIT ? flatDistance(entity, left) > MOVED : this._isOpen(entity, this.state)) this.left_alone.delete(entity.id);
        }
    }

    /** Whether the line to one is known to be free, and it is not too far up or down. */
    _isOpen(entity, state) {
        return reachTo(entity, state) > 0 && lineTo(this.memory, state, entity, 0.02, inShallows(this.memory, entity)).length > flatDistance(entity, state) - 1.2;
    }

    /** One that hit just now and is not seen, as one of those that are there: a step aside brings it into view. Null when there is none. */
    _behind() {
        const { behind, state } = this;
        if (!behind) return null;
        const at = unseenAt(state, behind.from);
        // it has shown, or is gone
        if (this.states - behind.since > BEHIND || this.threats.some(entity => entity.fresh && flatDistance(entity, at) < 1.5)) return this.behind = null;
        return { id: null, type: 'unseen', width: 0.6, away: flatDistance(at, state), ...at, from: behind.from, since: behind.since };
    }

    /** With nobody else near, it turns to the one that hits it. */
    _turnRound(behind) {
        const { state, stance } = this;
        this.putBowAway();
        this.drawn_for = 0;
        stance.along(behind.from, 15);
        const steps = step(this.memory, state, { x: state.x - behind.x, z: state.z - behind.z }, { last: stance.keys });
        stance.hold(steps ? [...steps.keys, ...steps.jump ? ['jump'] : []] : []);
        if (this.states - behind.since > TURN) this.behind = null;
        return undefined;
    }

    /** Where one to spare stays beside the enemy a sword would never be let go. A blow that falls out of a jump has no sweep. */
    _jumpsForIt(foe) {
        if (this.held_back <= HELD_BACK || this.edge) return false; // off the ground a blow throws it further
        if (this.friend) return true;
        // nobody is seen who could be the reason, so it is a try. With another enemy near only after longer, since one cannot get out of the way in
        // the air. But never to jump would be never to hit, for as long as somebody hidden stands there
        if (this.state.creature?.id !== foe.id || !/sword/.test(this.kit.melee.name) || this.held_back % NO_REASON >= 3) return false;
        if (this.threats.some(({ id, away }) => id !== foe.id && away < ALONE)) return this.held_back > 2 * NO_REASON;
        return this.held_back % (2 * NO_REASON) >= NO_REASON;
    }

    /** One to spare who is beside the enemy. */
    _besideIt(foe) {
        const fair = new Set(this.fair().map(({ id }) => id));
        return this.toSpare().find(entity => entity.id !== foe.id && !fair.has(entity.id) && flatDistance(entity, foe) < BESIDE);
    }

    /**
     * Whether to press jump now, for a blow that falls on the way down and does half as much again. Off the ground one cannot get out of the way,
     * so only where there is room, and so that the weapon is ready and the enemy there when it falls.
     */
    _jumpsToHit(foe, crowd, ready) {
        const { state } = this;
        const closes = this.was?.id === foe.id && foe.fresh ? Math.max(-0.1, Math.min(0.3, this.was.away - foe.away)) : 0;
        this.closes = this.was?.id === foe.id ? (this.closes ?? 0) * 0.7 + closes * 0.3 : 0;
        this.was = { id: foe.id, away: foe.away };
        if (this.jumped && (state.on_ground && this.states - this.jumped > 3 || this.states - this.jumped > JUMP)) this.jumped = 0;
        const left = this.jumped ? Math.max(0, FALLS - this.states + this.jumped) : FALLS;
        // how far off it is once the blow falls, and from how far that reaches
        this.then = foe.away - this.closes * left;
        if (this.jumped) return state.on_ground;
        this.from = reachTo(foe, { ...state, eye: state.eye + OFF_GROUND });
        // with bare hands it is no use: they hit again before the enemy is down, and the view would go up and down with it
        this.critical = HABITS.criticals && !!weaponOf(this.kit.melee.name) && this.no_blow < NO_BLOW && state.on_ground && !state.in_water && !state.climbing && foe.fresh && foe.type !== 'creeper' && !foe.baby && !TOO_QUICK.test(foe.type) && !this.hissing.size
            && crowd.every(({ away }) => away > OTHERS) && this.threats.filter(({ id, away }) => id !== foe.id && away < 2 * OTHERS).length <= 1 && foe.away < this.from + 2 && this._hasRoom();
        if (!this.critical || this.runs || this.since_strike < COMES_BACK || ready > FALLS || this.then > this.from - 0.1 || this.then < hitsAt(foe) + 0.2 || foe.away < reachTo(foe, state) && ready <= 0) return false;
        this.jumped = this.states;
        return true;
    }

    /** Whether one can jump here and come down a step beside: nothing over the head, and firm ground around. */
    _hasRoom() {
        const { state, memory } = this;
        const [x, y, z] = [state.x, state.y + 0.01, state.z].map(Math.floor);
        for (const up of [2, 3]) {
            const over = memory.get(x, y + up, z);
            if (!over || over.bottom !== undefined || over.liquid) return false;
        }
        for (let i = 0; i < 8; i++) {
            const way = along(i * 45);
            if (lineTo(memory, state, { x: state.x + way.x, z: state.z + way.z }, 0.05).problem) return false;
        }
        return true;
    }

    /** A creeper that was there a moment ago: looks where it is now, before anything else, and backs off meanwhile. */
    _lookFor(foe) {
        const { state, stance } = this;
        const last = this.memory.entity(foe.id);
        const yaw = yawTo(state, last);
        this.putBowAway();
        stance.along(yaw, 15);
        const off = { x: state.x - last.x, z: state.z - last.z };
        const steps = foe.away < 5 && step(this.memory, state, off, { last: stance.keys });
        stance.hold(steps ? [...steps.keys, ...steps.jump ? ['jump'] : []] : []);
        // it is not there any more
        if (Math.abs(wrap(yaw - state.yaw)) < 15 && Date.now() - last.seen_at > 1200) this.memory.forgetEntity(foe.id);
        return undefined;
    }

    /** Turns round and runs from a creeper that is about to blow up, when the ground behind is not known well enough to step back on. */
    _leavesLit() {
        const { state, stance } = this;
        const lit = this.all.find(({ id }) => this.hissing.has(id));
        if (lit) this.lit = lit;
        if (!lit || lit.away > CREEPER_OUT || lit.away > BLAST && this.going_out.has(lit.id)) {
            this.running_to = undefined;
            return this.running = false;
        }
        const off = { x: state.x - lit.x, z: state.z - lit.z };
        if (!this.running && step(this.memory, state, off, { least: 0.6 })) return false;
        let out = wayOut(this.memory, state, this.threats.filter(({ away }) => away < 10), this.running_to);
        const end = out?.ends && { x: state.x + along(out.yaw).x * out.room, z: state.z + along(out.yaw).z * out.room };
        // a corner that is hardly far enough, or hardly further off than here, is not worth turning round
        const enough = lit.away > BLAST ? CREEPER_OUT + 0.7 : Math.min(CREEPER_OUT + 0.7, lit.away + (this.running ? 0.2 : 1.5));
        const past = out && -(off.x * along(out.yaw).x + off.z * along(out.yaw).z) > lit.away * 0.4; // nor is a way that leads past it, right through the blast
        if (past || end && flatDistance(end, lit) < enough && !(this.running && lit.away > BLAST)) {
            // a wall behind is a corner. Ground that was never in view is not: who took it for one stood there until the blast
            const away = lit.away || 1, behind = lineTo(this.memory, state, { x: state.x + off.x / away * 3, z: state.z + off.z / away * 3 }, 0.05);
            if (!behind.unseen || lit.away > BLAST) {
                this.running_to = undefined;
                return this.running = false;
            }
            out = null;
        }
        this.running = true;
        // where nothing is known yet, a look there tells
        const yaw = out?.yaw ?? Math.atan2(-off.x, off.z) * 180 / Math.PI;
        this.running_to = yaw;
        stance.along(yaw, 20);
        const steps = step(this.memory, state, along(yaw), { last: stance.keys });
        const keys = steps ? [...steps.keys] : [];
        if (steps?.jump) keys.push('jump');
        if (keys[0] === 'forward' && !keys.includes('left') && !keys.includes('right') && state.food > 6) keys.push('sprint');
        stance.hold(keys);
        return true;
    }

    /** With no free line to the target, away from a creeper that hisses: a journey would be cut at once, with the keys still down. */
    _backsOffLit() {
        const { state, stance } = this;
        const lit = this.all.find(({ id, away }) => this.hissing.has(id) && away < CREEPER_OUT);
        if (!lit) return false;
        stance.face(lit.id, blowAt(lit, state, this.toSpare(), this.fair(), false));
        const steps = step(this.memory, state, { x: state.x - lit.x, z: state.z - lit.z }, { last: stance.keys });
        stance.hold(steps ? [...steps.keys, ...steps.jump ? ['jump'] : []] : []);
        return true;
    }

    /** Where to go, as a direction, or nothing to stand. */
    _where(foe, crowd, ready, reach, line) {
        const { state } = this;
        const to = { x: (foe.x - state.x) / (foe.away || 1), z: (foe.z - state.z) / (foe.away || 1) };
        const across = { x: -to.z * this.side, z: to.x * this.side };
        const mix = (a, b, share) => ({ x: a.x + b.x * share, z: a.z + b.z * share });
        const back = { x: -to.x, z: -to.z };
        const inland = this.no_blow < NO_BLOW ? this._edgeBehind(back) : null;
        this.edge = !!inland;
        if (this.states % 14 === 0 && !this.cornered && !inland && this.no_blow < NO_BLOW) this.side = Math.random() < 0.5 ? -this.side : this.side;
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
        if (foe.away > reach + 1.5) return { wish: pushed(to), sprint: line.length > 3 && !this.critical };
        // a post, or one to spare, stands in the way, and not from every side: a few steps round it, and a moment for the view to settle
        if (this.no_blow >= NO_BLOW && this.no_blow % NO_BLOW < ROUND) return { wish: pushed(mix(across, to, foe.away > reach - 0.4 ? 0.5 : 0)) };
        // the next blow would throw it down there: round the enemy, until there is ground behind it
        if (inland && (ready > 3 || this.friend)) return { wish: mix(across, inland, 0.5), sprint: true };
        // for a blow out of a jump it walks: one that runs hits no harder for falling
        if (this.jumped || this.critical && this.since_strike >= COMES_BACK - EARLY && ready <= FALLS + EARLY)
            return { wish: this.then > this.from - 0.3 ? to : this.then < hits + 0.6 ? pushed(back) : crowd.length ? pushed({ x: 0, z: 0 }) : null };
        // in to be there when the weapon is, and out of its reach until then. Also with bare hands: walking in, it lost
        // 8 of 12 real fights against two zombies, and 1 running in, though the simulated ones said the opposite
        if (ready <= 3) return { wish: foe.away > reach - 0.2 ? to : foe.away < hits ? pushed(back) : crowd.length ? pushed({ x: 0, z: 0 }) : null, sprint: true };
        if (foe.away < reach + 0.2) return { wish: pushed(this.cornered ? across : back) };
        return { wish: crowd.length ? pushed({ x: 0, z: 0 }) : null };
    }

    /** The way from an edge or lava onto which a blow would throw it, or null when there is none. */
    _edgeBehind(back) {
        const { state, memory } = this;
        const falls = (way) => {
            const { problem, length } = lineTo(memory, state, { x: state.x + way.x * THROW, z: state.z + way.z * THROW }, 0);
            return /drop|lava/.test(problem) ? THROW - Math.max(0, length) : 0;
        };
        if (!state.on_ground || !falls(back)) return null;
        const inland = { x: 0, z: 0 };
        for (let i = 0; i < 8; i++) {
            const way = along(i * 45), near = falls(way);
            inland.x -= way.x * near;
            inland.z -= way.z * near;
        }
        const length = Math.hypot(inland.x, inland.z);
        return length < 0.5 ? null : { x: inland.x / length, z: inland.z / length }; // on a ridge no side is better
    }

    /** Whether to have the shield up now. */
    _shields(foe, crowd, ready, reach) {
        if (!this.kit.shield || this.selected !== this.kit.melee.slot) return false;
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
            this.putBowAway();
            return undefined;
        }
        this.take(bow.slot);
        const spare = toSpare(this.toSpare(), foe.id, this.fair());
        const crossbow = bow.name === 'crossbow';
        const loading = crossbow && !bow.loaded;
        stance.face(foe.id, { speed: loading ? 0 : crossbow ? 3.15 : 3, loaded: crossbow && !loading, spare });
        // sideways while it can shoot back, or away from what comes nearer
        const to = { x: foe.x - state.x, z: foe.z - state.z };
        const wish = isShooter(foe) ? { x: -to.z * this.side, z: to.x * this.side } : foe.away < 9 ? { x: -to.x, z: -to.z } : null;
        if (this.states % 20 === 0) this.side = -this.side;
        const keys = wish && step(this.memory, state, wish, { last: stance.keys })?.keys || [];
        // under water an arrow gets nowhere, and there is no air
        const up = inWater(this.memory, state).deep ? ['jump'] : [];
        const clickable = !state.using && wouldUse(state);
        // The server says when a crossbow is loaded, and a slow one says it late. So the button stays down until the mod, which sees the bolt,
        // lets go of it. Then it is time to ask, and the mod shoots
        if (loading && state.using > 0) {
            this.pulls = true;
        } else if (this.pulls && !this.asked) {
            this.asked = true;
            stance._ask(this.look().then(() => { this.pulls = this.asked = undefined; }));
        }
        const press = !crossbow || loading;
        // letting go of the button and pressing it again are two states
        const again = this.shots_held !== state.shots;
        this.shots_held = state.shots;
        stance.hold([...keys, ...up, ...press && !clickable && !again ? ['use'] : []]);
        return undefined;
    }

    // ---- when it is not simply there ----

    /** Goes to it as one goes anywhere, until it can be fought. */
    async _goNear() {
        const { way: foe, stance } = this;
        this.way = null;
        stance.hold([]); // the journey thinks first, and does not know which keys are down
        const before = await this.stance.next();
        const { hurt, health } = before;
        // from where the first journey began, or each would lead further off than the last
        this.set_out.at ??= { x: before.x, z: before.z };
        const stray = Math.max(0, STRAY + Math.min(0, flatDistance(foe, this.set_out.at) - foe.away)); // never less than from here
        // the nearest any journey got to it, or one that went astray would count its way back
        const began = Math.min(foe.away, this.nearest.get(foe.id) ?? Infinity);
        let nearest = began, since = 0, lost_way = false, cut = false, comes = false;
        const comesUp = (state) => {
            this.state = state;
            if (state.health <= this.low || state.hurt?.count !== hurt?.count) return true;
            const at = this.memory.entity(foe.id);
            if (!at || Date.now() - at.seen_at > LOST_MS + 4000) return true;
            if (this.around().some(entity => entity.type === 'creeper' && isLit(entity) && entity.away < CREEPER_OUT)) return cut = true;
            this._takeBack(this.around());
            const others = this.around().some(entity => entity.id !== foe.id && this.also(entity, entity.away) && entity.away < 4 && !this.left_alone.has(entity.id));
            const away = flatDistance(at, state);
            this.states++;
            since++;
            if (away < nearest - 0.5) [nearest, since] = [away, 0];
            // it goes round and round, further and further away, when there is a way for a cow and not for a player
            lost_way = since > NO_NEARER || this.states > MAX_STATES;
            there = (state.on_ground || state.in_water) && away < 6 && reachTo(at, state) > 0 && Date.now() - at.seen_at < FRESH_MS && lineTo(this.memory, state, at, 0.02, inShallows(this.memory, at)).length > away - 1.2 && (!(this.stuck > STUCK) || away < reachTo(at, state));
            comes = !(this.stuck > STUCK) && (state.on_ground || state.in_water) && this.waited < WAITS && this._comes({ ...at, away, fresh: Date.now() - at.seen_at < FRESH_MS });
            cut = others && !there && !lost_way;
            return others || there || lost_way || comes;
        };
        let reason = null, there = false;
        const own = cutShort(this.ctx, comesUp);
        own.eyes_on = () => { const at = this.memory.entity(foe.id); return at && Date.now() - at.seen_at < FRESH_MS ? at : null; };
        try {
            // with a bow it goes there to get far enough off, or a free line, and need not arrive
            reason = await travelTo(own, { name: foe.type, point: foe, entity: foe }, foe.type === 'creeper' ? CREEPER_LIGHTS + 1 : 1.5, undefined, { stray: this.shoot ? undefined : stray });
        } catch (error) {
            if (!(error instanceof CutShort)) throw error;
        }
        this.stuck = 0;
        stance.forget();
        this.state = await stance.next();
        // hit on the way, or there at once, it is not that there is no way
        this.nearest.set(foe.id, nearest);
        const nearer = nearest <= began - 1;
        // that something else came up says nothing of the way, unless it goes on so
        const cut_for = cut && !nearer ? (this.cut_for.get(foe.id) ?? 0) + since : 0;
        this.cut_for.set(foe.id, cut_for >= NO_NEARER ? 0 : cut_for);
        if (reason || !there && !comes && !nearer && this.state.health >= health && (!cut || cut_for >= NO_NEARER)) {
            this.no_way.set(foe.id, reason === NONE_NEAR ? NO_WAY : (this.no_way.get(foe.id) ?? 0) + 1);
            this.no_ways++;
            // now, since it may be out of view here, and then nothing else would strike it off
            if (reason === NONE_NEAR && this._leaves(foe, UNREACHED)) this.no_way.delete(foe.id);
        } else if (!cut) {
            this.no_way.delete(foe.id);
        }
        this.why = reason ?? this.why;
    }

    /** None is in view: turns once to where it was hurt from, or where the last one was. To look all round is for whoever asked. */
    _search() {
        const { state, stance } = this;
        this.putBowAway();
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
}

// ---- tasks ----

const listed = (names) => Object.entries(Object.groupBy(names, name => name)).map(([name, all]) => `${all.length} ${name}`).join(' and ');

const noWay = (name, { why }) => `You cannot get to the ${name}${why ? `: ${why}` : ''}.`;

/** One to fight that is in view, looking for it when there is none. Null when there is none, with the reason told. */
async function findOne(ctx, target, asked, range, left_alone) {
    const { memory } = ctx.body;
    const wanted = (entity) => asked(entity) && !left_alone.has(entity.id);
    const nearest = (state, ms) => memory.entities.filter(entity => !entity.dying && Date.now() - entity.seen_at < ms && wanted(entity) && distance(entity, state) <= range)
        .sort((a, b) => distance(a, state) - distance(b, state))[0];
    const seen = nearest(await ctx.nextState(), FRESH_MS);
    if (seen) return seen;
    // a name tag tells where to go, and is never enough for a blow or a shot
    const atTag = async (tag) => {
        const reason = await travelTo(ctx, tag, 2);
        const there = nearest(await ctx.nextState(), FRESH_MS);
        if (!there) ctx.fail(`You see only the name tag of ${tag.name}, and did not get to where you see more${reason ? `: ${reason}` : ''}.`);
        return there ?? null;
    };
    const found = await find(ctx, target, range);
    if (!found) return null;
    if (found.tagged) return atTag(found);
    if (wanted(found.entity)) return found.entity;
    // find takes the nearest of its kind, also one that is spared. Another may stand beside it, told of a moment later, or elsewhere
    for (let i = 0; i < TOLD_STATES; i++) {
        const other = nearest(await ctx.nextState(), FRESH_MS);
        if (other) return other;
    }
    const known = nearest(await ctx.nextState(), KNOWN_MS);
    if (known) {
        const again = await find(ctx, { entity_id: known.id }, range);
        return again?.tagged ? atTag(again) : again?.entity ?? null;
    }
    const why = left_alone.get(found.entity.id)?.why;
    if (why && why !== DEAD) {
        ctx.fail(`The only ${nameOf(found.entity)} you see is entity ${found.entity.id}, which ${why}.`);
        return null;
    }
    ctx.fail(`The only ${nameOf(found.entity)} you see is left alone: entity ${found.entity.id} ${spared(found.entity) ?? 'is dying'}. It is attacked only by its id.`);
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
    const left_alone = new Map(); // also in the next fight, or it would go back to the one it could not get to
    const set_out = { at: null };
    let mine = 0, losses = 0, hurt_from, last = null, again = false;
    const so_far = () => killed.length ? `You killed ${listed(killed)}. ` : '';
    const over = async (text) => ctx.fail(`${so_far()}${text} ${await situation(ctx)}`);
    while (mine < num) {
        const { hurt } = await ctx.nextState();
        try {
            // a look round is no time to be hit from behind
            const own = cutShort(ctx, state => state.hurt?.count !== hurt?.count && (again || isBlow(state.hurt)));
            if (hurt_from === undefined && !await findOne(own, target, wanted, range, left_alone)) return ctx.log(`${so_far()}${last ? `The ${last} got away. ` : ''}${await situation(ctx)}`);
        } catch (error) {
            if (!(error instanceof CutShort)) throw error;
            hurt_from = (await ctx.nextState()).hurt?.from;
        }
        const fight = new Fight(ctx, wanted, { low: min_health, left_alone, once, shoot, hurt_from, set_out });
        const { ended, name = what, friend } = await fight.run(num - mine);
        hurt_from = undefined;
        again = true;
        mine += fight.done ?? 0;
        killed.push(...fight.killed);
        if (ended === 'killed') continue;
        const from = (entity, away) => fight.fought.has(entity.id) || attacks(entity, away, hurters(ctx.body, fight.state));
        if (ended === 'hit') return ctx.log(`${so_far()}You hit the ${name} once. ${await situation(ctx)}`);
        if (ended === 'gone') {
            if (fight.fell_by_itself) return over(`The ${what} died, but not by your hand.`);
            if (fight.blown_up || fight.lit?.swelling > 0.6) return over('The creeper blew up.'); // the last that was seen of it
            last = fight.target && name; // one that was killed did not get away
            const journeys = fight.no_way.get(fight.target?.id) ?? 0; // to this one. Another may have been out of reach
            if (journeys >= NO_WAY) return over(noWay(name, fight));
            losses += 1 + journeys;
            if (losses < LOSSES) continue;
            return over(`The ${name} keeps getting out of view, so you stopped.`);
        }
        if (ended === 'hurt') return over(`You stopped fighting the ${name}, because your health was down to ${Math.round(fight.state.health)}, and your limit is ${min_health}. ${await backOut(ctx, from)}`);
        if (ended === 'near') return over(`The ${name} came too near to shoot. ${await backOut(ctx, from)}`);
        if (ended === 'no shot') return over(`You have no free shot at the ${name}: something is in the way, or one that must not be hit.`);
        if (ended === 'no arrows') return over('You have no bow or crossbow in your hotbar, or no arrows.');
        if (ended === 'no blow' && friend) return over(`You cannot hit the ${name} without hitting the ${nameOf(friend)} beside it.`);
        if (ended === 'no blow') return over(`You cannot hit the ${name}: something is in the way.`); // whom the bot does not see it does not name, nor hint at
        if (ended === 'no way') return over(noWay(name, fight));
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
