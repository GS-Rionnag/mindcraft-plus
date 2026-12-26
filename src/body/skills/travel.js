import { Planning } from '../path/plan.js';
import { Lookout, calmWalk, notByFoot } from '../calm/calm_walk.js';
import { HALTED, Halts, SETS_OFF, UNDER_WAY, forTheWalker, quietFor } from '../calm/leave.js';
import { distance, flatDistance, yawTo } from './look.js';
import { HURTS, isHidden, isOpaque, lineOver, swimOver, withInferred } from './ground.js';
import { AirSearch, SWIM_STATES, isDeep, swimLength, wayToLand, wayUp } from './air.js';
import { runView } from './run_view.js';
import { person } from '../practice/limits.js';

// Gets the body along a planned way. The planner gives moves from block to block. A person does not walk from middle to
// middle: this heads for the furthest block of the way it can go to in a straight line, which rounds off the corners, and
// only takes the moves that need care one at a time.

const THINK_MS = 15; // of a state, which is 50 ms. Nearly all plans take less
const REST_MS = 35; // and while it stands and waits for the plan, where nothing is late but the plan
// Any pitch in here shows the ground ahead. How low the eyes rest on the way is in run_view.js
const WALKING = [5, 35];
const SOON = 18; // degrees that it still has to look further down when it sets off
const STEADY = 40; // degrees between its way and its view up to which one with a steady view does not turn
const FIRST_STEPS = 2; // blocks it has to have seen to set off
const ASKEW = 40; // degrees between the view and the goal from which on it turns before it walks
const EYES_ON = 80; // degrees between the way and whom it goes to, within which it walks with its eyes on them
const EYES_UP = -20; // degrees up at most, meanwhile
const DOWN_FAR = 8; // blocks ahead in which a step down is a reason to look down
const NEAR_GOAL = 8; // blocks
const NEAR_LOW = 37; // degrees. Lower than that, too little of the way is in view
const ROOF_FAR = 10; // blocks without a roof until it is out in the open: in a cave the ceiling is now lower, now higher
const NEAR_END = 6; // blocks to the end of the way it knows
const SEARCHES = 10; // blocks without getting nearer
const AGAIN = 10; // states after which a way round is planned again when more was seen
const ON_SLOPE = 28; // degrees, when it runs down a slope after somebody
const STEEP = 12; // blocks: a step down so near keeps the eyes from coming up, and so far past the last one they do
const UP_FAR = 8; // blocks for which the head may stay up after a look up, as the next steps of a staircase need another
const DEEP_FAR = 15; // blocks for which it stays as low as a look at the ground took it
const FIRST_DOWN = 25; // degrees down that it looks at first where a walk begins
const CLIMB = 2.4, UP_HILL = 2; // blocks that the way goes up soon, and degrees down that the eyes are at most then
const COMPANY = 16; // blocks to a foe or a player within which that first look shows the ground at once
const FIRST_LOOK = 3; // blocks from where the walk begins
const BELOW = 3; // blocks under the feet from which a goal is looked down to
const FAR_BELOW = 6; // blocks under the feet from which only a hole or a long way leads to it
const AROUND = 5; // degrees that the view may be off it before the head follows
const IN_VIEW = 28; // degrees up or down from the middle of the view that are surely in it
const LOOK_FAR = 16; // blocks of a straight line judged ahead
const SPARE = 0.08; // room kept from corners
const SPRINT_FROM = 5; // blocks of straight line
const STUCK_STATES = 25;
const MAX_FAILURES = 12;
const BURNT_STATES = 15; // for so long after something hurt its feet it takes no care at edges
const MAX_FEET_LOOKS = 5;
const MAX_HOVER = 40; // states in the air at one height
const MAX_FALL = 600; // states in the air at all, which slow falling can make long
export const MAX_SEARCH = 150; // blocks walked, on top of twice the way there, without getting nearer than before, unless told otherwise
const JUMP_SPEED = 0.42; // up, in the first state of a jump
const JUMP_SLIDE = 6.5; // how much further a speed carries in a jump up a block than in one state
const GROUND_SLIDE = 2.2; // how much further a speed carries on the ground, with a state to spare
const KNOWN_AHEAD = 48; // with see-all: as far as walk.js asks for what is there
/** Why it gave up a target near by, by what is known around it with see-all. */
export const NO_WAY = 'no way leads there from around here';
const RISE_TICKS = 3.2; // a jump needs these to get a block up
const FULL_AIR = 300; // states with the head under water
const SPARE_AIR = 40; // states of air kept on top of what the way up takes
const SEARCH_MS = 8; // of a state, for a shorter way to air than the one it came by
const WALK_KEYS = new Set(['forward', 'back', 'left', 'right']);
const MAX_WAITS = 5; // states to stand while it does not know what holds it
// where to look for the rest of a ladder it hangs on, nearest first: of a long one it may have seen only the top
const LADDER_NEAR = Array.from({ length: 32 }, (_, i) => i % 2 ? -(i + 1) / 2 : i / 2 + 1);
const QUICK_STATES = 8; // for a block, when it swims on without stopping. SWIM_STATES is for setting off in time
const EARLY = 60; // states of air before it has to go, for that search
const LOOKS_UP = 15; // states
const MAX_RESCUE = 900; // states of looking for air, which is longer than anyone lives without
const MAX_RESCUES = 3; // before it gives up a way that runs out of air
const NEAR_LAND = 32; // blocks it swims to land when it ends in deep water
const PAST = 0.5; // blocks past a place beside a ladder that it heads for, to get off in that direction and to the middle of it
const DRY_STATES = 30; // on land after water or a ladder, after which the calm planner goes on
const MOST_STUCK = 3; // times that the calm planner may find no way on, after which the walker does the rest
const PAST_STUCK = 8; // blocks from there at which the calm planner goes on, and twice as many the second time
const MAX_TURNS = 40; // times it does so in one walk
const ON_FOOT = new Set(['walk', 'step', 'drop']);
const JUMP_FALL = 3.1 - 1.25; // blocks below where a jump begins to where it may come down unhurt: the fall counts from its highest point
const SMALL_DROP = 1.1; // blocks, which are walked down without a look at where one lands
const KNOWN_MS = 5 * 60 * 1000; // for which a landing that was seen is taken to be there still
const LOOK_BEFORE = 2; // blocks before the edge at which the eyes go down for it, so that they are there in time
const LANDING_IN_VIEW = 34; // degrees from the middle of the view, which ends at 35. With more the eyes go down further than they have to
const EYES = 1.62; // blocks over the feet
const UP_AGAIN = 5.5; // degrees that the eyes come up at once after such a glance, so that the horizon is in the picture again. With 7 there were more nods: the rest comes with the way
const AT_EDGE = 0.8; // blocks from the middle of the landing under a drop, where it comes into view

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
const middle = ([x, y, z]) => ({ x: x + 0.5, y, z: z + 0.5 });
const blockOf = ({ x, y, z }) => [Math.floor(x), Math.floor(y + 0.01), Math.floor(z)];
const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const placeText = ({ x, y, z }) => `(${Math.floor(x)}, ${Math.floor(y)}, ${Math.floor(z)})`;

/** The keys that move towards a world direction while looking along yaw. */
function keysTowards(state, { x, z }, least = 0.38) {
    const length = Math.hypot(x, z);
    if (length < 1e-6) return [];
    const off = wrap(yawTo({ x: 0, z: 0 }, { x, z }) - state.yaw) * Math.PI / 180;
    const keys = [];
    if (Math.abs(Math.cos(off)) > least) keys.push(Math.cos(off) > 0 ? 'forward' : 'back');
    if (Math.abs(Math.sin(off)) > least) keys.push(Math.sin(off) > 0 ? 'right' : 'left');
    return keys;
}

/**
 * The lower half of a door, open or shut as whichever half was seen last. From close by the lower one is under the picture, and
 * who goes by that one alone takes a door it just opened for shut, and shuts it with a second click.
 */
function wholeDoor(lower, upper) {
    if (upper?.name !== lower.name || upper.open === lower.open || !(upper.seen_at > lower.seen_at)) return lower;
    return { ...upper, y: lower.y, half: 'lower' };
}

/** Whether a way swims, or is much longer than straight on. */
function isRoundabout(from, moves) {
    if (moves.some(({ type }) => type === 'swim')) return true;
    const points = [from, ...moves.map(({ to }) => middle(to))];
    const length = points.slice(1).reduce((sum, point, i) => sum + flatDistance(point, points[i]), 0);
    return length > 1.5 * flatDistance(points[0], points.at(-1)) + 3;
}

/** Thrown out of whatever it is doing under water when it has to go for air now. */
class OutOfAir extends Error {}

class Traveller {
    /** @param {function(): {x, y, z, radius}} goal - asked again and again, since what is walked to can move. */
    constructor(ctx, goal, max_search, stray) {
        this.max_search = max_search;
        this.stray = stray;
        this.ctx = ctx;
        this.body = ctx.body;
        this.memory = withInferred(ctx.body.memory);
        this.goal = goal;
        this.view = person();
        this.states = 0; // since it set out
        this.low_until = 0; // the state up to which the first look goes on
        this.came = 0; // blocks since it set out
        this.moves_on = false; // whether what it goes to moves, as somebody it follows
        this.roof = false; // whether there is one over it, or was a few blocks ago
        this.roof_to = 0; // how far it has come when there is none any more
        this.up_to = 0; // how far it has come when the view goes down again after a look up
        this.deep_to = 0; // how far it has come when a view lower than that comes up to it
        this.steep_to = 0; // how far it has come when it is past the slope it is on
        this.low_to = 0; // how far it has come when the view goes up again
        this.ignore = []; // points where looking taught nothing
        this.blocked = new Map(); // blocks a move to failed, and how often
        this.hung = 0; // states on the leaf of an open door
        this.failures = 0;
        this.feet_looks = 0;
        this.held = '?'; // whoever had the hands before may have keys down yet
        this.aimed = null;
        this.moves = [];
        this.index = 0;
        this.sure = 0;
        this.phase = null; // how far a move that needs care has got
        this.replan = true;
        this.been = new Map(); // water and air it was in itself, seen or not: the way back
        this.felt = new Map(); // blocks that turned out not to be what it remembers, on the way to air
        // for finding air. A way that failed on foot may still do
        this.waters = { get: (x, y, z) => { const key = `${x},${y},${z}`; return this.felt.get(key) ?? this.memory.get(x, y, z) ?? this.been.get(key); } };
        this.glanced = Infinity; // how low the eyes went for a glance at a landing, until they are up again
        this.seen_again = new Map(); // when the mod said that a block is in view, by place
        this.own = new Map(); // what must be where the body is, seen or not. It counts more than an old look
        const seen = (x, y, z) => this.own.get(`${x},${y},${z}`) ?? this.memory.get(x, y, z);
        this.world = {
            get: (x, y, z) => {
                const key = `${x},${y},${z}`;
                // a way that failed twice is not tried a third time
                if (this.blocked.get(key) >= 2) return { x, y, z, name: 'barrier', bottom: 0, top: 1 };
                const block = seen(x, y, z);
                return block?.half === 'lower' && block.open !== undefined ? wholeDoor(block, seen(x, y + 1, z)) : block;
            },
        };
    }

    // ---- hands: what is asked of the body is not waited for, since that would cost ticks ----

    hold(keys, on) {
        // it cannot tell which block holds it. Sneaking it does not go over the edge of that
        // A jump would be lost with that, and in water there is nothing to fall off
        if (this.guess && !this.burns && !this.state?.in_water && !keys.includes('jump') && !this._amidGround() && !this._staysOnKnown(keys) && keys.some(key => WALK_KEYS.has(key))) {
            // while it turns at the start of a walk more comes into view, and a crouch of one state shows more than a short wait
            this.waits = this.speed < 0.02 ? (this.waits ?? 0) + 1 : MAX_WAITS + 1;
            keys = this.waits <= MAX_WAITS ? [] : [...keys.filter(key => WALK_KEYS.has(key)), 'sneak'];
        }
        // let go of on an edge it would slide over, also when it seems to stand still: the edge holds it, not its speed
        if (!keys.length && this.held.includes('sneak') && this.state?.on_ground && (this.speed > 0.01 || this.guess || this.beside || this._overDrop())) keys = ['sneak'];
        const text = keys.join() + (on ?? '');
        if (text === this.held) return;
        this.held = text;
        this._ask(this.body.hold(keys, on));
    }

    /** Aims along a direction. Small changes are left out, so that the view stays calm. */
    aim(yaw, pitch, slack = 2.5) {
        if (this.aimed && Math.abs(wrap(yaw - this.aimed.yaw)) < slack && Math.abs(pitch - this.aimed.pitch) < Math.max(slack, 2.5)) return;
        this.aimed = { yaw, pitch };
        this._ask(this.body.aimAlong(yaw, pitch));
    }

    /** The pitch nearest to the present one that is between two. */
    keep([low, high]) {
        return clamp(this._eyes()?.pitch ?? this.aimed?.pitch ?? this.state.pitch, low, high);
    }

    /** The direction to a creature that it goes to and keeps its eyes on, {yaw, pitch}, while that is in view. Null for any other journey. */
    _eyes() {
        const at = this.ctx.eyes_on?.();
        const flat = at && flatDistance(at, this.state);
        return flat > 1 ? { yaw: yawTo(this.state, at), pitch: Math.atan2(this.state.eye - at.y - at.height * 0.6, flat) * 180 / Math.PI } : null;
    }

    /** The pitch nearest to the present one that has a point in view. */
    glimpse(point) {
        const down = this._down(point);
        return this.keep([down - IN_VIEW, down + IN_VIEW]);
    }

    /** How many degrees below the horizon a point is. */
    _down(point) {
        return Math.atan2(this.state.eye - point.y, flatDistance(point, this.state)) * 180 / Math.PI;
    }

    aimAt(point) {
        this.aimed = null;
        this._ask(this.body.aimAt(point));
    }

    _ask(promise) {
        promise.catch(error => { this.error ??= error; });
    }

