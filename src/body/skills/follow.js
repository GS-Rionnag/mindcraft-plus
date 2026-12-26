import { distance, findSomebody, flatDistance, seenAgo, yawTo } from './look.js';
import { lineOver } from './ground.js';
import { Track, bodiesNear, groundAt, onFoot } from './track.js';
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
const OPEN = 8; // states with a clear way to them, before it leaves the way travel() has planned, and without one, before it goes back to that
const CLEAR = 2.5; // blocks that are clear at least, to go on for so long
const BESIDE = 1.1; // blocks to the side of their line, where there is room. Behind them it would be in their way when they turn round
const BODY = 0.8; // blocks from the middle of one to that of another who walks past
const STUCK = 30; // states without getting on
const ASIDE = 1.2; // blocks off the line of somebody who comes by. Two bodies are 0.6 wide
const COMING = 10; // blocks. From nearer it lets somebody who comes to it come, as walking at each other leaves no time to get aside
const LETS_COME = 40; // states at most that it waits for somebody out of view. Who sneaks would take 7 seconds
const LATE = 10; // states more than they need to get here
const DOWN = 65; // degrees, to see the ground beside its own feet and as much as can be of who comes
const GLANCE = 14; // states at most
const AT_FEET = 40; // degrees down, to see the next block from its feet too. Without that it stood there, as it did not know of it
const KNOWS = 3; // blocks behind it
const AHEAD = 10; // blocks it goes on in front of them before it looks back
const SEARCH = 60; // blocks walked for a way to somebody who stands still
const WALKS_ON = 4; // blocks beyond where somebody was last, to look round a corner
const WAIT = 100; // states before it tries again to get to somebody it found no way to
const GIVES_UP = 600; // states of that
const TAG_TRIES = 3; // to get to somebody of whom only the name tag shows. Who walks about in a closed room shows it all the time
const SEES_THEM = 1200; // states it waits then before it tries again only because it sees them, as at a window. Twice as long each time
const LOOKS = 4; // all around for a name that it lost while it waits, before it goes to look for them
const TURNS = 40; // states at most to turn to them
const ASKS_EVERY = 10; // states, while it waits for such a one
const FAR = 48; // blocks to look for ground that leads to them
const UP = 45; // degrees at most that it looks up while it looks around for somebody
const CIRCLE = 300; // degrees. The view is some 100 wide
const SNEAKS = 0.09; // blocks per state. Who goes slower than this sneaks, and it does so too
const AHEAD_OF = 10; // states. That long it takes to turn to somebody, who is seen late as well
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

// What is held after travel(), which presses keys by itself. Taken for nothing, the next hold([]) was not sent: it walked on with
// the last key while it believed that it stood, into them or over an edge
const NOT_KNOWN = 'not known';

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
 * @param {Object} [options] - as those of travel(). goes_on: what watch gives when the caller walks on from there, so that no key
 *   is let go.
 * @returns {Promise<{left?: *, reason?: string | null}>} what watch gave, or what travel() did.
 */
export async function travelUntil(ctx, goal, watch, { search, stay = false, goes_on } = {}) {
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
        if (left !== goes_on) await ctx.body.hold([]);
        return { left };
    }
}

