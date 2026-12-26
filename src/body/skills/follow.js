import { distance, findSomebody, flatDistance, seenAgo, yawTo } from './look.js';
import { lineOver } from './ground.js';
import { Track, groundAt } from './track.js';
import { isDrowning, isUnderWater } from './air.js';
import { travel } from './travel.js';

// Staying near somebody, as a friend would. travel() does the walking, and is given a point on the way they took.

const LEAST = 2; // blocks to keep. Nearer one pushes them
const SETS_OFF = 1; // blocks further away than it is to keep, before it goes after them
const TOO_NEAR = 1.4;
const BEHIND = 1; // blocks nearer than it is to keep, where it walks behind them
const LEAVES_VIEW = 35; // degrees to the side. One sees about 50
const TOP_OF_VIEW = 28; // degrees up or down. One sees 35
const IN_SIGHT = 22; // the same, for where it turns to then
const STEADY = 6; // degrees that they may be off the middle of the view as it walks behind them
const RUNS = 1.5; // blocks further away than it is to keep, to run
const SLIDES = 0.4; // blocks that it goes on after letting go. Nearer than it is to keep, there is no time to turn round for who comes back
const OPEN = 8; // states with a clear way to them, before it leaves the way travel() has planned
const STUCK = 30; // states without getting on
const ASIDE = 1.2; // blocks off the line of somebody who comes by. Two bodies are 0.6 wide
const COMING = 10; // blocks. From nearer it lets somebody who comes to it come, as walking at each other leaves no time to get aside
const LATE = 10; // states more than they need to get here
const DOWN = 55; // degrees, to see the ground beside its own feet and as much as can be of who comes
const GLANCE = 14; // states at most
const KNOWS = 3; // blocks behind it
const AHEAD = 10; // blocks it goes on in front of them before it looks back
const SEARCH = 60; // blocks walked for a way to somebody who stands still
const WALKS_ON = 4; // blocks beyond where somebody was last, to look round a corner
const WAIT = 100; // states before it tries again to get to somebody it found no way to
const GIVES_UP = 600; // states of that
const CIRCLE = 300; // degrees. The view is some 100 wide
const LOOK_STATES = 6; // for the mod to tell what is in view now

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
const at = ({ x, y, z }) => `(${[x, y, z].map(Math.floor).join(', ')})`;
const heading = ({ x, z }) => ['south', 'south-west', 'west', 'north-west', 'north', 'north-east', 'east', 'south-east'][((Math.round(Math.atan2(-x, z) / Math.PI * 4) % 8) + 8) % 8];

/** The pitch nearest to one in which somebody is well in view. */
function pitchFor(state, there, pitch, within = IN_SIGHT) {
    const to = Math.atan2(state.y + 1.62 - there.y - 0.9, flatDistance(state, there)) * 180 / Math.PI;
    return clamp(pitch, Math.max(to - within, -80), Math.min(to + within, 80));
}

/** Thrown out of a walk that is no longer wanted. */
class Leave extends Error {}

/** The keys that move towards a world direction while looking along yaw. */
export function keysTowards(yaw, { x, z }) {
    const off = wrap(yawTo({ x: 0, z: 0 }, { x, z }) - yaw) * Math.PI / 180;
    const keys = [];
    if (Math.abs(Math.cos(off)) > 0.38) keys.push(Math.cos(off) > 0 ? 'forward' : 'back');
    if (Math.abs(Math.sin(off)) > 0.38) keys.push(Math.sin(off) > 0 ? 'right' : 'left');
    return keys;
}

/**
 * Walks as travel() does, until watch(state) gives something. It is asked in every state in which one can stop, not in the
 * middle of a jump.
 * @param {Object} [options] - as those of travel().
 * @returns {Promise<{left?: *, reason?: string | null}>} what watch gave, or what travel() did.
 */
export async function travelUntil(ctx, goal, watch, { search, stay = false } = {}) {
    let left;
    const watched = {
        __proto__: ctx,
        async nextState() {
            const state = await ctx.nextState();
            const wants = watch(state);
            if (!wants || !(state.on_ground || state.in_water || state.climbing)) return state;
            left = wants;
            throw new Leave();
        },
    };
    try {
        return { reason: (await travel(watched, goal, { search, stay })).reason };
    } catch (error) {
        if (!(error instanceof Leave)) throw error;
        await ctx.body.hold([]);
        return { left };
    }
}