    async next() {
        const before = this.state;
        this.state = await this.ctx.nextState();
        if (this.error) throw this.error;
        // a reflex came in between: it stands elsewhere, looks elsewhere, and no key is held
        if (before && this.ctx.disturbed !== this.disturbed) {
            this.held = '?';
            this.aimed = null;
            this._forgetPlan();
        }
        this.disturbed = this.ctx.disturbed;
        const { state } = this;
        this.velocity = before ? { x: state.x - before.x, y: state.y - before.y, z: state.z - before.z } : { x: 0, y: 0, z: 0 };
        this.speed = Math.hypot(this.velocity.x, this.velocity.z);
        if (state.on_ground) this.stood = state.y;
        // the game still says so in the tick in which one walks off an edge
        this.over_nothing = state.on_ground && this._overNothing() ? (this.over_nothing ?? 0) + 1 : 0;
        // for longer than that, it is the memory that is wrong: a block was put there out of view
        this.standing = state.on_ground && (this.over_nothing === 0 || this.over_nothing > 2);
        // out of what hurts it goes at once, and care at edges would hold it in there: it died in lava one block deep. Not
        // for any harm: from a blow at an edge it must not get careless
        const feet = Math.floor(state.y + 0.01);
        const hurts = this._under().some(([x, z]) => {
            const block = this.memory.get(x, feet, z);
            return block ? HURTS.has(block.name) : before && state.health < before.health;
        });
        this.unhurt = hurts ? 0 : (this.unhurt ?? BURNT_STATES) + 1;
        this.burns = this.unhurt < BURNT_STATES;
        const { guess } = this;
        this._ground(this._under(), feet);
        if (guess && !this.guess && this.beside) this.replan = true; // it began on a block that is not there
        this.airborne = !state.on_ground && !state.in_water && !state.climbing;
        this._breathe(before);
        if (this.short_of_air && !this.rescuing) throw new OutOfAir();
        return state;
    }

    /** Whether its head is under water, and if so, whether it has to go up now to get there with the air it has. */
    _breathe(before) {
        const { state } = this;
        // at the end of it air begins again at 0, and costs health
        this.under = state.in_water && state.air < FULL_AIR && (!before || state.air <= before.air || before.air < -10);
        this.short_of_air = false;
        if (!state.in_water) return;
        const [x, y, z] = blockOf(state);
        this.been.set(`${x},${y},${z}`, { name: 'water', liquid: true });
        this.been.set(`${x},${Math.floor(state.eye)},${z}`, this.under ? { name: 'water', liquid: true } : { name: 'air' });
        this._keepTrail([x, y, z]);
        if (!this.under) {
            this.search = null;
            this.states_under = 0;
            return;
        }
        this.states_under++;
        if (this.rescuing || !before) return;
        const needs = (length) => length * SWIM_STATES + SPARE_AIR;
        const back = this.trail ? needs(swimLength(this.trail)) : Infinity;
        if (back <= state.air - EARLY) return;
        const up = wayUp(this.waters, [x, y, z]);
        if (up && !up.unseen && needs(up.length) <= state.air && (!this.trail || this._isNew(up))) return;
        // the way it came is getting long. While there is time, for a shorter one
        this.search ??= new AirSearch(this.waters, [x, y, z], (state.air - SPARE_AIR) / SWIM_STATES);
        const { search } = this;
        if (!search.done && search.advance(SEARCH_MS) && search.way && (!this.trail || this._isNew(search.way))) {
            // the places since the search began are on the way back to where it does
            const since = this.trail ? this.trail.slice(Math.max(0, this.trail.findIndex(cell => same(cell, search.from)))) : [[x, y, z]];
            this.trail = [...search.way.cells.toReversed(), ...since];
            this.search = null;
            this.short_of_air = needs(swimLength(this.trail)) > state.air;
            return;
        }
        this.short_of_air = this.trail ? back > state.air : search.done || this.states_under > 20;
    }

    /** Whether it saw the air at the end of a way since it set off. What is older may be gone, and the way it came by is sure. */
    _isNew(way) {
        const [x, y, z] = way.cells.at(-1) ?? blockOf(this.state);
        return !(this.memory.get(x, y + 1, z)?.seen_at <= this.set_off);
    }

    /** The places it swam through since it had its head in the air last, without the loops: a way back that is there. */
    _keepTrail(cell) {
        // a single breath under a ceiling is not the way out, and would cost it the memory of that
        this.states_out = this.under ? 0 : (this.states_out ?? 0) + 1;
        if (this.states_out > 2 || !this.under && !this.trail) {
            this.trail = [cell];
            return;
        }
        if (!this.trail || same(this.trail.at(-1), cell)) return;
        const been = this.trail.findIndex(place => same(place, cell));
        if (been >= 0) this.trail.length = been + 1;
        else this.trail.push(cell);
    }

    _overNothing() {
        const { x, y, z } = this.state;
        const feet = Math.floor(y + 0.01);
        return [-0.3, 0.3].every(dx => [-0.3, 0.3].every(dz => [feet, feet - 1].every(at => {
            const block = this.memory.get(Math.floor(x + dx), at, Math.floor(z + dz));
            return block && (block.top === undefined || at + block.top < y - 0.05);
        })));
    }

    // ---- the whole journey ----

    /**
     * @param {boolean} [stay] - whether it may stay in the water when it got there, for a caller that goes on from there.
     * @returns {Promise<string | null>} why it did not get there, or null when it did. water is then 'land', 'afloat' or
     *   'no air' when it ended in deep water and that is where this got it.
     */
    async run(stay = false) {
        const reason = await this.go();
        if (reason !== null || !stay) this.water = await this._leaveWater();
        return reason;
    }

    async go() {
        const changed = (blocks) => this._changed(blocks);
        this.memory.on('changed', changed);
        try {
            this.rescues = 0;
            this.set_off = Date.now();
            await this.next();
            const { world, dimension } = this.began_in = this.state;
            this.learned = this.memory.learned;
            this.mark = { x: this.state.x, y: this.state.y, z: this.state.z, states: 0 };
            for (let begun = false; ;) {
                if (this.state.world !== world || this.state.dimension !== dimension) return 'you are in another world now';
                try {
                    if (!begun) {
                        begun = true;
                        await this._glanceAhead();
                    }
                    const reason = await this._act();
                    if (reason !== undefined) return reason;
                    await this.next();
                } catch (error) {
                    if (!(error instanceof OutOfAir)) throw error;
                    const { air } = this.state;
                    if (!await this._toAir()) return `you are under water and know no way up to air. You had ${Math.max(0, Math.round(air / 20))} seconds of air left when you began to look for one`;
                    if (++this.rescues > MAX_RESCUES) return 'the way leads under water for longer than you can hold your breath';
                    this._forgetPlan();
                }
            }
        } finally {
            this.memory.off('changed', changed);
        }
    }

    /** Before setting off, a look at the ground in the direction of the goal, unless it is known. */
    async _glanceAhead() {
        if (this.going) return; // it is on its way, and stood there for this
        const goal = this.goal();
        const left = flatDistance(goal, this.state);
        if (left < 1 || !this.state.on_ground || this.body.sees_all) return;
        this._feel();
        const reach = Math.min(left, 4);
        const ahead = { x: this.state.x + (goal.x - this.state.x) / left * reach, z: this.state.z + (goal.z - this.state.z) / left * reach };
        const { unseen, at } = lineOver(this.world, this.state, ahead);
        if (!unseen) return;
        // No further down than it takes, and at first no further than it can come up from without a nod: that was one at the start of
        // nearly every walk. Lower only if the ground in front does not show then, since there may be a hole. Not in a tunnel, whose floor it saw as it looked along it.
        // With a foe or somebody near it wants to know its ground at once: it turned away from a zombie twice, and got too close to another
        const pitch = clamp(this.glimpse({ x: at[0] + 0.5, y: Math.min(at[1], this.state.y), z: at[2] + 0.5 }), ...WALKING);
        const steps = pitch <= FIRST_DOWN || left < NEAR_GOAL || this._hasCompany() ? [pitch] : this._underRoof() || this._roofAhead() ? [this.view.run_view_slope] : [FIRST_DOWN, pitch];
        for (const down of steps) {
            if (!this._isUnseen(ahead)) break;
            // what is beside its feet a lower look does not show either
            const [x, , z] = lineOver(this.world, this.state, ahead).at;
            if (down !== steps[0] && Math.abs(wrap(yawTo(this.state, { x: x + 0.5, z: z + 0.5 }) - this.state.yaw)) > 65) break;
            this.aim(yawTo(this.state, goal), down);
            for (let i = 0, after = 0; i < 45 && after < 3 && this._isUnseen(ahead); i++) {
                // the last degrees of the turn show nothing more, and take as long as all the others
                if (i > 3 && Math.abs(this.state.pitch - down) < 5 && Math.abs(wrap(this.state.yaw - yawTo(this.state, goal))) < 10) after++;
                // it sets off when it is about to see where to. After a step at once it had to stand again
                this.hold(pitch - this.state.pitch < SOON && this._setsOff(goal) ? ['forward'] : []);
                if ((await this.next()).aimed) after++;
            }
        }
    }

    /** Whether a foe or a player that it knows of is near. */
    _hasCompany() {
        return this.memory.entities.some(one => (one.enemy || one.type === 'player') && distance(one, this.state) < COMPANY);
    }

    /** Whether the first steps towards a point lead over ground it has not seen. What a step further on hides shows as it comes there. */
    _isUnseen(point) {
        const line = lineOver(this.world, this.state, point);
        return line.unseen && line.length < FIRST_STEPS;
    }

    /** Whether it can walk on towards the goal while it looks: one state more, and it still comes to rest over the block it stands on, or on ground it knows. */
    _setsOff(goal) {
        const { state } = this, off = Math.abs(wrap(yawTo(state, goal) - state.yaw)), turn = state.yaw * Math.PI / 180;
        if (this.guess || off > ASKEW || this.ctx.eyes_on) return false; // to a foe it does not go blind: a creeper got it
        // up against a step it stood again after half a block, and that looks worse than to look first
        const [x, z] = [-Math.sin(turn), Math.cos(turn)].map((by, i) => Math.floor([state.x, state.z][i] + by * 1.1)), feet = Math.floor(state.y + 0.01);
        if ([feet, feet + 1].some(y => { const block = this.memory.get(x, y, z); return !block || block.top !== undefined || block.liquid; })) return false;
        const reach = 0.2 + this.speed * 2.2;
        return !lineOver(this.world, state, { x: state.x - Math.sin(turn) * reach, z: state.z + Math.cos(turn) * reach }).problem;
    }

    /** One state's worth. @returns undefined to go on, or how it ended. */
    async _act() {
        const { state } = this;
        const goal = this.goal();
        if (this._settled() && distance(state, goal) <= goal.radius && !state.climbing) {
            this.hold([]);
            return null;
        }
        if (this._hanging()) return 'you are in the air and do not come down. You may be flying, or sitting on something';
        // what is walked to has moved
        if (this.plan && distance(goal, this.planned_goal) > 1.5) this.replan = this.moves_on = true;
        if (this.plan?.status === 'partial' && this.memory.learned !== this.learned && this._careless()) {
            // what it goes to look at came into view, or it has seen more by now and is nearly at the end of what it knew
            const end = this.moves.at(-1);
            const wait = this.memory.get(...blockOf(this.plan.look)) ? 2 : end && flatDistance(middle(end.to), state) < 7 ? 5 : 20;
            if (this.states_since_plan >= wait) this.replan = true;
        }
        // a way round or through water was found before all of the ground was seen. There may be a better one by now
        if (this.roundabout && this.memory.learned !== this.learned && this.states_since_plan >= AGAIN && this._careless()) this.replan = true;
        const left = distance(state, goal);
        this.walked = (this.walked ?? 0) + this.speed;
        if (left < (this.nearest ?? Infinity) - 1) {
            this.nearest = left;
            this.walked = 0;
            this.failures = 0; // at places that are behind it
        }
        this.whole ??= left;
        if (this.walked > (this.max_search ?? MAX_SEARCH + 2 * this.whole) && this._settled())
            return `you searched for a way for ${Math.round(this.walked)} blocks and found none. The nearest you got was ${this.nearest.toFixed(0)} blocks from it`;
        this.states_since_plan++;
        if (this.replan && !this.thinking && this._settled()) {
            this._feel();
            if (this.look_down) return this._learnFeet();
            if (this.unsure && this.feet_looks < MAX_FEET_LOOKS) return this._lookAtFeet();
            this._think(goal);
        }
        if (this.thinking && this._settled()) {
            const { planning, walk_on } = this.thinking;
            const goes_on = walk_on && this.index < this.moves.length && this.mark.states <= STUCK_STATES;
            const plan = planning.advance({ ms: !goes_on && (this.speed < 0.02 || !this.plan) ? REST_MS : THINK_MS });
            if (plan) {
                const end = this._follow(plan);
                if (end !== undefined) return end;
            } else if (!goes_on) {
                this.rest();
                return undefined;
            }
        }
        if (!this.plan) return undefined; // in the air still
        if (this.guess && this.held.includes(',sneak') && this.speed < 0.01) {
            // an edge holds it, so it was not that block
            this.held_back = (this.held_back ?? 0) + 1;
            if (this.held_back > 5 && this.feet_looks < MAX_FEET_LOOKS) return this._learnFeet();
        } else this.held_back = 0;
        if (this.thinking && this.index >= this.moves.length) {
            // the old way ended before there is a new one. Bobbing in water it came by here each time it was in the air, and
            // took that for being stuck, or looked for what it knew by now, until it gave up
            this.rest();
            return undefined;
        }
        if (this._stuck()) {
            if (this.thinking) return void this.rest(); // on the old way: starting over each time, a slow computer never got to a new one
            if (this.failures > MAX_FAILURES) return `you could not get past ${placeText(state)}`;
            await this._backOff();
            return undefined;
        }
        if (this.index >= this.moves.length) return this._end(goal);
        this._move();
        return undefined;
    }