/** Looks out for somebody, and gets out of their way. For skills that have to do with others. */
export class Companion {
    constructor(ctx, found) {
        // whoever takes a state here, also travel(), has the track up to date
        this.track = new Track(ctx.body, found);
        const { track } = this;
        let { disturbed } = ctx;
        const forget = () => { this.held = NOT_KNOWN; };
        this.ctx = {
            __proto__: ctx,
            async nextState() {
                const state = await ctx.nextState();
                track.update();
                if (ctx.disturbed !== disturbed) forget(); // a reflex came in between, and no key is held now
                ({ disturbed } = ctx);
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
        this.held = NOT_KNOWN;
    }

    isDrowning(state) {
        return isDrowning(this.body.memory, state);
    }

    /** Walks until watch gives something, see travelUntil. */
    async walk(goal, watch, search) {
        const result = await travelUntil(this.ctx, goal, watch, { search, stay: true, goes_on: 'open' }); // rest() keeps it afloat
        this.held = NOT_KNOWN;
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

    /** One look all around, in one movement, until over() gives something. @returns {Promise<boolean>} whether they came into view. */
    async lookAround(way, over = () => null) {
        let state = await this.ctx.nextState();
        const level = clamp(state.pitch, -10, 25);
        // who stands on a floor over it is above the screen otherwise
        const pitch = Math.max(-UP, Math.min(level, pitchFor(state, this.track.at, level)));
        for (let turned = 0, i = 0; turned < CIRCLE && i < 100 && !this.track.found && !over(state); i++) {
            await this.body.aimAlong(state.yaw + way * Math.min(100, CIRCLE - turned + 5), pitch);
            const { yaw } = state;
            state = await this.ctx.nextState();
            turned += Math.abs(wrap(state.yaw - yaw));
        }
        if (over(state)) return this.track.found;
        if (!this.track.found) return this._seenAfterTurn();
        // the ground over there too, or travel() goes back the way it knows
        let i = 0, seen = 0;
        for (let after = 0, aimed = null; i < 45 && after < LOOK_STATES && !over(state); i++) {
            // who goes by is somewhere else by the time that it has turned to them
            const { at: { x, y, z }, velocity } = this.track;
            const there = { x: x + velocity.x * AHEAD_OF, y, z: z + velocity.z * AHEAD_OF };
            const yaw = yawTo(state, there);
            if (aimed === null || Math.abs(wrap(yaw - aimed)) > 15) {
                await this.body.aimAlong(yaw, pitchFor(state, there, pitch));
                aimed = yaw;
            }
            state = await this.ctx.nextState();
            if (state.aimed) after++;
            if (this.track.found) seen++;
        }
        // who runs round it close by can have left the view just now, and is not lost for that
        return this.track.found || seen > i / 2;
    }

    /**
     * They are out of view: looks where they must have gone, goes to where they were last, and looks around there. If they were
     * walking it goes on a little the way they went before that, since a corner can hide them from where they were.
     * @returns {Promise<boolean>} whether they are in view again, or their name tag is.
     */
    async regain(over = () => null, tries = 1) {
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
        // They are not where one could see them, so they went by, as when they turned round while it looked down in front of its feet.
        // It walked to where they had come from before it looked behind it, and was 16 blocks off by then
        const is_open = this._isOpen(state);
        if (is_open) {
            const { at } = track;
            if (await this.lookAround(1, over)) return true;
            if (over(state)) return false;
            // it caught a glimpse of them. What it knew before that no longer counts
            if (track.at !== at && tries < 3) return this.regain(over, tries + 1);
        }
        // in one go: to where they were, and on without a stop
        let on = null;
        const shows = track.tag_at;
        const watch = (now) => {
            if (!on && moving && flatDistance(now, ground) < 1) on = this._beyond(ground, velocity);
            return track.found ? 'seen' : over(now);
        };
        const { left, reason } = await this.walk(() => ({ ...on ? { ...on, radius: 0.7 } : { ...ground, radius: 0.5 }, shows }), watch, SEARCH);
        // It looked all around already, with nothing to hide them. But after a search for a way it is far off, with its back to them
        if (left || is_open && !reason) return track.found;
        if (!on) this.no_way = reason;
        state = await this.ctx.nextState();
        const way = moving && Math.sign(wrap(yawTo({ x: 0, z: 0 }, velocity) - state.yaw)) || 1;
        if (await this.lookAround(way, over)) return true;
        if (on || reason || !moving) return false;
        // it had not seen the ground beyond until now
        on = this._beyond(ground, velocity);
        if (!on || over(await this.ctx.nextState())) return false;
        await this.walk(() => ({ ...on, radius: 0.7 }), watch, SEARCH);
        return track.found || this.lookAround(way, over);
    }

    /**
     * Waits for somebody who was on the way here when they went out of view, such as behind the end of the wall that it stepped round.
     * To go and look for them would be to walk into them.
     * @returns {Promise<boolean>} whether they came into view, or their name tag did.
     */
    async _letCome(over) {
        const { track } = this;
        let state = await this.ctx.nextState();
        if (!track.nears(state, COMING)) return track.found;
        const takes = flatDistance(state, track.at) / track.speed + LATE;
        // with nothing to hide them they would be here by now
        for (let left = Math.min(this._isOpen(state) ? takes - track.unseen : takes, LETS_COME); left > 0 && !track.found && !over(state); left--) {
            await this.rest(state);
            state = await this.ctx.nextState();
        }
        return track.found;
    }

    /**
     * Whether nothing that was seen can hide them from here: where they were, a little further the way they went, and to both sides of
     * that. Who goes round the end of a wall was seen walking past it, and it turned all round before it went to that corner.
     */
    _isOpen(state) {
        const { at: { x, z }, velocity } = this.track;
        const free = (dx, dz) => !lineOver(this.body.memory, state, { x: x + dx, z: z + dz }).problem;
        return free(0, 0) && [0, 45, -45, 90, -90].every(turn => {
            const [cos, sin] = [Math.cos, Math.sin].map(of => of(turn * Math.PI / 180) * 15);
            return free(velocity.x * cos - velocity.z * sin, velocity.x * sin + velocity.z * cos);
        });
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
        await this.body.aimAlong(yawTo({ x: 0, z: 0 }, along), AT_FEET);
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

/** Whether a straight way, but for the last blocks of it, leads through somebody. */
function meetsBody(others, from, to, last) {
    const whole = flatDistance(from, to), length = Math.max(0, whole - last);
    if (!whole) return false;
    const way = { x: (to.x - from.x) / whole, z: (to.z - from.z) / whole };
    return others.some(({ x, y, z }) => {
        const off = { x: x - from.x, z: z - from.z };
        const along = clamp(off.x * way.x + off.z * way.z, 0, length);
        return Math.abs(y - from.y) < 2 && Math.hypot(off.x - way.x * along, off.z - way.z * along) < BODY;
    });
}

class Follower extends Companion {
    constructor(ctx, found, { follow_dist, seconds }) {
        super(ctx, found);
        this.keep = Math.max(LEAST, follow_dist);
        this.seconds = seconds;
        this.ends = seconds < 0 ? Infinity : Date.now() + seconds * 1000;
        this.waits = null; // {from, until, reason}: there is no way to them from here
        this.tries = 0; // to get to a name tag, since it was with them
        this.gave_up = 0; // for how many states it waits since then before it tries again. It is longer each time
        this.nearest = null; // {x, y, z}: where it was since then that is nearest to them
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
        let stands = null; // {from, until}: where they were when it gave up their name tag, and until when it does not try again only because it sees them
        for (;;) {
            const state = await this.ctx.nextState();
            if (this.over()) break;
            if (!track.found) {
                // There is no way to where they were, and to look for one took it 60 blocks off. Who walks about overhead shows again soon
                if (stands && (await this._standNear(stands) || ++stands.missed < LOOKS)) continue;
                if (await this.regain(() => this.over())) {
                    if (stands) await this._standNear(stands);
                    continue;
                }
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
            this._isWithThem(state);
            const comes = track.comesAt(state);
            if (comes) {
                await this.stepAside(state);
                continue;
            }
            if (stands) {
                stands.missed = 0;
                if (!this._opens(state, stands)) {
                    await this.rest(state);
                    await this.keepInView(state);
                    continue;
                }
                stands = this.waits = null;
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
                if (this.gave_up || !track.in_view && ++this.tries >= TAG_TRIES) {
                    if (!this.gave_up) await this._sayWaits();
                    this.gave_up = this.gave_up * 2 || SEES_THEM;
                    stands = { from: track.ground, until: track.states + this.gave_up, missed: 0 };
                    await this._standNear(stands);
                    continue;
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

    /**
     * Whether to set out after them. Behind a wall they are not near, however few blocks it is. But who comes nearer is let come: it may
     * have stepped out of their way just now, and would step back into it.
     */
    _isAway(state) {
        const { track } = this;
        return (!track.in_view || this.gap(state) > this.keep + SETS_OFF) && !track.nears(state, COMING);
    }

    /** Forgets what it did not find when it is with them, also on the way. Right under the floor they are on it is not. */
    _isWithThem(state) {
        if (!this.track.in_view || this.gap(state) > this.keep + SETS_OFF || Math.abs(this.track.ground.y - state.y) > 2) return;
        this.tries = this.gave_up = 0;
        this.nearest = null;
    }

    /** Tells once that it waits. The owner too, since the task goes on and nobody else would tell them. */
    async _sayWaits() {
        const { name, at: there } = this.track;
        this.ctx.log(`You see only the name tag of ${name}, at ${at(there)}, and found no way there. You wait as near as you got, and go on by yourself when they come out.`);
        await this.body.say?.(`[bot] I see only the name of ${name} and find no way there. I wait here, and go on when they come out.`).catch(() => {});
    }

    /** Goes back to where it got nearest to them, and turns to them there. @returns {Promise<boolean>} whether they show from there. */
    async _standNear(stands) {
        const { nearest } = this;
        if (nearest && distance(nearest, await this.ctx.nextState()) > 2)
            await this.walk(() => ({ ...nearest, radius: 1 }), state => this.over() || this._opens(state, stands), SEARCH);
        // on the way back they were behind it
        for (let i = 0; i < TURNS && !this.track.found && !this.over(); i++) await this.keepInView(await this.ctx.nextState());
        return this.track.found || this.lookAround(1, () => this.over());
    }

    /**
     * Whether to set out again after it gave up a name tag: they are in view with nothing in between, or long after the last try, or they
     * went on to ground that leads here. A tag that only moves about behind a wall is no reason.
     */
    _opens(state, { from, until }) {
        const { track } = this;
        if (track.in_view && (this._straight(state).to || track.states > until)) return true;
        if (track.states % ASKS_EVERY || distance(track.ground, from) < 3) return false;
        const world = { get: (...cell) => this.body.memory.get(...cell) };
        const { ground, at: { room = 0 } } = track;
        const away = flatDistance(ground, state) || 1;
        // how far off they are is only about right, so the ground on both ends of that has to do
        return [-room, 0, room].every(off => {
            const there = { x: ground.x + (ground.x - state.x) / away * off, y: ground.y, z: ground.z + (ground.z - state.z) / away * off };
            return groundAt(world, there.x, there.y, there.z, 1) !== null
                // it may stand right under them
                && Math.abs(onFoot(world, there, there, Math.min(away + 8, FAR)).get(`${Math.floor(state.x)},${Math.floor(state.z)}`) - state.y) < 2;
        });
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

    /**
     * Where to walk to get behind them, when nothing is in the way there but steps: {to, line}, else {clear}, the blocks that are. That
     * is a little to the side of their way if there is room, on the side it is on.
     */
    _straight(state) {
        const { track } = this;
        const { memory } = this.body;
        if (!track.in_view || !state.on_ground || state.in_water || track.states < (this.stuck_until ?? 0) || Math.abs(state.y - track.ground.y) >= 4) return { clear: 0 };
        const others = bodiesNear(memory).filter(({ id, player }) => id !== track.id && (player === undefined || player !== track.player));
        const clearTo = (to) => {
            const line = lineOver(memory, state, to, 0.1);
            return line.problem ? { clear: line.length } : meetsBody(others, state, to, track.moving ? 0 : this.keep - BEHIND) ? { clear: 0 } : { to, line };
        };
        if (track.moving) {
            const { ground, velocity: { x, z }, speed } = track;
            const left = { x: z / speed, z: -x / speed };
            this.side ||= Math.sign((state.x - ground.x) * left.x + (state.z - ground.z) * left.z) || 1;
            for (const side of [this.side, -this.side]) {
                const way = clearTo({ x: ground.x + left.x * side * BESIDE, z: ground.z + left.z * side * BESIDE });
                if (!way.to) continue;
                this.side = side;
                return way;
            }
        }
        return clearTo(track.ground);
    }

    /**
     * Walks behind them while nothing is in the way, with the view on them. travel() looks at the middle of the next block of its way,
     * which so near is now left and now right of them.
     * @returns {Promise<{left?: *, reason?: null}>} as travelUntil. left is 'way' when travel() has to go on.
     */
    async _walkBehind(watch) {
        const { track } = this;
        let aimed = null, from = null, since = 0, closed = 0, way = null, rests = false, slowly = 0;
        for (;;) {
            const state = await this.ctx.nextState();
            // in the air there is nothing to decide
            if (!state.on_ground && !state.in_water && !state.climbing) continue;
            const left = watch(state);
            const gap = this.gap(state);
            // who only slows down to stop is that slow for a moment too
            slowly = track.moving && track.speed < SNEAKS ? slowly + 1 : 0;
            const slow = slowly > 10;
            // they turned and it cut the corner. To leave here would be to stand until they are some way off, and to run after them
            // with no space between letting go and going on, it tapped the key several times a second
            rests = gap <= this.keep - SLIDES || rests && gap < this.keep - (slow ? 0 : SLIDES - 0.3);
            if (!left && rests && track.moving && track.in_view && state.on_ground && !track.nears(state, COMING)) {
                await this.hold([]);
                await this.keepInView(state);
                aimed = from = null;
                continue;
            }
            if (left || gap <= this.keep + (track.moving ? -SLIDES : SLIDES)) {
                await this.hold([]);
                return left ? { left } : { reason: null };
            }
            if (!from || flatDistance(from, state) > 0.5) [from, since] = [state, track.states];
            if (track.states - since > STUCK) this.stuck_until = track.states + WAIT;
            const now = this._straight(state);
            closed = now.to ? 0 : closed + 1;
            if (now.to) way = now;
            else if (!way || now.clear < CLEAR || closed > OPEN) {
                await this.hold([]); // travel() begins without any
                return { left: 'way' };
            }
            const { to } = way;
            const yaw = yawTo(state, to), pitch = pitchFor(state, track.at, clamp(aimed?.pitch ?? state.pitch, 10, 30));
            if (!aimed || Math.abs(wrap(yaw - aimed.yaw)) > STEADY || Math.abs(pitch - aimed.pitch) > STEADY) {
                aimed = { yaw, pitch };
                await this.body.aimAlong(yaw, pitch);
            }
            const keys = keysTowards(state.yaw, { x: to.x - state.x, z: to.z - state.z });
            const runs = keys.join() === 'forward' && state.food > 6 && gap > this.keep + (this.held.includes('sprint') ? RUNS / 3 : RUNS);
            const [rise] = lineOver(this.body.memory, state, to).rises;
            if (runs) keys.push('sprint');
            // the game goes on running until forward is let go. It came too near then, stood still, and ran again
            else if (this.held.includes('sprint')) keys.length = 0;
            if (rise <= (runs ? 1.3 : 0.8)) keys.push('jump');
            // At its own pace it would stand most of the time behind somebody who sneaks. Who sneaks does not get down a step
            else if (keys.length && slow && track.moving && gap < this.keep + SETS_OFF && Math.abs(track.ground.y - state.y) < 0.1) keys.push('sneak');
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
            this._isWithThem(state);
            const gap = this.gap(state);
            // from right below the name is above the screen
            const shows = flatDistance(track.ground, state) > 2 * (track.ground.y - state.y);
            if (shows && state.on_ground && !(this.nearest && gap >= distance(track.ground, this.nearest))) this.nearest = { x: state.x, y: state.y, z: state.z };
            const went = distance(from, track.ground);
            // who goes to and fro behind a wall, or on a floor above and shows at its edge, is no reason to go round it for ever
            if (went > 3 && track.moving && this._straight(state).to) [from, walked] = [track.ground, 0];
            if (track.in_view ? track.comesAt(state, COMING) || distance(track.at, state) < TOO_NEAR : track.found && track.nears(state, COMING)) return 'near';
            return walked > SEARCH + 2 * this.keep + 2 * went ? 'far' : this.over();
        };
        let open = 0;
        const opens = (state) => {
            open = this._straight(state).to ? open + 1 : 0;
            return open > OPEN ? 'open' : null;
        };
        let left, reason;
        do {
            open = 0;
            ({ left, reason } = this._straight(now).to ? await this._walkBehind(watch)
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