/** Looks out for somebody, and gets out of their way. For skills that have to do with others. */
export class Companion {
    constructor(ctx, found) {
        // whoever takes a state here, also travel(), has the track up to date
        this.track = new Track(ctx.body, found);
        const { track } = this;
        this.ctx = {
            __proto__: ctx,
            async nextState() {
                const state = await ctx.nextState();
                track.update();
                return state;
            },
        };
        this.body = ctx.body;
        this.held = '';
    }

    hold(keys) {
        if (keys.join() === this.held) return undefined;
        this.held = keys.join();
        return this.body.hold(keys);
    }

    /** Stands, or keeps afloat. */
    rest(state) {
        return this.hold(state.in_water && !state.on_ground ? ['jump'] : []);
    }

    /** Gets to where there is air: on to them if they have some, else wherever it knows of any. */
    async breathe() {
        const { track } = this;
        const have_air = () => track.in_view && !isUnderWater(this.body.memory, track.ground);
        if (have_air()) {
            await this.walk(() => ({ ...track.ground, radius: 1 }), state => !have_air() || distance(track.at, state) < TOO_NEAR
                || !isUnderWater(this.body.memory, state), SEARCH);
        }
        const { x, y, z, ...state } = await this.ctx.nextState();
        if (this.isDrowning({ x, y, z, ...state })) await travel(this.ctx, () => ({ x, y, z, radius: 1 }));
        this.held = '';
    }

    isDrowning(state) {
        return isDrowning(this.body.memory, state);
    }

    /** Walks until watch gives something, see travelUntil. */
    async walk(goal, watch, search) {
        const result = await travelUntil(this.ctx, goal, watch, { search, stay: true }); // rest() keeps it afloat
        this.held = '';
        return result;
    }

    /** Turns the head to them once they are about to leave the view, and leaves it alone otherwise. */
    async keepInView(state) {
        const { at: there } = this.track;
        if (flatDistance(state, there) < 0.5) return; // over or under it, where a direction means nothing
        const yaw = yawTo(state, there);
        const pitch = this.facing_pitch ?? state.pitch;
        const above = pitchFor(state, there, pitch, TOP_OF_VIEW) !== pitch;
        if (!above && Math.abs(wrap(yaw - (this.facing ?? state.yaw))) < LEAVES_VIEW) {
            if (this.facing !== undefined && state.aimed) this.facing = this.facing_pitch = undefined;
            return;
        }
        this.facing = yaw;
        this.facing_pitch = pitchFor(state, there, clamp(state.pitch, -10, 25));
        await this.body.aimAlong(yaw, this.facing_pitch);
    }

    /** Waits until they come into view, for as long as it takes to turn there and look. @returns {Promise<boolean>} */
    async _seenAfterTurn() {
        for (let i = 0, after = 0; i < 45 && after < LOOK_STATES; i++) {
            const state = await this.ctx.nextState();
            if (this.track.found) return true;
            if (state.aimed) after++;
        }
        return false;
    }

    /** One look all around, in one movement. @returns {Promise<boolean>} whether they came into view. */
    async lookAround(way) {
        let state = await this.ctx.nextState();
        const pitch = clamp(state.pitch, -10, 25);
        for (let turned = 0, i = 0; turned < CIRCLE && i < 100 && !this.track.found; i++) {
            await this.body.aimAlong(state.yaw + way * Math.min(100, CIRCLE - turned + 5), pitch);
            const { yaw } = state;
            state = await this.ctx.nextState();
            turned += Math.abs(wrap(state.yaw - yaw));
        }
        if (!this.track.found) return this._seenAfterTurn();
        await this.body.aimAlong(yawTo(state, this.track.at), pitchFor(state, this.track.at, pitch));
        // the ground over there too, or travel() goes back the way it knows
        for (let i = 0, after = 0; i < 45 && after < LOOK_STATES; i++) if ((await this.ctx.nextState()).aimed) after++;
        return this.track.found;
    }