    /** Whether it has been in the air without falling for longer than a jump has it, or for longer than any fall takes. */
    _hanging() {
        const { y } = this.state;
        this.in_air = this._settled() ? 0 : (this.in_air ?? 0) + 1;
        this.level = this.in_air > 0 && Math.abs(y - this.level_at) < 0.01 ? this.level + 1 : 0;
        this.level_at = y;
        return this.level > MAX_HOVER || this.in_air > MAX_FALL;
    }

    /** Standing, swimming or on a ladder, and not in the middle of a jump. */
    _settled() {
        return this.standing || this.state.in_water || this.state.climbing;
    }

    /** Whether now is a good time to think, which can take longer than a tick. */
    _careless() {
        const move = this.moves[this.index];
        // half on a ladder already, it would only turn back
        return this.phase === null && this.standing && (!move || ON_FOOT.has(move.type));
    }

    /** Where the way begins. On the narrow top of a ladder that is on the ladder, and on the lower half of stairs on top of them. */
    _foothold() {
        const { state } = this;
        const [x, y, z] = blockOf(state);
        const holds = (block) => block && Math.abs(y + block.top - state.y) < 0.06;
        if (state.on_ground && state.y - y > 0.05 && !holds(this.world.get(x, y, z))) {
            // the middle can be past the side of the stairs that hold it
            const under = [[0, 0], [-0.3, -0.3], [-0.3, 0.3], [0.3, -0.3], [0.3, 0.3]].map(([dx, dz]) => [Math.floor(state.x + dx), Math.floor(state.z + dz)]);
            const near = under.sort((p, q) => Math.hypot(p[0] + 0.5 - state.x, p[1] + 0.5 - state.z) - Math.hypot(q[0] + 0.5 - state.x, q[1] + 0.5 - state.z));
            const others = near.some(([sx, sz]) => holds(this.world.get(sx, y, sz)));
            for (const [sx, sz] of others ? near.slice(0, 1) : near) {
                const stairs = this.world.get(sx, y, sz);
                if (stairs?.name.endsWith('_stairs') && y + stairs.top > state.y + 0.05) return { x: clamp(state.x, sx + 0.01, sx + 0.99), y: y + stairs.top, z: clamp(state.z, sz + 0.01, sz + 0.99) };
            }
        }
        const onto = [-0.3, 0.3].some(dx => [-0.3, 0.3].some(dz => {
            const block = this.world.get(Math.floor(state.x + dx), y - 1, Math.floor(state.z + dz));
            return block?.top >= 0.9 && !block.climbable;
        }));
        if (state.on_ground && !onto && this.world.get(x, y - 1, z)?.climbable) return { x: state.x, y: y - 1, z: state.z };
        // just under the edge of a block, sinking, the planner would take it to be in the one below, which it may not have seen
        return { x: state.x, y: Math.max(state.y, y), z: state.z };
    }

    /** One cannot see one's own feet, but the body fits where it is, and stands or swims there. */
    _feel() {
        const { state } = this;
        const feet = Math.floor(state.y + 0.01);
        this.own.clear();
        const put = (x, y, z, block) => { if (!this.memory.get(x, y, z)) this.own.set(`${x},${y},${z}`, { x, y, z, ...block }); };
        const columns = this._under();
        // it hangs on a ladder there, which is the one it saw over it or under it
        const [hx, , hz] = blockOf(state);
        const ladder = state.climbing && LADDER_NEAR.map(up => this.memory.get(hx, feet + up, hz)).find(block => block?.climbable);
        if (ladder) put(hx, feet, hz, { ...ladder, y: feet });
        for (const [x, z] of columns) {
            if (this.own.has(`${x},${feet},${z}`)) continue;
            put(x, feet, z, state.in_water ? { name: 'water', liquid: true } : { name: 'air' });
            put(x, feet + 1, z, this.under ? { name: 'water', liquid: true } : { name: 'air' });
        }
        // something was there when it last looked, and the body is there now
        const [x, , z] = blockOf(state);
        // or nothing was, and it swims there
        for (const [y, wet] of [[feet, state.in_water], [feet + 1, this.under]]) {
            const block = this.memory.get(x, y, z);
            if (wet && block && block.top === undefined && !block.liquid) this.own.set(`${x},${y},${z}`, { x, y, z, name: 'water', liquid: true });
        }
        const full = (block) => block?.bottom === 0 && block.top >= 1 && !block.climbable && block.open === undefined;
        // but part of the way up in a block it is on the lower half of stairs, which are as high as a full one
        for (const y of state.y - feet > 0.05 && this.memory.get(x, feet, z)?.name.endsWith('_stairs') ? [feet + 1] : [feet, feet + 1]) if (full(this.memory.get(x, y, z))) this.own.set(`${x},${y},${z}`, { x, y, z, name: 'air' });
        const ground = this._ground(columns, feet);
        this.unsure = ground === undefined;
        if (ground) this.own.set(`${ground.x},${ground.y},${ground.z}`, { ...ground, name: 'ground', bottom: 0 });
    }

    /** The columns its body is over, some of them more than once. */
    _under() {
        const { x, z } = this.state;
        // a little less than its half: it touches a wall it stands against, and what is under that does not hold it
        return [-0.29999, 0.29999].flatMap(dx => [-0.29999, 0.29999].map(dz => [Math.floor(x + dx), Math.floor(z + dz)]));
    }

    /** What it must be standing on, {x, y, z, top}, when none of the blocks it knows can be that. Undefined when it cannot tell. */
    _ground(columns, feet) {
        const { state } = this;
        this.guess = false;
        this.held_by_known = false; // by a block at its side, at least
        this.beside = false; // what holds it is not under its middle
        if (!state.on_ground) return null;
        const inside = state.y - feet > 0.05; // on a slab or a path, which is in the block of its feet
        const y = inside ? feet : feet - 1;
        const holds = (x, z) => [feet, feet - 1].some(at => {
            const top = this.memory.get(x, at, z)?.top;
            // of stairs it knows only the highest point, and may be on the lower half
            return Math.abs(at + top - state.y) < 0.06 || (inside ? at === feet && at + top > state.y && this.memory.get(x, at, z).name.endsWith('_stairs') : at < feet && top >= 1);
        });
        const own = blockOf(state);
        if (columns.some(([x, z]) => holds(x, z))) {
            // one at its side can. Whether there is anything under its middle it did not see
            this.guess = !this.memory.get(own[0], y, own[2]);
            this.held_by_known = this.guess;
            this.beside = !this.guess && !holds(own[0], own[2]);
            return null;
        }
        const ground = (x, z) => ({ x, y, z, top: inside ? state.y - feet : 1 });
        const unseen = columns.filter(([x, z], i) => !this.memory.get(x, y, z) && columns.findIndex(c => c[0] === x && c[1] === z) === i);
        // under its middle, for beside that may be a hole it has not looked into
        if (unseen.some(([x, z]) => x === own[0] && z === own[2])) {
            this.guess = unseen.length > 1;
            return ground(own[0], own[2]);
        }
        // the middle can be past the edge of the block that holds it. Of two it cannot tell which that is
        this.beside = unseen.length > 0;
        if (unseen.length) return unseen.length === 1 ? ground(...unseen[0]) : undefined;
        // it knows them all: one of them changed out of view
        return inside ? undefined : ground(own[0], own[2]);
    }

    _learnFeet() {
        this.look_down = false;
        this.held_back = 0;
        this._forgetPlan();
        return this._lookAtFeet();
    }

    /** Looks down at what it stands on, for when it cannot tell and so could not begin to plan. */
    async _lookAtFeet() {
        this.feet_looks++;
        this.hold([]);
        this.aim(this.state.yaw, 80);
        for (let after = 0, i = 0; after < 3 && i < 30; i++) {
            if ((await this.next()).aimed) after++;
            this._feel();
            if (i > 1 && !this.unsure && !this.guess) break; // no longer than it takes
        }
        return undefined;
    }

    /** Stays where it is, which takes a key in water and on a ladder. */
    rest() {
        const { state } = this;
        const sneaks = state.climbing && !state.on_ground || this._brake(state).length > 0; // or it slides on over an edge
        this.hold(state.in_water ? ['jump'] : sneaks ? ['sneak'] : []);
    }

    /** Begins to plan. A long way takes several states, in which it goes on as it was if it can. */
    _think(goal) {
        this._feel();
        const { state } = this;
        const from = this._foothold();
        const planning = new Planning(this.world, from, goal, { previous: this.plan?.look, ignore: this.ignore, breath: clamp(Math.floor(state.air / 15), 3, 20) });
        this.thinking = { planning, goal, learned: this.memory.learned, walk_on: (this.plan?.status === 'partial' || this.plan && this.roundabout) && this._careless() };
        this.replan = false;
    }

    _follow(plan) {
        const { goal, learned, planning } = this.thinking;
        this.planned_from = planning.start;
        const { state } = this;
        this.thinking = null;
        // it stood and waited for this, so it tries the new way before it backs off. Once at a place, or it might never
        if (this.mark.states > STUCK_STATES && !this.mark.tried) this.mark = { ...this.mark, states: 0, tried: true };
        this.states_since_plan = 0;
        this.learned = learned;
        this.planned_goal = goal;
        this.plan = plan;
        this.moves = plan.moves;
        this.index = 0;
        this.homing = null;
        this.homed = false;
        this.no_cut = undefined; // up to this move it goes from one to the next, and takes no shorter way
        this.sure = 0; // moves before this one are behind it. Those between it and index were left out for a straight line
        this.phase = null;
        this.leg = null;
        this.roundabout = plan.status === 'found' && !state.in_water && isRoundabout(state, plan.moves);
        if (this.only_known && plan.status !== 'found') return 'it is not as it was remembered';
        if (plan.status === 'none') {
            this.hold([]);
            this.plan = null;
            if (this.guess && !this.burns && this.feet_looks < MAX_FEET_LOOKS) {
                this.look_down = true;
                this.replan = true;
                return undefined;
            }
            // that was about where the goal was when the planning began
            if (distance(this.goal(), goal) > 0.5 && this.failures < MAX_FAILURES) {
                this.failures++;
                this.replan = true;
                return undefined;
            }
            // what was hidden from one place may show from another
            if (this.ignore.length && this.memory.learned !== this.ignored_at && this.failures < MAX_FAILURES) {
                this.ignore = [];
                this.failures++;
                this.replan = true;
                return undefined;
            }
            return plan.reason;
        }
        // with see-all what is between here and there is known, so a way that is not there would only be found far around.
        // Not when the goal itself is not known yet: a player walks out of what was asked for, and a tree can be farther than that
        if (plan.status === 'partial' && this.body.sees_all && this.max_search !== undefined && distance(state, goal) < KNOWN_AHEAD && this.memory.get(...blockOf(goal))) {
            this.hold([]);
            return NO_WAY;
        }
        // no way that is known leads there, and this one goes off to see what is behind ground far from it
        if (plan.status === 'partial' && this.stray !== undefined && distance(plan.look, goal) > this.whole + this.stray) {
            this.hold([]);
            return NO_WAY;
        }
        // from the edge of a block the first move may not be free, though it is from the middle. Swimming needs no such start,
        // and wading it hops, so it would circle around the middle for ever
        const own = blockOf(this._foothold());
        this.start = own; // not where the last move of the old plan ended
        if (state.on_ground && this.moves.length && !(state.in_water && this.moves[0].type === 'swim') && !this._clearTo(this.moves[0]) && flatDistance(middle(own), state) > 0.2 && !same(this.moves[0].to, own)
            && this._holdsUp({ ...middle(own), y: state.y }, 0.6)) // its middle may be over a drop, or off the doorstep it just got onto
            this.moves = [{ type: 'walk', to: own }, ...this.moves];
        return undefined;
    }

    /** The end of what was planned: the goal, or the edge of what was seen. */
    async _end(goal) {
        const { plan } = this;
        if (plan.status === 'found') {
            // no moves: the planner takes it for there, from the top of the stairs on whose lower half it stands
            const there = !this.moves.length && distance(goal, this.planned_goal) <= 0.5;
            // in the block of the goal, or as near as the planner takes for being there
            if (same(blockOf(goal), blockOf(this.state)) || there || distance(this.state, goal) <= goal.radius + 0.3) {
                this.hold([]);
                return null;
            }
            this.failures++;
            this.replan = true;
            return undefined;
        }
        await this._lookFor(plan.look);
        this.replan = true;
        return undefined;
    }

    /** Stands and looks at a point nothing is known of yet. */
    async _lookFor(point) {
        const at = blockOf(point);
        const learned = this.memory.learned;
        if (this.body.sees_all) { // there is nothing to look for with the head
            this.rest();
            await this.body.learnRegion(at.map(n => n - 8), at.map(n => n + 8), () => this.ctx.check());
            await this.next();
            if (!this.memory.get(...at)) this._ignore(point); // it is not loaded
            else if (this.memory.learned === learned) this.failures++;
            return;
        }
        const over_edge = this.standing && point.y < this.state.y - 0.5 && flatDistance(point, this.state) < 3;
        if (!over_edge && this._behindKnown(at)) {
            this._ignore(point);
            return;
        }
        this._lowAfter(this.glimpse(point));
        // to have it in view is enough. Straight at it is for what shows only in part
        const ways = [() => this.aim(yawTo(this.state, point), this.glimpse(point), 0.1), ...[0, 0.4, -0.4].map(up => () => this.aimAt({ ...point, y: point.y + up }))];
        // what is right under an edge shows from the edge. Sneaking, one does not fall off it
        const home = this.state;
        if (over_edge) ways.splice(0, 4, () => { // it looks down on the way there
            this.aim(yawTo(this.state, point), this.glimpse(point), 0.1);
            return this._sneakTo(point, () => this.memory.get(...at));
        }, ways[1]);
        for (const look of ways) {
            if (this.memory.get(...at)) break;
            await look();
            for (let after = 0, i = 0; after < 5 && i < 45 && !this.memory.get(...at); i++) {
                if (this.held !== 'sneak') this.rest();
                if ((await this.next()).aimed) after++;
            }
        }
        const [x, y, z] = blockOf({ ...this.state, y: this.state.y - 0.1 });
        if (over_edge && this.held === 'sneak' && this.memory.get(x, y, z)?.top === undefined) await this._sneakTo(home); // it hangs over the edge
        if (!this.memory.get(...at)) this._ignore(point); // it is hidden from here
        else if (this.memory.learned === learned) this.failures++;
    }

    _ignore(point) {
        this.ignore.push(point);
        this.ignored_at = this.memory.learned;
    }

    /** Whether blocks it knows hide a block from here, so that there is no use in stopping to look. */
    _behindKnown(at) {
        return isHidden(this.memory, this.state, at);
    }

    async _sneakTo(point, seen = () => false) {
        for (let i = 0; i < 40 && !seen(); i++) {
            // on a ladder it would sneak right off it
            if (!this.state.on_ground || flatDistance(point, this.state) < 0.3) break;
            this.hold([...keysTowards(this.state, { x: point.x - this.state.x, z: point.z - this.state.z }), 'sneak']);
            await this.next();
            if (i > 4 && this.speed < 0.01) break; // the edge holds it
        }
        this.hold(['sneak']);
    }

    // ---- in water ----

    _forgetPlan() {
        this.plan = null;
        this.thinking = null;
        this.moves = [];
        this.index = 0;
        this.sure = 0;
        this.phase = null;
        this.leg = null;
        this.replan = true;
        this.mark = { x: this.state.x, y: this.state.y, z: this.state.z, states: 0 };
    }

    /**
     * Swims to the nearest air it knows and stays there until it has its breath back. Without any it goes where it has
     * not seen, upwards first, for as long as it lives. @returns {Promise<boolean>} false when there is nowhere left to go.
     */
    async _toAir() {
        this.rescuing = true;
        try {
            // cells: the way it swims. known: that ends in air
            const back = () => this.trail?.slice(0, -1).toReversed() ?? null;
            let cells = back(), known = !!cells;
            let search = null, still = 0, far = 1, decided = false, looks_up = 0;
            let mark = this.state;
            for (let i = 0; i < MAX_RESCUE; i++) {
                const { state } = this;
                if (!this.under) {
                    if (state.air >= FULL_AIR) return true;
                    cells = this.trail?.length > 1 ? back() : null;
                    known = !!cells;
                    search = null;
                    still = 0;
                    this.rest();
                    await this.next();
                    continue;
                }
                const from = blockOf(state);
                while (cells?.length && flatDistance(middle(cells[0]), state) < 0.4 && Math.abs(state.y - cells[0][1] - 0.2) < 0.6) cells.shift();
                if (still > 25) {
                    // something is there that it does not know of, or there is no air where it remembers some
                    const [x, y, z] = cells?.[0] ?? [from[0], from[1] + 1, from[2]];
                    this.felt.set(`${x},${y},${z}`, cells?.length ? { name: 'barrier', bottom: 0, top: 1 } : { name: 'water', liquid: true });
                    this.trail = cells = search = null;
                    still = 0;
                }
                // water that was open may have ice or a lid on it since. It looks up at what stops it, and takes no way that it sees is closed
                if (still > 5 && known && cells?.length && flatDistance(middle(cells.at(-1)), state) < 0.6) looks_up = i + LOOKS_UP;
                const closed = known && cells?.length && this.waters.get(cells.at(-1)[0], cells.at(-1)[1] + 1, cells.at(-1)[2])?.top !== undefined;
                if (closed) this.trail = cells = search = null;
                const lost = cells?.length && distance(middle(cells[0]), state) > 2.5;
                // the lower block of a wall right before it is out of view, so one that is solid is enough
                const target = cells?.length && !known ? [0, 1].map(up => this.waters.get(cells.at(-1)[0], cells.at(-1)[1] + up, cells.at(-1)[2])) : null;
                const shown = target && (target.every(Boolean) || target.some(block => block?.top !== undefined));
                if (lost || shown || cells && !cells.length && !known) {
                    // nothing there, so the way it came by after all
                    cells = lost ? null : back();
                    known = !!cells;
                    search = null;
                }
                if (!cells) known = false;
                const left = known ? swimLength([from, ...cells]) : Infinity;
                // to get out hurt is better than to look for air where there may be none
                const at_most = Math.max(5, (state.air + 5 * state.health) / QUICK_STATES);
                const up = wayUp(this.waters, from);
                // whether it gets out by the way it knows with some air left. Decided once, for a roof has unseen bits everywhere
                const doubtful = !known || !decided && left * QUICK_STATES + 30 > state.air;
                decided ||= known;
                if (up && !up.unseen && up.length < left && (!known || this._isNew(up))) {
                    ({ cells } = up);
                    known = true;
                } else {
                    search ??= new AirSearch(this.waters, from, known ? Math.min(left, at_most) : at_most * far);
                    const ended = !search.done && search.advance(SEARCH_MS);
                    if (ended && search.way) {
                        if (search.way.length < left && (!known || this._isNew(search.way))) {
                            // it may have moved on since the search began
                            cells = same(search.from, from) ? search.way.cells : [search.from, ...search.way.cells];
                            known = true;
                        }
                    } else if (up?.unseen && up.length < left && doubtful) {
                        // there is likely some air right over it
                        ({ cells } = up);
                        known = false;
                    } else if (ended && !known) {
                        if (search.unseen) ({ cells } = search.unseen);
                        else if (!search.cut) return false;
                        else { // none as far as it looked, which is not the same as none
                            far *= 3;
                            search = null;
                        }
                    }
                }
                this._swimTo(cells ?? [], cells !== null && !known, i < looks_up);
                await this.next();
                // by the way it made and not by its speed, since it bobs up and down before a wall too
                if (distance(mark, this.state) > 0.3 || !cells && i <= 60) {
                    mark = this.state;
                    still = 0;
                } else still++;
            }
            return false;
        } finally {
            this.rescuing = false;
        }
    }

    _swimTo(cells, unseen, looks_up = false) {
        const { state } = this;
        const next = cells[0] ?? blockOf(state);
        const to = middle(next);
        const further = cells.find(cell => flatDistance(middle(cell), state) > 0.8);
        const yaw = further ? yawTo(state, middle(further)) : this.aimed?.yaw ?? state.yaw;
        const end = cells.at(-1);
        // what is over it shows only with the head up
        const pitch = looks_up ? this.keep([-75, -55]) : unseen && end ? this.glimpse({ ...middle(end), y: end[1] + 1.5 }) : this.keep([-30, 30]);
        this.aim(yaw, clamp(pitch, -80, 80), 8);
        const left = flatDistance(to, state);
        const keys = left > 0.2 ? keysTowards(state, { x: to.x - state.x, z: to.z - state.z }) : [];
        // into an opening two blocks high it fits only with its feet less than 0.2 over the ground
        if (!cells.length || state.y < next[1] + 0.1 || !unseen && cells.length < 2 && left < 0.4) keys.push('jump');
        else if (state.y > next[1] + 0.5) keys.push('sneak');
        this.hold(keys);
    }

    /** Whoever lets go of the keys in deep water sinks and drowns. So it ends on land, or at least with its head up. */
    async _leaveWater() {
        this.rescuing = true;
        if (this.state.world !== this.began_in?.world || this.state.dimension !== this.began_in.dimension) {
            this.been.clear();
            this.trail = null;
        }
        const world = { get: (x, y, z) => this.felt.get(`${x},${y},${z}`) ?? this.memory.get(x, y, z) };
        for (let i = 0, tries = 0, looked = false, swam = false; i < 10 && tries < 3; i++) {
            // bobbing up and down it leaves the water for a moment
            for (let j = 0; j < 20 && this.airborne; j++) await this.next();
            if (this.airborne) return undefined; // it flies
            if (this.under && !await this._toAir()) return 'no air';
            if (this.airborne) continue;
            const { state } = this;
            if (!state.in_water || state.on_ground || await this._stands()) return swam ? 'land' : undefined;
            const way = wayToLand(world, blockOf(state), NEAR_LAND);
            if (!way && looked) break;
            if (!way) {
                looked = true;
                await this._lookAround();
                continue;
            }
            tries++;
            const [x, y, z] = way.cells.at(-1) ?? blockOf(state);
            const swimmer = new Traveller(this.ctx, () => ({ x: x + 0.5, y, z: z + 0.5, radius: 0.5 }));
            swimmer.held = this.held;
            swimmer.aimed = this.aimed;
            swimmer.only_known = true;
            const reason = await swimmer.go();
            swam ||= way.cells.length > 0;
            for (const key of ['state', 'held', 'aimed', 'under', 'airborne', 'trail', 'states_out', 'velocity']) this[key] = swimmer[key];
            // what it remembered as land can be water by now, and in low water it takes a moment to come down on the ground
            for (let j = 0; reason === null && j < 20 && !this.under; j++) {
                if (this.state.on_ground) return swam ? 'land' : undefined;
                await this.next();
            }
            this.felt.set(`${x},${y},${z}`, { name: 'barrier', bottom: 0, top: 1 });
        }
        if (this.under && !await this._toAir()) return 'no air';
        this.rest();
        return 'afloat';
    }

    /** Lets go in water that may be low, to see whether it comes down on the ground with its head out. */
    async _stands() {
        if (isDeep(this.waters, this.state.x, this.state.y, this.state.z)) return false;
        for (let i = 0; i < 50 && !this.under; i++) { // from the top of a hop it takes up to 48
            if (this.state.on_ground) return true;
            this.hold([]);
            await this.next();
        }
        return false;
    }

    /** All the way round, afloat. */
    async _lookAround() {
        const { yaw } = this.state;
        for (const turn of [90, 180, 270]) {
            this.aim(wrap(yaw + turn), 10);
            for (let i = 0, after = 0; i < 30 && after < 2; i++) {
                this.rest();
                if ((await this.next()).aimed) after++;
            }
        }
    }

    // ---- when it does not go as planned ----

    /** Something on the way is not what it was when this was planned. */
    _changed(blocks) {
        // those that a straight line left out are still under its feet, but for the ones it has passed by now
        const end = this.moves[this.index];
        const left = end ? flatDistance(middle(end.to), this.state) + 1 : 0;
        const ahead = this.moves.slice(this.sure, this.index + 12).filter(({ to }, i) => this.sure + i >= this.index || flatDistance(middle(to), middle(end.to)) <= left);
        if (blocks.some(([x, y, z]) => ahead.some(({ to }) => Math.abs(to[0] - x) <= 1 && Math.abs(to[2] - z) <= 1 && y >= to[1] - 2 && y <= to[1] + 2))) this.replan = true;
    }

    /** Whether it has been trying to move and gets nowhere. */
    _stuck() {
        const { mark, state } = this;
        // up and down at the surface it goes most of a block, and that is not getting on
        const bobs = state.in_water || mark.wet;
        const moved = bobs ? flatDistance(mark, state) > 0.4 || Math.abs(state.y - mark.y) > 1 : distance(mark, state) > 0.4;
        if (moved || this.waiting) {
            this.mark = { x: state.x, y: state.y, z: state.z, wet: state.in_water, states: 0 };
            return false;
        }
        return ++mark.states > STUCK_STATES;
    }

    /** Steps back from what is in the way and plans again. */
    async _backOff() {
        this._failed();
        const yaw = this.state.yaw * Math.PI / 180;
        const back = { x: Math.sin(yaw), z: -Math.cos(yaw) };
        const holds = (far) => this._holdsUp({ x: this.state.x + back.x * far, y: this.state.y, z: this.state.z + back.z * far }, 3.1);
        for (let i = 0; i < 4; i++) {
            // the view may still be turning. With the back key held it went another way then, and off a rim
            this.hold([...keysTowards(this.state, back), ...holds(1) && holds(0.5) ? [] : ['sneak']]);
            await this.next();
        }
        for (let i = 0; i < 3; i++) {
            this.hold(this._brake({ x: this.state.x - back.x, z: this.state.z - back.z }));
            await this.next();
        }
        this.mark = { x: this.state.x, y: this.state.y, z: this.state.z, states: 0 };
    }

    /** The move it was at did not work out. */
    _failed() {
        const move = this.moves[this.index];
        if (move) {
            const key = move.to.join();
            this.blocked.set(key, (this.blocked.get(key) ?? 0) + 1);
        }
        this.failures++;
        this.phase = null;
        this.thinking = null;
        this.replan = true;
    }

    // ---- moving ----

    _move() {
        this._checkLanding();
        const move = this.moves[this.index];
        this.waiting = false;
        if (this._homeFirst(move)) return;
        if (ON_FOOT.has(move.type)) return this._onFoot();
        const from = this.index > 0 ? this.moves[this.index - 1].to : this.start ?? blockOf(this.state);
        // missed what it was to land on or get off to. From here it is another way. A run-up goes back a little over a block
        if (move.type !== 'swim' && this._settled() && flatDistance(middle(move.to), this.state) > flatDistance(middle(from), middle(move.to)) + 1.7) {
            this._failed();
            return this.rest();
        }
        return this[`_${move.type}`](move, from);
    }

    /**
     * The next jump or deep drop near ahead. The floor there may be gone since it was seen, so if that is long ago it has to be in
     * view again before the feet leave the ground. The mod tells only what is in view, so it is asked in every state, and for all
     * landings ahead, since one look may show a whole flight of them.
     */
    _checkLanding() {
        const { state, moves } = this;
        const height = ([x, y, z]) => y + (this.world.get(x, y, z)?.top ?? 0);
        const ahead = [];
        for (let i = this.index; i < moves.length && flatDistance(middle(moves[i].to), state) < LOOK_FAR; i++) {
            const { type, to } = moves[i], from = moves[i - 1]?.to ?? this.start ?? blockOf(state);
            if (type !== 'jump' && !(type === 'drop' && height(from) - height(to) > SMALL_DROP)) continue;
            const own = this.memory.get(...to);
            // what one comes down on. A layer of snow has no top, but hides the block under it
            const floor = own?.top !== undefined || own?.liquid || own?.name === 'snow' ? to : [to[0], to[1] - 1, to[2]];
            ahead.push({ to, type, floor, eye: type === 'drop' ? height(from) + EYES : state.eye, near: flatDistance(middle(to), state) < flatDistance(middle(from), middle(to)) + LOOK_BEFORE });
        }
        this.landing = ahead[0] ?? null;
        const unsure = ahead.filter(landing => this._unsure(landing));
        // with the block to stand in, where something may have come
        if (unsure.length) this._ask(this.body.blocksAt(unsure.flatMap(({ to, floor }) => floor === to ? [to] : [to, floor])).then(seen => {
            for (const { x, y, z, name } of seen) if (name === this.memory.get(x, y, z)?.name) this.seen_again.set(`${x},${y},${z}`, Date.now());
        }));
    }