    /**
     * They are out of view: looks where they must have gone, goes to where they were last, and looks around there. If they were
     * walking it goes on a little the way they went before that, since a corner can hide them from where they were.
     * @returns {Promise<boolean>} whether they are in view again, or their name tag is.
     */
    async regain(over = () => null) {
        const { track } = this;
        const { ground, velocity, moving } = track;
        let state = await this.ctx.nextState();
        await this.rest(state);
        const went = { x: track.at.x + velocity.x * 15, y: track.at.y, z: track.at.z + velocity.z * 15 };
        const pitch = pitchFor(state, went, clamp(state.pitch, -10, 25));
        if (Math.abs(wrap(yawTo(state, went) - state.yaw)) > 20 || Math.abs(pitch - state.pitch) > 20) {
            await this.body.aimAlong(yawTo(state, went), pitch);
            if (await this._seenAfterTurn()) return true;
        }
        if (await this._letCome(over)) return true;
        if (over(state)) return false;
        // in one go: to where they were, and on without a stop
        let on = null;
        const shows = track.tag_at;
        const watch = (now) => {
            if (!on && moving && flatDistance(now, ground) < 1) on = this._beyond(ground, velocity);
            return track.found ? 'seen' : over(now);
        };
        const { left, reason } = await this.walk(() => ({ ...on ? { ...on, radius: 0.7 } : { ...ground, radius: 0.5 }, shows }), watch, SEARCH);
        if (left) return track.found;
        if (!on) this.no_way = reason;
        state = await this.ctx.nextState();
        const way = moving && Math.sign(wrap(yawTo({ x: 0, z: 0 }, velocity) - state.yaw)) || 1;
        if (await this.lookAround(way)) return true;
        if (on || reason || !moving) return false;
        // it had not seen the ground beyond until now
        on = this._beyond(ground, velocity);
        if (!on || over(await this.ctx.nextState())) return false;
        await this.walk(() => ({ ...on, radius: 0.7 }), watch, SEARCH);
        return track.found || this.lookAround(way);
    }

    /**
     * Waits for somebody who was on the way here when they went out of view, such as behind the end of the wall that it stepped round.
     * To go and look for them would be to walk into them.
     * @returns {Promise<boolean>} whether they came into view, or their name tag did.
     */
    async _letCome(over) {
        const { track } = this;
        let state = await this.ctx.nextState();
        if (!this._isOnTheWay(state)) return track.found;
        for (let left = flatDistance(state, track.at) / track.speed + LATE; left > 0 && !track.found && !over(state); left--) {
            await this.rest(state);
            state = await this.ctx.nextState();
        }
        return track.found;
    }

    /** Whether they were going about in its direction when last seen, from near. */
    _isOnTheWay(state) {
        const { track } = this;
        const off = { x: state.x - track.at.x, z: state.z - track.at.z }, away = Math.hypot(off.x, off.z);
        return track.moving && away <= COMING && (off.x * track.velocity.x + off.z * track.velocity.z) / track.speed >= away * 0.7;
    }

    /** A place a little further the way they went, by the ground that was seen there, or null. */
    _beyond(ground, { x, z }) {
        const { memory } = this.body;
        const speed = Math.hypot(x, z);
        for (const far of [WALKS_ON, WALKS_ON / 2]) {
            const to = { x: ground.x + x / speed * far, z: ground.z + z / speed * far };
            const y = groundAt({ get: (...at) => memory.get(...at) }, to.x, ground.y, to.z);
            if (y !== null) return { ...to, y };
        }
        return null;
    }

    /** Where to stand to be out of the way of somebody who comes along a line: a level step to the side, or null. */
    _aside(state, { along, side }) {
        const { memory } = this.body;
        const left = { x: along.z, z: -along.x }; // where side goes up
        const ways = [];
        for (const way of [1, -1]) {
            const off = ASIDE - side * way;
            if (off <= 0) return { x: state.x, z: state.z };
            for (const back of [0, 0.7, -0.7]) {
                const to = { x: state.x + left.x * way * off + along.x * back, z: state.z + left.z * way * off + along.z * back };
                if (this._isLevel(memory, state, to)) ways.push({ ...to, off: Math.hypot(off, back) });
            }
        }
        return ways.sort((a, b) => a.off - b.off)[0] ?? null;
    }