    /** Whether the floor of a landing has yet to come into view again, as after a day. What was seen a few minutes ago is not checked again, unless something changed there. */
    _unsure(landing = this.landing) {
        if (!landing) return false;
        const floor = this.memory.get(...landing.floor);
        return !floor || this._isOld(floor) || this.memory.changedNear(landing.to, 2, this._seenAt(floor));
    }

    _seenAt({ x, y, z, seen_at }) {
        return Math.max(seen_at, this.seen_again.get(`${x},${y},${z}`) ?? 0);
    }

    _isOld(block) {
        const at = this._seenAt(block);
        return Date.now() - at > KNOWN_MS || at < this.memory.back_at;
    }

    /** The usual pitch, but for a glance at the landing ahead, no lower than shows it from the edge. As soon as it is seen the eyes come up again. */
    _overEdge(usual) {
        const { landing, state } = this;
        const pitch = usual(); // in any case, since it counts how far it has come
        if (!landing?.near || !this._unsure()) {
            const up = Math.min(pitch, this.glanced - UP_AGAIN);
            if (this.aimed?.pitch < up + 2.5) this.glanced = Infinity;
            return up;
        }
        const { to: [, y], type, eye } = landing; // of a drop, from its edge, which can be lower than where it is now
        // under a drop it shows only from the edge, so the eyes go at once to where it will be then. The far part of it shows first.
        // Not seen from over the edge either, it is not there any more: then they go down to see what is
        const flat = Math.min(flatDistance(middle(landing.to), state), type === 'drop' ? AT_EDGE : Infinity);
        const least = Math.atan2(eye - y, flat < 0.7 ? flat : flat + 0.4) * 180 / Math.PI - LANDING_IN_VIEW;
        this.glanced = Math.max(least, 30);
        return clamp(pitch, least, Math.max(least, WALKING[1]));
    }

    _done(move) {
        this.start = move.to;
        this.index++;
        this.no_cut = undefined;
        this.sure = this.index;
        this.phase = null;
        this.leg = null;
        this.hung = 0;
    }

    _clearTo(move) {
        const line = lineOver(this.world, this.state, middle(move.to), SPARE);
        return !line.problem && line.floor > move.to[1] - 0.05 && line.floor < move.to[1] + 1 ? line : null;
    }

    /** Heads for the furthest move that can be got to straight on, and jumps up what is in between. */
    _onFoot() {
        const { state, moves } = this;
        let line = null;
        if (state.on_ground) {
            for (let i = this.index; i < moves.length && ON_FOOT.has(moves[i].type) && flatDistance(middle(moves[i].to), state) < LOOK_FAR && i < this.index + 7 && !(i > this.no_cut); i++) {
                const clear = this._clearTo(moves[i]);
                if (!clear) continue;
                line = clear;
                if (i > this.index) this.leg = null;
                this.index = i;
            }
            if (!line && this.index > this.sure) line = this._fallBack();
        }
        const move = moves[this.index];
        const to = middle(move.to);
        if (state.on_ground && !line && this._keepsOff(to)) return;
        const left = flatDistance(to, state);
        const following = moves[this.index + 1];
        const level = Math.abs(state.y - move.to[1]) < 1;
        if (state.on_ground && level && left < (following && !ON_FOOT.has(following.type) ? 0.25 : 0.4)) {
            this._done(move);
            if (this.index < moves.length) this._move();
            else if (this.plan.status === 'partial') this.hold([]);
            return;
        }
        if (state.in_water && !level) { // fell in
            this.replan = true;
        }
        this.leg ??= { x: state.x, y: state.y, z: state.z };
        if (state.on_ground && this._offCourse(to)) {
            this.replan = true;
            if (this._brake(to).length) this.hold(this._brake(to)); // with the keys still held it would go on over an edge
            return;
        }
        const yaw = left > 0.3 || !this.aimed ? yawTo(state, to) : this.aimed.yaw;
        const off = Math.abs(wrap(yaw - state.yaw));
        // a small drop on the way is just walked off. Below a higher one it has to come down on the right block
        const falling = move.type === 'drop' && !line && (this.leg.y - move.to[1] > 1.3 || !following || !ON_FOOT.has(following.type));
        // what comes after the straight line needs a slow and exact start
        const care = following && !ON_FOOT.has(following.type) && following.type !== 'swim';
        // in a jump or a fall one keeps looking where one goes
        // a landing that it has to see again goes before whom it looks at
        const eyes = line && !falling && !care && left > 0.8 && !(this.landing?.near && this._unsure()) ? this._eyes() : null;
        // for a jump it has to face the step more or less
        const looks = eyes && Math.abs(wrap(eyes.yaw - yaw)) < (line.rises[0] < 1.2 ? 25 : EYES_ON); // to the side it goes with the feet, and not with the view
        // a calm one keeps its view while the feet can get there without, and then turns once
        const keeps = this.steady && !looks && line && !falling && !care && left > 0.8 && this.aimed && Math.abs(wrap(this.aimed.yaw - yaw)) < (line.rises[0] < 1.2 ? 25 : STEADY);
        // close to it, a small step turns the way to it a lot. There it looks to where the way goes on, and gets to it with the keys
        const passing = left < 1.5 && line && state.on_ground && this._open(to) && following && !care && !falling && !line?.rises.length && move.to[1] === following.to[1] ? moves.slice(this.index + 1).find(({ type, to }) => ON_FOOT.has(type) && flatDistance(middle(to), state) > 1.5) : null;
        const ahead = passing ? yawTo(state, middle(passing.to)) : yaw;
        const look = looks ? eyes.yaw : keeps ? this.aimed.yaw : passing && Math.abs(wrap(ahead - yaw)) < 100 ? ahead : yaw;
        const pitch = this._pitch(looks ? yaw : look, line);
        // up to one that stands higher, as far as the ground ahead stays in the picture
        if (looks) this.aim(look, Math.max(Math.min(pitch, eyes.pitch + 6), Math.min(pitch, EYES_UP)), 5);
        else if (!this.airborne || left > 1.5 || falling) this.aim(look, pitch, left < 1.5 && this.glanced === Infinity ? 8 : 2.5);

        if (!state.on_ground && !state.in_water) {
            if (falling || this.airborne_to) return this._steerInAir(this.airborne_to ?? to);
            const held = this.held_running ?? ['forward'];
            // a key to the side is for the view of when it jumped, which turns on. Kept, it steered it beside the step each time, for half a minute
            const turned = held.includes('left') || held.includes('right') ? [...keysTowards(state, { x: to.x - state.x, z: to.z - state.z }), ...held.filter(key => key === 'sprint')] : held;
            const keys = off < 90 ? turned : [];
            const beside = !this.burns && this._missing(keys);
            if (beside) return this._steerInAir(beside);
            const aside = keys.includes('forward') && this._besideLeaf();
            return this.hold(aside ? [...keys, aside] : keys);
        }
        this.airborne_to = null;
        if (off > 100) return this.hold(this._brake(to)); // turning around on the spot
        const run = line ? line.length : left;
        const sprint = !falling && !care && state.food > 6 && off < 25 && run > (this.held.includes('sprint') ? 2.5 : SPRINT_FROM) && !this._overshoots(line, to);
        // a jump of its own is only in the moves when there is no straight line
        const rise = line ? line.rises[0] : move.type === 'step' ? Math.max(0, this._toFace(move.to) - 0.3) : undefined;
        const jump = rise !== undefined && off < 30 && rise <= RISE_TICKS * (sprint ? 0.34 : Math.max(0.17, Math.min(this.speed, 0.22)));
        // still sliding to the side from a turn, it would come down beside a narrow step
        if (jump && !state.in_water && this._slidesOff(to, rise)) return this.hold(this._brake(to));
        // a jump at a run that comes down where the fall hurts is not taken: at the step it can still jump from a stand. And
        // passing close to a higher block is no reason for one
        const aside = left > 0.3 ? off : Math.abs(wrap(yawTo(state, to) - state.yaw)); // so near it does not turn to it any more, and forward may lead away from it, as in a corner that it slid into
        const pressed = [...aside > (look === yaw ? 45 : 15) ? keysTowards(state, { x: to.x - state.x, z: to.z - state.z }) : ['forward'], ...sprint ? ['sprint'] : []];
        const lands = jump && line && !state.in_water && (this.speed > 0.05 || !lineOver(this.world, state, to, -0.1).rises.length)
            && this._comesDown(pressed, JUMP_SPEED, true);
        const needless = lands && !this._holdsUp({ ...lands, y: state.y }, JUMP_FALL, 0.05);
        if (jump && line && !state.in_water && this.index > this.sure && (needless || this._comesDownBeside(pressed))) {
            // cutting the corner, the step would stop it and not its way to the side. So up the middle of the step first
            const step = moves.findIndex(({ to: [, y] }, i) => i >= this.sure && y > state.y + 0.3);
            if (step >= 0 && step < this.index) {
                this.index = this.no_cut = step;
                this.leg = null;
                return this.hold(this._brake(middle(moves[step].to)));
            }
        }
        // the look needs a moment, and at a run it would be over the edge before the keys are up
        if (this.landing?.near && this.landing.type === 'drop' && this.speed > 0.24 && this._unsure()) return this.hold(['sneak']);
        // sneaking it does not go over the edge. Begun earlier the faster it is, since keys can come late
        if (falling && left < 0.6 + this.speed && this._unsure()) return this.hold([...keysTowards(state, { x: to.x - state.x, z: to.z - state.z }), 'sneak']);
        const slow = falling && left < 1.3 || care && left < (following.type === 'jump' ? 0.5 : 0.8);
        if (slow && this.speed > 0.13) return this.hold([]);
        // turning, it slides on as it went, and may slide over an edge. So it does along the side of a step it does not jump up
        if ((off > 20 || !falling && (!jump || needless)) && this._brake(to).length) return this.hold(this._brake(to));
        const keys = [...pressed];
        this.held_running = [...keys];
        if (jump && !needless || state.in_water) keys.push('jump');
        const leaf = this._besideLeaf();
        if (leaf && keys.includes('forward')) keys.push(leaf);
        this.hold(keys);
    }

    /**
     * The way was planned from the middle of a block, and it may hang half over the edge of that, or have left it while it
     * thought. Then it first sneaks to the middle of the block that holds it. @returns {boolean} whether it is at that.
     */
    _homeFirst(move) {
        const { state } = this;
        if (!state.on_ground) return false;
        if (!this.homing && !this.homed && this.phase === null && this.speed < 0.1 && move.type !== 'climb' && this._overDrop()) this._goHome();
        const { homing } = this;
        if (!homing) return false;
        const left = flatDistance(homing, state);
        if (left < 0.2 && this.speed < 0.05) {
            this.homing = null;
            const start = this.planned_from;
            if (!start || same([start.x, start.y, start.z], blockOf(state))) return false;
            this._forgetPlan(); // the way began on a block that is not there
            return true;
        }
        this.hold([...left < 0.2 ? [] : keysTowards(state, { x: homing.x - state.x, z: homing.z - state.z }), 'sneak']);
        return true;
    }

    /** Whether it saw that one can go on down from the last rung of a ladder: more of it, water, or ground that is not far. */
    _goesOnBelow([x, y, z]) {
        for (let at = y - 1; at >= y - 4; at--) {
            const block = this.world.get(x, at, z);
            if (!block || HURTS.has(block.name)) return false;
            if (block.climbable || block.liquid || block.top !== undefined) return true;
        }
        return false;
    }

    /** Whether it saw that there is a fall that hurts under its middle, or lava. What it did not see there may well hold it. */
    _overDrop() {
        const [x, y, z] = blockOf(this.state);
        for (let at = y; at >= y - 4; at--) {
            const block = this.world.get(x, at, z);
            if (!block) return false;
            // what it stands in or on hurts all over: its middle is no better than its edge, and it goes on out of that
            if (HURTS.has(block.name)) return at < y && !(at === y - 1 && block.top !== undefined);
            if (block.top !== undefined || block.liquid) return false;
        }
        return true;
    }

    _goHome() {
        const [x, , z] = blockOf(this.state);
        const [hx, hz] = this._home() ?? [x, z];
        this.homing = { x: hx + 0.5, z: hz + 0.5 };
        this.homed = true;
    }

    /**
     * Without a clear line to the next place: whether it may not simply head there, as that leads over a fall that hurts.
     * From the middle of its block it can go on to the ones beside that. To one further off it thinks again.
     */
    _keepsOff(to) {
        if (this._safeTo(to)) return false;
        if (!this.homed || this._overDrop()) {
            this._goHome();
            return this._homeFirst(this.moves[this.index]);
        }
        if (flatDistance(to, this.state) < 1.7) return false;
        this.hold([]);
        this._forgetPlan();
        return true;
    }

    /** Whether nothing it knows of on the straight way to a point is a fall that hurts, or lava and the like. */
    _safeTo(to) {
        const { state } = this;
        const left = flatDistance(to, state);
        const [ox, , oz] = blockOf(state);
        const own = !this._overDrop(); // what is under its middle often is out of view, and holds it
        for (let d = 0.2; d < left; d += 0.2) {
            const x = state.x + (to.x - state.x) / left * d, z = state.z + (to.z - state.z) / left * d;
            if (own && Math.floor(x) === ox && Math.floor(z) === oz) continue;
            const y = Math.max(state.y, to.y) + 0.3;
            if (!this._holdsUp({ x, y, z }, y - Math.min(state.y, to.y) + 3.1)) return false;
        }
        return true;
    }