    _isLevel(memory, state, to) {
        const line = lineOver(memory, state, to);
        return !line.problem && !line.rises.length && Math.abs(line.floor - state.y) < 0.6;
    }

    /**
     * Looks down in front of its feet if it has not seen what is beside them. Without that it knows no place to step to, and had to turn
     * all the way round while they walked into it.
     * @returns {Promise<Object>} the state after that.
     */
    async _glanceDown(state, { along, side }) {
        const { memory } = this.body;
        const unseen = (now) => [1, -1].every(way => {
            const off = Math.max(0, ASIDE - side * way) * way;
            return lineOver(memory, now, { x: now.x + along.z * off, z: now.z - along.x * off }).unseen;
        });
        if (this.glanced && flatDistance(this.glanced, state) < 1 || !unseen(state)) return state;
        this.glanced = state;
        const { yaw, pitch } = state;
        await this.hold([]);
        await this.body.aimAlong(yaw, DOWN);
        for (let i = 0; i < GLANCE && unseen(state); i++) state = await this.ctx.nextState();
        await this.body.aimAlong(yaw, clamp(pitch, -10, 25));
        return state;
    }

    /** The next step in a direction: {free, unseen, way}. In a passage that is to the middle of it, away from the walls. */
    _further(state, along) {
        const { memory } = this.body;
        const straight = { x: state.x + along.x * 1.2, z: state.z + along.z * 1.2 };
        const middle = { x: Math.floor(straight.x) + 0.5, z: Math.floor(straight.z) + 0.5 };
        const to = [straight, middle].find(point => this._isLevel(memory, state, point));
        return { free: !!to, unseen: !!lineOver(memory, state, middle).unseen, way: to && { x: to.x - state.x, z: to.z - state.z } };
    }

    /** Makes room for them: to the side, and where that is not possible further along until it is. */
    async stepAside(state) {
        const first = this.track.comesAt(state);
        if (first) state = await this._glanceDown(state, first);
        for (let i = 0; i < 60; i++) {
            const comes = this.track.comesAt(state);
            if (!comes) break;
            const spot = this._aside(state, comes);
            if (spot) {
                await this.stepTo(spot);
                break;
            }
            const on = this._further(state, comes.along);
            // to turn takes half a second, so it begins before it is at the end of the ground it has seen
            const { x, z } = comes.along;
            if (on.unseen || on.free && lineOver(this.body.memory, state, { x: state.x + x * KNOWS, z: state.z + z * KNOWS }).unseen) {
                await this._goAhead(comes.along);
                break;
            }
            if (!on.free) break; // a dead end. They have to stop too
            await this.hold(keysTowards(state.yaw, on.way));
            state = await this.ctx.nextState();
        }
        await this.hold([]);
    }

    /** Turns round and goes along in front of them, until there is room at the side. */
    async _goAhead(along) {
        const { at: from } = this.track;
        await this.body.aimAlong(yawTo({ x: 0, z: 0 }, along), 20);
        for (let i = 0, went = 0, before = null; i < 80 && went < AHEAD; i++) {
            const state = await this.ctx.nextState();
            went += before ? flatDistance(before, state) : 0;
            before = state;
            const spot = this._aside(state, { along, side: (state.x - from.x) * along.z - (state.z - from.z) * along.x });
            if (spot) return this.stepTo(spot);
            const { free, way } = this._further(state, along);
            if (!free && i > 3 && state.aimed) break; // before that it may be the last aim it is on
            await this.hold(free ? keysTowards(state.yaw, way) : []);
        }
        return this.hold([]);
    }

    /** Some steps to a point near by, in whatever direction, without turning. The way there has to be level. */
    async stepTo(point) {
        for (let i = 0; i < 40; i++) {
            const state = await this.ctx.nextState();
            const off = { x: point.x - state.x, z: point.z - state.z };
            if (Math.hypot(off.x, off.z) < 0.25) break;
            await this.hold(keysTowards(state.yaw, off));
        }
        await this.hold([]);
    }

    /** What to say when they are gone. */
    lostText() {
        const { track } = this;
        const way = track.moving ? `, going ${heading(track.velocity)}` : '';
        return `You lost ${track.name}. You saw them last at ${at(track.at)}, ${seenAgo(track.at.seen_at ?? Date.now())}${way}${this.no_way ? `, and could not get there: ${this.no_way}` : ', went there and looked around'}.`;
    }
}

class Follower extends Companion {
    constructor(ctx, found, { follow_dist, seconds }) {
        super(ctx, found);
        this.keep = Math.max(LEAST, follow_dist);
        this.seconds = seconds;
        this.ends = seconds < 0 ? Infinity : Date.now() + seconds * 1000;
        this.waits = null; // {from, until, reason}: there is no way to them from here
    }

    over() {
        return Date.now() >= this.ends ? 'over' : null;
    }

    gap(state) {
        return distance(this.track.ground, state);
    }

    async run() {
        const { track } = this;
        let without_way = 0, told = null; // for how long, and where they were when that was said
        for (;;) {
            const state = await this.ctx.nextState();
            if (this.over()) break;
            if (!track.found) {
                if (await this.regain(() => this.over())) continue;
                if (this.over()) break;
                if (this.isDrowning(await this.ctx.nextState())) await this.breathe();
                if (track.found) continue;
                return this.ctx.fail(this.lostText());
            }
            // they are near, or it waits for them, and it is under a roof in the water
            if (this.isDrowning(state) && (this.gap(state) <= this.keep + SETS_OFF || this._isWaiting())) {
                await this.breathe();
                continue;
            }
            const comes = track.comesAt(state);
            if (comes) {
                await this.stepAside(state);
                continue;
            }
            const will_come = track.comesAt(state, COMING);
            if (will_come) await this._glanceDown(state, will_come);
            else if (this._isAway(state) && !this._isWaiting()) {
                const reason = await this._goAfter();
                if (!reason) {
                    this.waits = null;
                    continue;
                }
                const gap = this.gap(await this.ctx.nextState());
                // once for each place they are at
                if (!told || distance(told, track.ground) > 3) {
                    this.ctx.log(`You cannot get nearer to ${track.name} than ${gap.toFixed(0)} blocks: ${reason}. You wait for them to come.`);
                    told = track.ground;
                    without_way = 0;
                }
                this.waits = { from: track.ground, until: track.states + WAIT };
                continue;
            }
            if (this.waits && this._isAway(state) && ++without_way > GIVES_UP)
                return this.ctx.fail(`You stopped following ${track.name}, who is at ${at(track.at)}.`);
            await this.rest(state);
            await this.keepInView(state);
        }
        await this.hold([]);
        if (this.isDrowning(await this.ctx.nextState())) await this.breathe();
        const state = await this.ctx.nextState();
        this.ctx.log(`You followed ${track.name} for ${this.seconds} seconds. They are at ${at(track.at)}, ${distance(track.at, state).toFixed(0)} blocks from you.`);
    }

    /** Behind a wall they are not near, however few blocks it is. But whose name tag comes nearer is let come, as in _letCome. */
    _isAway(state) {
        return this.track.in_view ? this.gap(state) > this.keep + SETS_OFF : !this._isOnTheWay(state);
    }

    /** It found no way to them, and nothing has changed since. */
    _isWaiting() {
        return this.waits && this.track.states < this.waits.until && distance(this.track.ground, this.waits.from) < 3;
    }

    /** Where to go: along the way they took, and to them when they stand. Their name tag stays on the screen on the way. */
    _goal(state) {
        const { track } = this;
        // only while something may come in between: the head goes down for the ground at its feet, to make room for who comes, and for steps down
        const leaves = !track.in_view || track.moving && !track.comesAt(state, Infinity, 3);
        const shows = track.found && leaves && track.ground.y > state.y - 1 ? track.tag_at : undefined;
        return { ...this._place(state), shows };
    }

    _place(state) {
        const { track } = this;
        if (!track.in_view) return { ...track.ground, radius: Math.max(1, track.at.room ?? 0) };
        const point = track.moving && track.behind(this.keep - BEHIND);
        if (point && distance(point, state) < this.gap(state)) return { ...point, radius: 0.8 };
        return { ...track.ground, radius: this.keep };
    }