    /** The column of the block that holds it up, when that is not the one under its middle. */
    _home() {
        const { state } = this;
        const feet = Math.floor(state.y + 0.01);
        const holds = ([x, z]) => [feet, feet - 1].some(y => {
            const block = this.world.get(x, y, z);
            if (block?.top === undefined) return false;
            const above = y + block.top - state.y;
            // of stairs it knows only the highest point, and it may be on the lower half
            return Math.abs(above) < 0.06 || block.name.endsWith('_stairs') && Math.abs(above - 0.5) < 0.06;
        });
        const [mx, , mz] = blockOf(state);
        if (holds([mx, mz]) || !this._overDrop()) return null;
        const near = this._under().filter(holds);
        const away = ([x, z]) => Math.hypot(x + 0.5 - state.x, z + 0.5 - state.z);
        return near.sort((a, b) => away(a) - away(b))[0] ?? null;
    }

    /** Whether it knows ground around the block under its middle and no fall, so that there is hardly a hole in just that. */
    _amidGround() {
        const [x, y, z] = blockOf(this.state);
        let holds = 0;
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            const at = { x: x + dx + 0.5, y: this.state.y, z: z + dz + 0.5 };
            if (this._holdsUp(at, 1.1, 0)) holds++;
            else if ((dx || dz) && this.world.get(x + dx, y - 1, z + dz)) return false;
        }
        return holds >= 4;
    }

    /** Whether with these keys it goes over ground it has seen, from the first step on. Then what is under its middle does not matter. */
    _staysOnKnown(keys) {
        if (!this.held_by_known) return false;
        const { state, velocity } = this;
        const ahead = keys.includes('forward') - keys.includes('back'), right = keys.includes('right') - keys.includes('left');
        const yaw = state.yaw * Math.PI / 180;
        const way = { x: -Math.sin(yaw) * ahead - Math.cos(yaw) * right, z: Math.cos(yaw) * ahead - Math.sin(yaw) * right };
        const long = Math.hypot(way.x, way.z);
        if (!long) return false;
        // as far as it needs to stop, and where it slides to meanwhile
        return [0.15, 0.3, 0.45].every(far => [0, 3].every(states =>
            this._holdsUp({ x: state.x + way.x / long * far + velocity.x * states, y: state.y, z: state.z + way.z / long * far + velocity.z * states }, 1.1)));
    }

    /** Whether a point is neither in a gap, such as a doorway, nor beside a drop. There it goes to the middle itself. */
    _open({ x, y, z }) {
        const wall = (dx, dz) => this._inTheWay(x + dx, y, z + dz);
        if (this.world.get(Math.floor(x), y, Math.floor(z))?.top !== undefined || wall(0.6, 0) && wall(-0.6, 0) || wall(0, 0.6) && wall(0, -0.6)) return false;
        return [-0.9, 0.9].every(dx => [-0.9, 0.9].every(dz => wall(dx, dz) || this._holdsUp({ x: x + dx, y, z: z + dz }, 1.1)));
    }

    /**
     * The key to the side when it hangs on the leaf of an open door. That leaves only 0.2 blocks more than it is wide, and
     * the mod does not tell on which side it is. So it goes to the middle of what one side leaves free, also from one jump
     * to the next into a doorway a block up, and when it hangs there still, to that of the other.
     */
    _besideLeaf() {
        const { state, velocity } = this;
        const yaw = Math.round(state.yaw / 90) * Math.PI / 2;
        const ahead = { x: -Math.sin(yaw), z: Math.cos(yaw) };
        const [x, z] = [Math.floor(state.x + ahead.x * 0.7), Math.floor(state.z + ahead.z * 0.7)];
        const isDoor = (y) => /_door$/.test(this.world.get(x, y, z)?.name);
        const feet = Math.floor(state.y + 0.01);
        if (isDoor(feet) && Math.hypot(velocity.x, velocity.z) < (state.on_ground ? 0.05 : 0.01)) this.hung++;
        if (this.hung < 3 || !isDoor(feet) && !isDoor(feet + 1)) return null;
        const side = Math.floor((this.hung - 3) / 8) % 2 ? 1 : -1; // 1 is to the right
        // by where it slides to: keys come late, and it slid past the middle and off a narrow doorstep into lava
        const off = -(state.x + velocity.x * 3 - x - 0.5) * ahead.z + (state.z + velocity.z * 3 - z - 0.5) * ahead.x - side * 0.09;
        return Math.abs(off) < 0.04 ? null : off < 0 ? 'right' : 'left';
    }

    /** It drifted off the straight line to a move further on: back to the nearest ones it had left out for that. */
    _fallBack() {
        const { moves, state } = this;
        const away = (i) => flatDistance(middle(moves[i].to), state);
        let nearest = this.sure;
        for (let i = this.sure; i < this.index; i++) if (away(i) <= away(nearest)) nearest = i;
        for (let i = this.index - 1; i >= nearest; i--) {
            const line = this._clearTo(moves[i]);
            if (!line || away(i) < 0.4) continue;
            this.index = i;
            this.leg = null;
            return line;
        }
        if (this.states_since_plan > 3) this.replan = true;
        return null;
    }

    /** After a jump up at a run one lands three blocks on: not where that is over an edge or past the end. */
    _overshoots(line, to) {
        const first = line?.rises[0];
        if (first === undefined || first > 3) return false;
        if (line.length - first >= 4) return false;
        const { state } = this;
        const on = (d) => ({ x: state.x + (to.x - state.x) / line.length * d, z: state.z + (to.z - state.z) / line.length * d });
        const further = lineOver(this.world, { ...on(line.length), y: line.floor }, on(first + 4));
        return !!further.problem;
    }

    /** Whether a jump now would carry it off to the side of what is there to land on. */
    _slidesOff(to, rise) {
        const { state, velocity } = this;
        const left = flatDistance(to, state);
        if (left < 0.1) return false;
        const along = { x: (to.x - state.x) / left, z: (to.z - state.z) / left };
        const slide = velocity.x * along.z - velocity.z * along.x;
        if (Math.abs(slide) < 0.03) return false;
        const on = Math.min(rise + 0.4, left), aside = slide * JUMP_SLIDE;
        const at = (d, side) => ({ x: state.x + along.x * d + along.z * side, y: state.y + 1, z: state.z + along.z * d - along.x * side });
        if (this._holdsUp(at(on, aside), 0.6)) return false;
        // beside the step, the ground it comes from is good only when it goes on there, and is no edge
        return !this._holdsUp(at(on, aside), 2.1) || !this._holdsUp(at(on + 0.5, aside + 0.5 * Math.sign(slide)), 2.1);
    }

    /** No keys, or on an edge with a fall that hurts, or sliding onto one, back from it to a point. Sneaking it cannot fall. */
    _brake(to) {
        const { state, velocity } = this;
        const slid = { x: state.x + velocity.x * GROUND_SLIDE, y: state.y, z: state.z + velocity.z * GROUND_SLIDE };
        // what stops it that way holds it as well as ground does
        if (this._inTheWay(slid.x, state.y, state.z)) slid.x = state.x;
        if (this._inTheWay(slid.x, state.y, slid.z)) slid.z = state.z;
        if (this.burns || !state.on_ground || this.guess && this.speed < 0.01 || this._holdsUp(slid, 3.1)) return []; // standing on what it did not see it does not slide
        return [...keysTowards(state, { x: to.x - state.x, z: to.z - state.z }), 'sneak'];
    }

    /** Whether what it knows of can hold it up at a point, or up to so much below that. */
    _holdsUp({ x, y, z }, below, half = 0.2) {
        return [-half, half].some(dx => [-half, half].some(dz => {
            for (let at = Math.floor(y + 0.01); at >= y - below - 1; at--) {
                const block = this.world.get(Math.floor(x + dx), at, Math.floor(z + dz));
                if (HURTS.has(block?.name)) return false;
                const top = block?.top;
                // a floor further down that it saw long ago may be gone, and to slide off onto it is no better than to drop there
                if (top !== undefined && at + top <= y + 0.1 && at + top >= y - below) return !(y - at - top > SMALL_DROP && block.seen_at !== undefined && this._isOld(block));
            }
            return false;
        }));
    }

    /** In a jump on the way that comes down beside everything with these keys: the middle of the block of the way to steer for. */
    _missing(keys) {
        const { state, velocity, moves } = this;
        if (velocity.y > 0.2) return null; // it can still be stopped by the step
        const at = this._comesDown(keys, velocity.y);
        if (!at) return null;
        const near = moves.slice(this.sure, this.index + 1).map(({ to }) => middle(to)).filter(to => to.y <= state.y + 0.3);
        return near.sort((a, b) => flatDistance(a, at) - flatDistance(b, at))[0] ?? null;
    }

    /**
     * Where it comes down in the air with these keys, going up at a speed now, when nothing there can hold it. Null when
     * something does. @param {boolean} [sure] - to come down a little short of that has to do too, for a jump not begun yet.
     */
    _comesDown(keys, vy, sure = false) {
        const { state, velocity } = this;
        const yaw = state.yaw * Math.PI / 180, has = (key) => keys.includes(key) ? 1 : 0, sprints = has('sprint');
        // with a key to the side it does not go where it looks
        const [ahead, right] = [has('forward') - has('back'), has('right') - has('left')], both = Math.hypot(ahead, right), force = !both ? 0 : sprints ? 0.026 : 0.02;
        const to = both ? { x: (-Math.sin(yaw) * ahead - Math.cos(yaw) * right) / both, z: (Math.cos(yaw) * ahead - Math.sin(yaw) * right) / both } : { x: 0, z: 0 };
        let { x, y, z } = state, { x: vx, z: vz } = velocity;
        const lowest = (this.stood ?? y) - 1.1; // not of where the way began: steps up, that is the ground far below
        if (sure) { // off the ground, where a key does more, and at a sprint a jump pushes forwards
            const push = !both ? 0 : sprints ? 0.13 : 0.1, leap = both && sprints ? 0.2 : 0; // the leap goes where it looks
            [vx, vz] = [vx * 0.546 + to.x * push - Math.sin(yaw) * leap, vz * 0.546 + to.z * push + Math.cos(yaw) * leap];
            y += vy;
            if (this._inTheWay(x + vx, state.y, z)) vx = 0;
            x += vx;
            if (this._inTheWay(x, state.y, z + vz)) vz = 0;
            z += vz;
        }
        for (let i = 0; i < 30 && y > lowest; i++) {
            vy = (vy - 0.08) * 0.98;
            vx = vx * 0.91 + to.x * force;
            vz = vz * 0.91 + to.z * force;
            y += vy;
            if (this._inTheWay(x + vx, y, z)) vx = 0;
            x += vx;
            if (this._inTheWay(x, y, z + vz)) vz = 0;
            z += vz;
            if (vy >= 0 || !this._holdsUp({ x, y: y - vy, z }, -vy)) continue;
            const on = { x, y: y - vy, z };
            // an edge it only just reaches it may miss, and from the last bit of a block it slides on
            if (!this._holdsUp(on, -vy, 0.05)) return on;
            const slid = { ...on, x: x + vx * GROUND_SLIDE, z: z + vz * GROUND_SLIDE };
            if (!this._holdsUp(slid, 3.1)) return slid;
            const short = { ...on, x: x - vx * 1.5, z: z - vz * 1.5 };
            return sure && !this._holdsUp(short, 3.1, 0.05) ? short : null;
        }
        return { x, z };
    }

    /** Whether a jump from here with these keys, but not at a sprint, would end in a fall that hurts. */
    _comesDownBeside(keys) {
        const at = this._comesDown(keys.filter(key => key !== 'sprint'), JUMP_SPEED, true);
        return at && !this._holdsUp({ ...at, y: this.state.y }, JUMP_FALL, 0.05);
    }

    /** Whether its body would be in a block it knows, with the feet at a height. */
    _inTheWay(x, y, z) {
        return [-0.29, 0.29].some(dx => [-0.29, 0.29].some(dz => [0, 1].some(up => {
            const at = Math.floor(y + 0.01) + up;
            const block = this.world.get(Math.floor(x + dx), at, Math.floor(z + dz));
            return block?.top !== undefined && !block.climbable && block.open === undefined && at + block.top > y + 0.05 && at + (block.bottom ?? 0) < y + 1.8;
        })));
    }

    /** How far the middle of the body is from the near side of a block. */
    _toFace([x, , z]) {
        const { state } = this;
        return Math.max(x - state.x, state.x - x - 1, z - state.z, state.z - z - 1, 0);
    }

    /** Off the line it set out on, by more than drifting explains. */
    _offCourse(to) {
        const { state, leg } = this;
        const length = flatDistance(leg, to);
        if (length < 0.5) return flatDistance(to, state) > 1.5;
        const side = Math.abs((to.x - leg.x) * (state.z - leg.z) - (to.z - leg.z) * (state.x - leg.x)) / length;
        return side > 0.7;
    }

    _pitch(yaw, line) {
        return this._overEdge(() => this._pitchOnTheWay(yaw, line));
    }

    /** As it is, if that shows the ground ahead, or as little up or down as shows what has to be seen. */
    _pitchOnTheWay(yaw, line) {
        const { state, plan, planned_goal: goal } = this;
        this.states++;
        this.came += this.speed;
        const { look } = plan;
        // what an edge hides comes into view by walking on, not by looking down. But down a slope it has to show in time for every step
        const downhill = state.y - goal.y >= 2 && state.y - goal.y > flatDistance(goal, state) / 8;
        const unseen = plan.status === 'partial' && !this.body.sees_all && flatDistance(look, state) < 12 &&
            Math.abs(wrap(yawTo(state, look) - yaw)) < 40 && !this.memory.get(...blockOf(look)) && (downhill && look.y < state.y || !this._behindKnown(blockOf(look)));
        let [low, high] = this._towardsBelow(runView(this.view, line?.rises[0] < 4 || this.came < this.up_to, this._staysLow(), this.came < this.deep_to));
        // up a hill people look along it, to where they are going. Only beside the calm walk, whose eyes do so too
        if (this.steady && !this.roof && this.moves.slice(this.index).some(({ to }) => to[1] > state.y + CLIMB && flatDistance(middle(to), state) < CLIMB * 4)) high = Math.max(low, Math.min(high, UP_HILL));
        // a way to something high up, such as a ladder, shows only with the head up
        const high_up = goal.y - state.y > 2 && flatDistance(goal, state) < 20 ? goal : this.goal().shows;
        const up = high_up ? Math.atan2(high_up.y - state.eye, flatDistance(high_up, state)) * 180 / Math.PI : -90;
        // on a slope one step hides the next, so there the eyes stay as they are. Up on the way and down again at a step is a nod
        if (this.moves.slice(this.index).some(({ to }) => to[1] < state.y - 0.6 && flatDistance(middle(to), state) < STEEP)) {
            this.steep_to = this.came + STEEP;
            // running down after somebody they are low enough to show the ground behind each step in time. It jumps over what it did not see, and falls behind
            if (this.moves_on && downhill && !this.roof) low = Math.max(low, ON_SLOPE);
        }
        if (this.came < this.steep_to) high = Math.max(high, WALKING[1]);
        const searches = plan.status === 'partial' && !this.roof && !this.body.sees_all;
        // going about in search of a way, it looks at the ground near it, or it has to come by twice
        if (searches && this.walked > SEARCHES) [low, high] = [Math.max(low, this.view.run_view_slope), Math.max(high, WALKING[1])];
        // where the way it knows ends close by, there may be an edge: the eyes stay on the ground there if they are
        if (searches && look.y <= state.y && flatDistance(look, state) < NEAR_END) high = Math.max(high, WALKING[1]);
        const most = Math.max(IN_VIEW - up, -15);
        [low, high] = [Math.min(low, most), Math.min(high, most)];
        // eyes that are low, as after digging, do not come up past the near thing it goes to, only to go down to it again a moment later
        if (flatDistance(goal, state) < NEAR_GOAL) high = Math.max(high, Math.min(this._down(goal), NEAR_LOW));
        if (!unseen) return this.keep([low, high]);
        const down = this._down(look);
        // it stays low as long as the higher view would not show what comes next
        if (this.came < this.low_to && down - IN_VIEW > this.view.run_view_down) this.low_to = this.came + this.view.run_view_slope_blocks;
        if (down - IN_VIEW <= high && down + IN_VIEW >= low) return this.keep([Math.max(low, down - IN_VIEW), Math.min(high, down + IN_VIEW)]);
        const pitch = clamp(this.glimpse(look), -20, 50);
        this._lowAfter(pitch);
        if (pitch < this.view.run_view_up) this.up_to = this.came + UP_FAR;
        return pitch;
    }

    /** The same view, or lower for a goal far below that no way is known to: the hole or the water that leads there is easily run past. */
    _towardsBelow([low, high]) {
        const { state, plan, planned_goal: goal } = this;
        if (plan.status !== 'partial' || state.y - goal.y < BELOW) return [low, high];
        // so low for a few steps down in the open is a nod at the top of every staircase. For a deep hole it is needed, or it does not see it
        const deep = this.roof || state.y - goal.y > FAR_BELOW;
        const down = Math.min(this._down(goal), deep ? runView(this.view, false, true)[1] : this.view.run_view_slope);
        return down > high ? [Math.max(low, down - AROUND), down] : [low, high];
    }

    /** After a look down there is more to see down there soon, and up at once and down again is a nod. Only the look where a walk begins is just that. */
    _lowAfter(pitch) {
        if (pitch <= this.view.run_view_down) return;
        if (pitch > this.view.run_view_slope + 2) this.deep_to = this.came + DEEP_FAR;
        if (this.came < FIRST_LOOK) this.low_until = this.states + this.view.run_view_glimpse_ms / 50;
        else {
            this.low_to = this.came + this.view.run_view_slope_blocks;
            this.steep_to = this.came + STEEP;
        }
    }

    /**
     * Whether the way goes down in a tunnel, or did a few steps ago, or it had to look down there. The view rests lower for the whole of it
     * and does not go down at every step.
     */
    _staysLow() {
        const { state, moves } = this;
        if (!this._underRoof()) return false;
        const far = this.came < this.low_to ? 2 * DOWN_FAR : DOWN_FAR; // up again only for a longer stretch
        // a way that is known to its end has nothing to look for down there, as out of the door of a house and down its step
        if (this.plan.status === 'partial') for (let i = this.index; i < moves.length; i++) {
            if (flatDistance(middle(moves[i].to), state) > far) break;
            if (moves[i].to[1] < state.y - 0.6) {
                this.low_to = this.came + this.view.run_view_slope_blocks;
                break;
            }
        }
        return this.came < this.low_to || this.states < this.low_until;
    }

    /** Whether a roof begins a few steps on, where it looks. What is right over its head it has not seen when a walk begins. */
    _roofAhead() {
        const { x, y, z, yaw } = this.state, turn = yaw * Math.PI / 180;
        return [1.5, 2.5, 3.5, 4.5].some(far => [2, 3, 4].some(up => isOpaque(this.memory.get(Math.floor(x - Math.sin(turn) * far), Math.floor(y + 0.01) + up, Math.floor(z + Math.cos(turn) * far)))));
    }

    /** In a tunnel there is nothing to see further on, and round each bend is more ground not seen yet. */
    _underRoof() {
        const [x, y, z] = blockOf(this.state);
        const over = [2, 3, 4].map(up => this.memory.get(x, y + up, z));
        // what is over it at a bend is often not seen yet, and then it is as it was a step before
        if (over.some(isOpaque)) this.roof_to = this.came + ROOF_FAR;
        else if (over.some(block => !block) && this.roof) this.roof_to = Math.max(this.roof_to, this.came + 0.01);
        return this.roof = this.came < this.roof_to;
    }

    /** In the air: forwards, back or sideways, whatever brings it down on a point. */
    _steerInAir(to, height = to.y) {
        const { state, velocity } = this;
        // how long until it is down there, and how far it gets by itself in that time
        let ticks = 0;
        for (let y = state.y, vy = velocity.y; y > height && ticks < 40; ticks++) {
            vy = (vy - 0.08) * 0.98;
            y += vy;
        }
        const drift = (1 - 0.91 ** ticks) / 0.09 * 0.91;
        const off = { x: to.x - state.x - velocity.x * drift, z: to.z - state.z - velocity.z * drift };
        const keys = Math.hypot(off.x, off.z) > 0.12 ? keysTowards(state, off) : [];
        if (keys.includes('forward') && this.held.includes('sprint')) keys.push('sprint');
        this.hold(keys);
    }

    /** Gets slowly onto a point. @returns {boolean} whether it is there and stands. */
    _stepOnto(point, near = 0.12) {
        const { state } = this;
        const off = { x: point.x - state.x, z: point.z - state.z };
        const left = Math.hypot(off.x, off.z);
        // what is left of the speed after letting go
        const slide = this.speed * 1.2;
        // a wall can keep it from getting right there
        this.still = this.speed < 0.02 ? (this.still ?? 0) + 1 : 0;
        if (left < near && this.speed < 0.03 || left < 0.35 && this.still > 6) {
            this.still = 0;
            this.hold([]);
            return true;
        }
        if (left <= Math.max(near * 0.6, slide)) this.hold([]);
        else this.hold([...keysTowards(state, off), ...left < 0.45 ? ['sneak'] : []]);
        return false;
    }

    // ---- moves that need care ----

    /** Over a gap: in line first, then a run, off at the edge, and steered onto the other side. */
    _jump(move, takeoff) {
        const { state } = this;
        const to = middle(move.to), off_from = middle(takeoff);
        const length = flatDistance(off_from, to);
        const along = { x: (to.x - off_from.x) / length, z: (to.z - off_from.z) / length };
        const gone = (state.x - off_from.x) * along.x + (state.z - off_from.z) * along.z; // past the middle of the takeoff
        const side = Math.abs((state.x - off_from.x) * along.z - (state.z - off_from.z) * along.x);
        const yaw = yawTo(off_from, to);
        const fast = length > 2.3 || move.to[1] > takeoff[1] && length > 1.5;
        this.phase ??= { name: 'line', states: 0 };
        this.phase.states++;

        if (this.phase.name === 'line') {
            this.aim(yaw, this._overEdge(() => this.keep([5, 30])), 0.5);
            const running = this.speed > 0.1 && (this.velocity.x * along.x + this.velocity.z * along.z) / this.speed > 0.98;
            // the longest jumps need an exact start. For a short one it is enough to face the other side
            const easy = length < 3.2;
            const aligned = Math.abs(wrap(yaw - state.yaw)) < (easy ? 20 : 3) && side < (easy ? 0.25 : 0.12);
            if (aligned && !this._unsure() && ((running || easy) && gone < 0.3 || this._stepOnto(this._runUp(takeoff, along, length)))) this.phase.name = 'run';
            else if (!aligned || this._unsure()) this._stepOnto(this._runUp(takeoff, along, length));
            if (this.phase.states > 100) this._failed();
            if (this.phase?.name !== 'run') return;
        }
        if (this.phase.name === 'run') {
            const edge = 0.5 / Math.max(Math.abs(along.x), Math.abs(along.z)); // of the takeoff, along the way
            const speed = Math.max(this.speed, 0.1);
            // the feet hold on for 0.3 past the edge. The next tick is the last one that is surely before that
            const jump = gone + speed * 2 > edge + (fast ? 0.27 : 0.1);
            this.hold(['forward', ...fast ? ['sprint'] : [], ...jump ? ['jump'] : []]);
            if (!state.on_ground) this.phase.name = 'air';
            else return;
        }
        if (!state.on_ground && !state.in_water) return this._steerInAir(to, move.to[1]);
        // down again
        if (same(blockOf(state), move.to) || flatDistance(state, to) < 0.85 && Math.abs(state.y - move.to[1]) < 0.8) this._done(move);
        else this._failed();
    }

    /** Where to begin a jump from: the far side of the takeoff, or the block before it when the planner led through that. */
    _runUp(takeoff, along, length) {
        const before = this.moves[this.index - 2]?.to ?? this.run_from;
        const back = [takeoff[0] - Math.round(along.x), takeoff[1], takeoff[2] - Math.round(along.z)];
        if (length > 2.9 && before && same(before, back)) return middle(back);
        const point = middle(takeoff);
        return { x: point.x - along.x * 0.15, z: point.z - along.z * 0.15 };
    }

    _swim(move) {
        const { state, moves } = this;
        for (let i = this.index + 1; i < moves.length && i < this.index + 6 && moves[i].type === 'swim' && moves[i].to[1] === move.to[1]; i++) {
            if (state.in_water && swimOver(this.world, state, middle(moves[i].to), move.to[1])) {
                this.index = i;
            }
        }
        move = moves[this.index];
        const to = middle(move.to);
        const left = flatDistance(to, state);
        const wet = this.world.get(...move.to)?.liquid;
        if (left < 0.45 && (wet ? Math.abs(state.y - move.to[1]) < 1 : state.on_ground && state.y > move.to[1] - 0.7 && state.y < move.to[1] + 0.97)) return this._done(move); // on farmland it is 0.94 higher
        const yaw = left > 0.4 || !this.aimed ? yawTo(state, to) : this.aimed.yaw;
        this.aim(yaw, this.keep([-5, 25]), left < 1.5 ? 8 : 2.5);
        const keys = left > 0.2 ? keysTowards(state, { x: to.x - state.x, z: to.z - state.z }) : [];
        const surface = !this.world.get(move.to[0], move.to[1] + 1, move.to[2])?.liquid;
        // Under a rock that hangs low over the water: down to that height first. Pressing against the rock lifts a swimmer
        // each time, and then its head bobs against it for ever
        const over = (ahead) => { // what hangs over the way there, as wide as it is itself
            const x = state.x + (to.x - state.x) * ahead, z = state.z + (to.z - state.z) * ahead;
            return [-0.3, 0.3].some(dx => [-0.3, 0.3].some(dz => this.world.get(Math.floor(x + dx), move.to[1] + 2, Math.floor(z + dz))?.bottom === 0));
        };
        const low = wet && [0, 0.4, 0.8].some(blocks => over(Math.min(1, blocks / Math.max(left, 0.01))));
        if (low) {
            if (state.y > move.to[1] + 0.18) return this.hold(['sneak']);
            if (state.y < move.to[1] + 0.02) keys.push('jump');
        // out of the water it jumps only up to where it goes: jumping on beside it, where a blow had thrown it, it went round
        // the place in the air and never came down on it
        } else if (wet ? state.y < move.to[1] + (surface ? 0.55 : 0.2) : state.in_water || state.y < move.to[1] - 0.1) keys.push('jump');
        else if (state.y > move.to[1] + 1 && state.in_water) keys.push('sneak');
        this.hold(keys);
    }

    _climb(move, from) {
        const { state } = this;
        const to = middle(move.to);
        const left = flatDistance(to, state);
        const on = this.world.get(...move.to);
        const vertical = from[0] === move.to[0] && from[2] === move.to[2];
        const under = this.world.get(move.to[0], move.to[1] - 1, move.to[2]);
        const climbs = on?.climbable || on?.open === true && on.name.endsWith('_trapdoor') && under?.climbable && under.facing === on.facing; // an open hatch is climbed like its ladder
        if (!climbs) { // off it, to the side
            if (state.on_ground && left < 0.45 && Math.abs(state.y - move.to[1]) < 0.7) return this._done(move);
            const along = { x: to.x - from[0] - 0.5, z: to.z - from[2] - 0.5 };
            if (state.on_ground && (state.x - to.x) * along.x + (state.z - to.z) * along.z > 0.3) { // past it, or over it, on something else
                this.replan = true;
                return this.hold(this._brake(to));
            }
            this.aim(yawTo(middle(from), to), this.keep([-30, 45]));
            // under a low roof a jump lifts the feet too far to fit in, and pressing on against that climbs the ladder again
            const roofed = this.world.get(move.to[0], move.to[1] + 2, move.to[2])?.bottom === 0;
            const high = state.y >= move.to[1] - 0.02 && !(roofed && state.y > move.to[1] + 0.19);
            // up to the height of the way off first, held against the ladder
            const keys = high || from[1] >= move.to[1] - 1 && this._behind(from, move.to) ? keysTowards(state, { x: to.x + along.x * PAST - state.x, z: to.z + along.z * PAST - state.z }) : []; // it may face the other way still
            if (state.climbing && state.y < move.to[1] + (roofed ? -0.02 : 0.25)) keys.push('jump');
            else if (state.climbing && roofed && high) keys.push('sneak'); // or it slides off the last rung while it turns
            return this.hold(keys);
        }
        const wall = this._wall(on, move.to);
        if (!vertical) {
            // over it, but standing on its top still, it would walk on over the far side
            const floor = this.world.get(move.to[0], move.to[1] - 1, move.to[2]);
            const from_ground = move.to[1] === from[1] && floor?.top >= 0.9 && !floor.climbable;
            // in water it would sneak down to the ground beside the ladder
            const on_top = move.to[1] <= from[1] && !from_ground && !state.in_water && (state.on_ground || !state.climbing && state.y > from[1] - 0.02);
            // and it still drifts off the edge it came over
            const drifts = this.phase === 'onto' && Math.hypot(this.velocity.x, this.velocity.z) > 0.03;
            if (left < 0.3 && !on_top && !drifts && Math.abs(state.y - move.to[1]) < 1.1) {
                this.hold(['sneak']);
                return this._done(move);
            }
            // down onto a ladder from the top of it: in line and turned to it first, and then slowly, or it runs through it and falls
            if (on_top) {
                const yaw = yawTo(middle(from), to);
                this.aim(yaw, this.keep([-20, 45]));
                const lane = middle(from);
                let room = 0.2;
                if (wall !== undefined && Math.abs(Math.cos((wall - yaw) * Math.PI / 180)) < 0.5) { // the ladder's own thickness is at its side
                    lane.x += Math.sin(wall * Math.PI / 180) * 0.11;
                    lane.z -= Math.cos(wall * Math.PI / 180) * 0.11;
                    room = 0.08;
                }
                const side = Math.abs((state.x - lane.x) * Math.cos(yaw * Math.PI / 180) + (state.z - lane.z) * Math.sin(yaw * Math.PI / 180));
                if (this.phase !== 'onto' && (Math.abs(wrap(yaw - state.yaw)) > 20 || side > room)) return void this._stepOnto(lane, room);
                if (this.phase !== 'onto') this.states_still = 0;
                this.phase = 'onto';
                // as far as sneaking gets it, and from standing there one tap over the edge, or it slides past the ladder
                const along = this.velocity.x * (to.x - from[0] - 0.5) + this.velocity.z * (to.z - from[2] - 0.5);
                this.states_still = Math.abs(along) < 0.02 ? this.states_still + 1 : 0;
                const tap = this.states_still > 4;
                if (tap) this.states_still = -3; // until that shows
                this.tapped = tap ? 4 : Math.max(0, (this.tapped ?? 0) - 1);
                const ahead = keysTowards(state, { x: to.x - from[0] - 0.5, z: to.z - from[2] - 0.5 });
                const last = move.to[1] === from[1] && !this._goesOnBelow(move.to); // nothing under it to hold on to while it sinks to it
                return this.hold(tap ? last ? [...ahead, 'jump'] : ahead : this.tapped ? last ? ahead : [] : [...ahead, 'sneak']);
            }
            if (this.phase === 'onto') {
                // sneaking it hardly steers, so it brakes first and holds on then
                const { velocity } = this;
                const soon = { x: state.x + velocity.x * 8, z: state.z + velocity.z * 8 };
                const back = flatDistance(soon, to) > 0.12 ? keysTowards(state, { x: to.x - soon.x, z: to.z - soon.z }) : [];
                return this.hold(Math.hypot(velocity.x, velocity.z) > 0.03 ? back : [...back, 'sneak']);
            }
            this.aim(yawTo(state, to), this.keep([-20, 25]));
            // from the water it would sink under it otherwise, and under what is beneath it
            const sinks = state.in_water && state.y < move.to[1] + 0.2;
            return this.hold([...left > 0.2 ? keysTowards(state, { x: to.x - state.x, z: to.z - state.z }) : [], ...move.to[1] > from[1] || sinks ? ['jump'] : []]);
        }
        const up = move.to[1] > from[1];
        if (left > 0.9 && !state.climbing && this._settled()) { // it came off the ladder, and no key would bring it back
            this._failed();
            return this.rest();
        }
        if (up ? state.y >= move.to[1] - 0.05 : state.y <= move.to[1] + 0.25) {
            // to the side from here: it must not slide on while it turns, as below may be nothing or lava
            const next = this.moves[this.index + 1]?.to;
            if (!up && !(next && next[0] === move.to[0] && next[2] === move.to[2])) this.hold(['sneak']);
            return this._done(move);
        }
        if (!up && this.index === this.moves.length - 1 && state.climbing && state.y <= move.to[1] + 0.7 && !this._goesOnBelow(move.to)) {
            // sliding, it would be off the end before a key works
            this.hold(['sneak']);
            return Math.abs(this.velocity.y) < 0.02 ? this._done(move) : undefined;
        }
        const yaw = wall ?? this.aimed?.yaw ?? state.yaw;
        this.aim(yaw, this.keep(up ? [-45, -5] : [30, 60]), 3);
        if (up && wall === undefined && state.climbing) {
            // a vine that hangs free: jump alone goes up there, and forwards would lead off it
            return this.hold([...left > 0.15 ? keysTowards(state, { x: to.x - state.x, z: to.z - state.z }) : [], 'jump']);
        }
        if (up) {
            const facing = Math.abs(wrap(yaw - state.yaw)) < 30;
            if (!facing) return state.on_ground ? void this._stepOnto(to, 0.2) : this.hold(['sneak']);
            // from the water under a ladder that starts higher up: pressing on, its head would stay under the ladder's edge
            const beside = [0, 1, 1.75].some(height => this.world.get(move.to[0], Math.floor(state.y + height), move.to[2])?.climbable);
            if (state.in_water && !beside) return this.hold([...left > 0.05 ? keysTowards(state, { x: to.x - state.x, z: to.z - state.z }) : [], 'jump']);
            // pressed against it, and moved back to its middle
            const aside = keysTowards(state, { x: to.x - state.x, z: to.z - state.z }).filter(key => key === 'left' || key === 'right');
            return this.hold(['forward', 'jump', ...left > 0.25 ? aside : []]);
        }
        // sliding down by itself, and back to the middle when it drifts out
        this.hold(left > 0.3 ? [...keysTowards(state, { x: to.x - state.x, z: to.z - state.z }), ...state.on_ground ? [] : ['sneak']] : []);
    }

    /** The yaw towards what a ladder hangs on. */
    _wall(block, [x, y, z]) {
        const yaw = { north: 0, east: 90, south: 180, west: -90 }[block.facing];
        if (yaw !== undefined) return yaw;
        const side = [[0, 0, 1], [90, -1, 0], [180, 0, -1], [-90, 1, 0]].find(([, dx, dz]) => this.world.get(x + dx, y, z + dz)?.top !== undefined);
        return side?.[0];
    }

    /** Whether a place is on the side of the wall a ladder hangs on, so that pressing towards it climbs. */
    _behind(ladder, to) {
        const block = this.world.get(...ladder);
        const wall = block && this._wall(block, ladder);
        return wall !== undefined && Math.abs(wrap(wall - yawTo(middle(ladder), middle(to)))) < 10;
    }

    /** Opens a door from the block before it. Going through is walking. */
    _door(move, from) {
        const { state } = this;
        const [x, y, z] = move.to;
        this.phase ??= { name: 'near', states: 0, tries: 0 };
        const { phase } = this;
        phase.states++;
        this.waiting = phase.states < 80;
        const door = this.world.get(x, y, z);
        if (door?.open === true || door && door.top === undefined) {
            this.hold([]);
            this.replan = true; // which now leads through
            this.phase = null;
            return;
        }
        if (phase.states > 100) return this._failed();
        const upper = this.world.get(x, y + 1, z);
        const high = upper?.name === door?.name;
        const reach = high ? [x, y + 1, z] : [x, y, z];
        if (phase.name === 'near') {
            // as high as the view already is, if that is on the door, so that the head does not dip. When that did not open it, where it surely does
            const across = state.eye - Math.tan(this.keep([-60, 60]) * Math.PI / 180) * flatDistance({ x: x + 0.5, z: z + 0.5 }, state);
            const height = phase.tries ? y + (high ? 1.1 : 0.6) : clamp(across, y + 0.3, y + (high ? 1.7 : 0.8));
            this.aimAtOnce([...reach, phase.tries], { x: x + 0.5, y: height, z: z + 0.5 });
            const target = state.target?.block;
            const on = target && target[0] === x && target[2] === z && (target[1] === y || high && target[1] === y + 1);
            if (this._stepOnto(middle(from), 0.2) && on) {
                this.hold(['use'], target);
                phase.name = 'open';
                phase.since = phase.states;
            }
            return;
        }
        this.hold([]);
        const since = phase.states - phase.since;
        if (since % 2 === 0) this._ask(this.body.blocksAt([[x, y, z]]).then(([seen]) => {
            // not what it was before the click got through
            if (seen && since >= 6) phase.shut = seen.open === false;
        }));
        // a second click on a door that did open would shut it again
        if (since > 10 && phase.shut || since > 30) {
            phase.name = 'near';
            phase.shut = false;
            if (++phase.tries >= 3) this._failed();
        }
    }

    aimAtOnce(key, point) {
        if (this.phase.aimed === String(key)) return;
        this.phase.aimed = String(key);
        this.aimAt(point);
    }
}