    /** Whether nothing is in the way straight to them, but for steps. */
    _isOpen(state) {
        const { track } = this;
        if (!track.in_view || !state.on_ground || state.in_water || track.states < (this.stuck_until ?? 0)) return false;
        return !lineOver(this.body.memory, state, track.ground, 0.1).problem && Math.abs(state.y - track.ground.y) < 4;
    }

    /**
     * Walks behind them while nothing is in the way, with the view on them. travel() looks at the middle of the next block of its way,
     * which so near is now left and now right of them.
     * @returns {Promise<{left?: *, reason?: null}>} as travelUntil. left is 'way' when travel() has to go on.
     */
    async _walkBehind(watch) {
        const { track } = this;
        let aimed = null, from = null, since = 0;
        for (;;) {
            const state = await this.ctx.nextState();
            // in the air there is nothing to decide
            if (!state.on_ground && !state.in_water && !state.climbing) continue;
            const left = watch(state);
            const gap = this.gap(state);
            if (left || gap <= this.keep + (track.moving ? -SLIDES : SLIDES)) {
                await this.hold([]);
                return left ? { left } : { reason: null };
            }
            if (!from || flatDistance(from, state) > 0.5) [from, since] = [state, track.states];
            if (track.states - since > STUCK) this.stuck_until = track.states + WAIT;
            if (!this._isOpen(state)) {
                await this.hold([]);
                return { left: 'way' };
            }
            const yaw = yawTo(state, track.ground), pitch = pitchFor(state, track.at, clamp(aimed?.pitch ?? state.pitch, 10, 30));
            if (!aimed || Math.abs(wrap(yaw - aimed.yaw)) > STEADY || Math.abs(pitch - aimed.pitch) > STEADY) {
                aimed = { yaw, pitch };
                await this.body.aimAlong(yaw, pitch);
            }
            const keys = keysTowards(state.yaw, { x: track.ground.x - state.x, z: track.ground.z - state.z });
            const runs = keys.join() === 'forward' && state.food > 6 && gap > this.keep + (this.held.includes('sprint') ? RUNS / 3 : RUNS);
            const [rise] = lineOver(this.body.memory, state, track.ground).rises;
            if (runs) keys.push('sprint');
            if (rise <= (runs ? 1.3 : 0.8)) keys.push('jump');
            await this.hold(keys);
        }
    }

    /** @returns {Promise<string | null>} why there is no way, or null when it is near them, or something else comes first. */
    async _goAfter() {
        const { track } = this;
        let walked = 0, from = track.ground, before = null, now = await this.ctx.nextState();
        const watch = (state) => {
            now = state;
            if (before) walked += flatDistance(before, state);
            before = state;
            if (track.moving && distance(from, track.ground) > 3) [from, walked] = [track.ground, 0];
            if (track.in_view ? track.comesAt(state, COMING) || distance(track.at, state) < TOO_NEAR : track.found && this._isOnTheWay(state)) return 'near';
            return walked > SEARCH + 2 * this.keep ? 'far' : this.over();
        };
        let open = 0;
        const opens = (state) => {
            open = this._isOpen(state) ? open + 1 : 0;
            return open > OPEN ? 'open' : null;
        };
        let left, reason;
        do {
            open = 0;
            ({ left, reason } = this._isOpen(now) ? await this._walkBehind(watch)
                : await this.walk(() => this._goal(now), (state) => watch(state) || opens(state), Infinity));
        } while (left === 'open' || left === 'way');
        this.facing = this.facing_pitch = undefined;
        if (left === 'far') return `you walked ${SEARCH} blocks and found no way`;
        // they went on meanwhile, so that says nothing about where they are now
        return reason && distance(from, track.ground) < 1 && !track.moving ? reason : null;
    }
}

/** Task: stay near somebody. Params: target, seconds, follow_dist. */
export async function follow(ctx, { target, seconds = -1, follow_dist = 4 }) {
    if (target.block_type || target.block_loc) return ctx.fail('You can only follow a player or a creature.');
    const found = await findSomebody(ctx, target, 64);
    if (found) await new Follower(ctx, found, { follow_dist, seconds }).run();
}