/**
 * Goes to a point by what was seen on the way, looking further where that is needed. It does not stay in deep water, where
 * it would sink: it ends on land, or afloat, with jump held, when no land is near.
 * @param {function(): {x, y, z, radius, shows}} goal - shows: a point the head is not lowered out of view of, if there is one.
 * @param {Object} [options]
 * @param {boolean} [options.stay] - when it got there it may end in water, since the caller goes on from there.
 * @param {boolean} [options.going] - it was on its way already, so it does not look at the ground before it goes.
 * @param {boolean} [options.steady] - it keeps its view on one direction for longer, and corrects with the feet.
 * @param {number} [options.search] - how many blocks to walk without getting nearer before it gives up. Far when not given.
 * @returns {Promise<{reason: string | null, water?: 'land' | 'afloat' | 'no air'}>} reason: why it did not get there, in
 *   words, or null when it did. water: where it ended when that was in deep water at first.
 */
export async function travel(ctx, goal, { stay = false, search, stray, going = false, steady = false } = {}) {
    if (ctx.body.calm && stray === undefined && !ctx.eyes_on) await goCalmly(ctx, goal);
    return walk(ctx, goal, { stay, search, stray, going, steady });
}

class BackOnLand extends Error {}

/** As far as the calm planner brings it, with the walker for what that cannot do. Off unless body.calm is set. */
async function goCalmly(ctx, goal) {
    let times_stuck = 0, edges = 0, alone = false, earlier = null;
    const halts = new Halts();
    for (let turn = 0; turn < MAX_TURNS; turn++) {
        // the walker sets off: the planner stood for most of a second until it had seen the ground before its feet
        const { there, stuck, why, thinking, style, from: began, to: ended } = turn ? await calmWalk(ctx, goal, { going: true, earlier, halts: !alone }) : { why: SETS_OFF };
        if (turn) ctx.body.emit('calm', { there, why, thinking, style, from: began, to: ended });
        if (there || stuck && ++times_stuck === MOST_STUCK) return;
        // the walker has it until it has been on dry ground for a while, or past the edge, the door or the place without a way
        if (why === 'at an edge') edges++;
        const far = stuck ? PAST_STUCK * times_stuck : why === HALTED ? halts.after(ended - began) : turn ? 0 : UNDER_WAY;
        const { memory, state: from } = ctx.body, enough = notByFoot(ctx.body.state) ? DRY_STATES : quietFor(why, edges);
        const past = Object.create(ctx), lookout = new Lookout(ctx.body, goal);
        let dry = 0, before;
        past.nextState = async () => {
            const state = await ctx.nextState();
            dry = notByFoot(state) || forTheWalker(memory, state, before, goal()) ? 0 : state.on_ground ? dry + 1 : dry;
            earlier = before;
            before = state;
            // not where the planner would only stand again
            if (lookout.after(state) && dry > enough && state.on_ground && flatDistance(from, state) >= far) throw new BackOnLand();
            return state;
        };
        try {
            const { reason } = await walk(past, goal, { going: turn > 0, steady: true });
            // from the edge in a forest the walker saw no way, where the planner steps down three blocks. The edges stay with the walker
            // then too: at a goal without any way it slipped off a ledge and fell six
            if (!reason || alone) return;
            alone = true;
        } catch (error) {
            if (!(error instanceof BackOnLand)) throw error;
        } finally {
            lookout.end();
        }
    }
}

async function walk(ctx, goal, { stay = false, search, stray, going = false, steady = false }) {
    const traveller = new Traveller(ctx, goal, search, stray);
    Object.assign(traveller, { going, steady });
    // it finds its way to air and out of flames itself. A reflex that came in would know less of the way
    const own = ['air', 'flames'];
    own.forEach(name => ctx.sees_to?.add(name));
    try {
        const reason = await traveller.run(stay);
        const { water } = traveller;
        await ctx.body.hold(water === 'afloat' || water === 'no air' ? ['jump'] : []);
        return { reason, water };
    } finally {
        own.forEach(name => ctx.sees_to?.delete(name));
    }
}

/** For one who is not travelling: to the nearest air, and stays there until it has its breath back. @returns {Promise<boolean>} whether it got there. */
export async function toAir(ctx) {
    const traveller = new Traveller(ctx, () => ({ ...ctx.body.state, radius: 1 }));
    traveller.rescuing = true;
    await traveller.next();
    traveller.under = traveller.state.in_water && traveller.state.air < FULL_AIR;
    const there = await traveller._toAir();
    await ctx.body.hold(traveller.state.in_water ? ['jump'] : []);
    return there;
}
