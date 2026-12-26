import { setImmediate } from 'node:timers';
import { Gaze, onScreen, partOfScreen, yawOf } from '../gaze.js';
import { readLimits } from '../practice/limits.js';

// Looking around for something, in one movement of the head. Whatever looks for a thing or a place uses this and has no
// loop of its own.

const CIRCLE = 300; // degrees to turn. The view is some 100 wide, so that is all there is and a little of the beginning again
const SURE = 24; // blocks. In the game nothing nearer went by unnoticed at full speed, and one in nine of what was further off
const TICK_MS = 50;
const LAG_MS = 50; // from when something is in view until it is known here, and back until the head moves by it
const RUN_ON = 0.42; // of its speed times the time to slow down: how far the head goes until it rests when it just slows down
const SCREEN = 9 / 16; // how high the screen is for its width
const STUCK = 8; // states in which the head does not turn on, though it should. In a boat it can turn only so far
const AT_ONCE = 48; // blocks that are asked for in one go, and at most four times
const TOLD_MS = 9000; // the mod tells a block again after 8 seconds, as long as it is in view
const HEAD_LATE_MS = 20; // from a state until the head does what is asked on it: a frame, mostly (tests/client/look_around.js delay)
const LEADS = 2; // states with nothing noticed, until it is decided which side the eyes go to
const SLOWEST = 200; // states. A window that is minimized draws few pictures, and the head moves with those

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const clamp = (value, [least, most]) => Math.min(Math.max(value, least), most);

/**
 * Turns the head round until notice gives something, and comes to rest with that well on the screen, all in one movement
 * that begins to slow down a reaction time after the thing was seen. When nothing is found it goes on to the end and rests
 * there. It does not wait until the head rests.
 * @param {Object} how
 * @param {Lookout} [how.eyes] - what looks, in place of notice. The head brakes a reaction after something wanted came onto the
 *   screen, and this ends when the eyes know what it is, mostly before the head rests.
 * @param {function(Object, number): (Object|null|Promise)} [how.notice] - gets each state, and the yaw at which the head would
 *   rest if it slowed down now, and gives what is to be looked at, as
 *   {point} or {yaw, pitch}, or null. It may change its mind until the head turns there.
 * @param {number[]} how.height - the least and the most pitch the view may have on the way. Within that it stays as it is.
 * @param {{x, z}} [how.last] - where such a thing was seen before, to begin with that side.
 * @param {number} [how.way] - 1 to go round to the right and -1 to the left, when that is decided already.
 * @param {boolean} [how.again] - it is the second look, which is slower.
 * @param {boolean} [how.exact] - the crosshair goes onto a point that was found. Without it the head turns only until the
 *   point is well on the screen, as one looks for something. It always goes to {yaw, pitch} as given.
 * @param {function(): Promise} [how.look_well] - called at the end when nothing was found, before notice is asked once more.
 * @returns {Promise<Object|null>} what notice gave.
 */
export async function lookAround(ctx, { notice, eyes, height, last, look_well, random = Math.random, way, again = false, exact = false }) {
    const { body } = ctx;
    const person = limits();
    let state = await ctx.nextState();
    const reaction = person.look_reaction_ms + (random() * 2 - 1) * person.look_reaction_varies_ms;
    let found = null, seen_for = null, turned = 0, { yaw } = state;
    const yaws = []; // one for each state on the way
    let side = way ?? wayRound(body.memory, state, last, random), still = 0, moved = Date.now(), stuck = false;
    const goRound = (degrees = CIRCLE) => body.lookRound({
        turn: degrees * side, pitch: clamp(state.pitch, height),
        speed: again ? person.look_again_speed : person.look_speed, varies: person.look_speed_varies_percent / 100, drift: person.look_height_drift,
        speed_up: person.look_speed_up_ms / 1000, slow_down: person.look_slow_down_ms / 1000,
    });
    const restsAt = () => {
        const speed = state.aimed || yaws.length < 2 ? 0 : wrap(yaws.at(-1) - yaws.at(-2)) / TICK_MS;
        return yaw + speed * (LAG_MS + RUN_ON * person.look_slow_down_ms);
    };
    let braked = null, looked_well = false;
    await goRound();
    for (let i = 0; i < SLOWEST; i++) {
        state = await ctx.nextState();
        const step = Math.abs(wrap(state.yaw - yaw));
        turned += step;
        still = step < 0.1 ? still + 1 : 0;
        if (!still) moved = Date.now();
        ({ yaw } = state);
        yaws.push(yaw);
        if (eyes) {
            if (braked && !eyes.gaze.things.has(braked.key)) { // gone before it was clear what it was
                braked = null;
                await goRound(Math.max(CIRCLE - turned, person.look_speed * person.look_slow_down_ms / 2000));
                continue;
            }
            if (!braked) {
                braked = eyes.gaze.brakeFor(HEAD_LATE_MS);
                if (braked) {
                    eyes.told.braked ??= eyes.gaze.now;
                    await brakeFor(ctx, state, braked.thing.point, side, exact, random);
                }
            }
            if (braked?.known) return braked.thing;
            if (braked || eyes.gaze.busy) continue;
            if (state.aimed) {
                if (looked_well) return null;
                looked_well = true;
                await look_well?.(); // what came into view last may not have been told yet
                continue;
            }
        } else {
            found = await notice(state, restsAt()) ?? found;
            ctx.check();
        }
        if (found) seen_for = seen_for === null ? inViewFor(found, yaws, state) : seen_for + TICK_MS;
        if (found && seen_for + LAG_MS >= reaction - TICK_MS / 2) break;
        if (state.aimed) break;
        // after a hang the game makes up for its ticks at once, before it draws a picture, and the head moves with the pictures
        if (still < STUCK || Date.now() - moved < STUCK * TICK_MS) continue;
        if (stuck) { // on this side too
            await body.aimAlong(yaw, state.pitch);
            break;
        }
        stuck = true;
        [side, still, moved, turned] = [-side, 0, Date.now(), 0];
        if (eyes) eyes.gaze.way = side;
        await goRound();
    }
    if (eyes) return null;
    if (!found) { // what came into view last may not have been told yet
        await look_well?.();
        state = await ctx.nextState();
        found = await notice(state, state.yaw);
        ctx.check();
    }
    if (found?.point && !exact) {
        const runs_on = { ...state, yaw: state.aimed ? state.yaw : restsAt() };
        // what the head ran past is on the screen already, or nearly, so it turns back only a little
        const { x, z } = found.point, off = wrap(Math.atan2(state.x - x, z - state.z) * 180 / Math.PI - runs_on.yaw);
        const passed = off * (runs_on.yaw - state.yaw) < 0;
        const rest = restingPlace(runs_on, found.point, passed ? () => (1 + random()) / 2 : random);
        if (!state.aimed || rest !== runs_on) await body.aimAlong(rest.yaw, rest.pitch);
    } else if (found?.point) await body.aimAt(found.point);
    else if (found) await body.aimAlong(found.yaw, found.pitch);
    ctx.check();
    return found;
}

/** Has the head come to rest near a point, on the side the eyes are on: the mod knows best where it still can. */
function brakeFor(ctx, state, point, side, exact, random) {
    if (exact) return ctx.body.aimAt(point);
    const { look_off_middle_percent: off, look_off_middle_varies_percent: varies } = limits();
    const ahead = partOfScreen(state.half_view, (off + (random() * 2 - 1) * varies) / 100);
    const yaw = yawOf(state, point);
    const { pitch } = restingPlace({ ...state, yaw: yaw - side * ahead }, point, random);
    return ctx.body.aimAlong(yaw, pitch, { ahead, most: partOfScreen(state.half_view, (off + varies) / 100) });
}

/**
 * Where to look to have a point well on the screen, as near as can be to where one looks already: a person who looks for
 * something does not put the crosshair on it. How far from the middle it may stay is a little different each time.
 * @param {Object} from - a state, with the yaw and pitch to go from.
 * @returns {{yaw, pitch}} from itself when the point is well on the screen there.
 */
export function restingPlace(from, { x, y, z }, random = Math.random) {
    const { look_off_middle_percent: off, look_off_middle_varies_percent: varies } = limits();
    const across = (off + (random() * 2 - 1) * varies) / 100 * Math.tan(from.half_view * Math.PI / 180);
    const [dx, dy, dz] = [x - from.x, y - from.eye, z - from.z];
    const flat = Math.hypot(dx, dz);
    const onto = [wrap(Math.atan2(-dx, dz) * 180 / Math.PI - from.yaw), -Math.atan2(dy, flat) * 180 / Math.PI - from.pitch];
    const well = (part) => {
        const side = onto[0] * (1 - part) * Math.PI / 180, pitch = (from.pitch + onto[1] * part) * Math.PI / 180;
        const ahead = flat * Math.cos(side) * Math.cos(pitch) - dy * Math.sin(pitch);
        const above = flat * Math.cos(side) * Math.sin(pitch) + dy * Math.cos(pitch);
        return ahead > 0 && Math.abs(flat * Math.sin(side)) <= across * ahead && Math.abs(above) <= across * SCREEN * ahead;
    };
    if (well(0)) return from;
    let part = 0.01;
    while (part < 1 && !well(part)) part += 0.01;
    part = Math.min(part, 1);
    return { yaw: from.yaw + onto[0] * part, pitch: from.pitch + onto[1] * part };
}

/**
 * For how many ms something that was noticed just now is on the screen already. The reaction counts from when it came into
 * view, and the rays may have come to it only some ticks after that. Nothing between it and the eye can have moved away
 * meanwhile, as the player stands.
 */
function inViewFor({ point }, yaws, state) {
    if (!point) return 0;
    const to = Math.atan2(state.x - point.x, point.z - state.z) * 180 / Math.PI;
    const before = yaws.findLastIndex(yaw => Math.abs(wrap(to - yaw)) > state.half_view);
    return (yaws.length - 1 - Math.max(before + 1, 0)) * TICK_MS;
}

/**
 * Eyes for things of some kind. What they can notice is told by the mod while it is in view: by itself, and in the views that
 * are asked for one after the other as long as they are open, or small things would be missed while the head turns. It
 * counts as found only when the gaze was on it and knows it.
 */
export class Lookout {
    /**
     * @param {Object} wanted
     * @param {string[]} [wanted.names] - the types of block that block() can want.
     * @param {function(string, number[]): (Object|null)} [wanted.block] - gets the name and place of each block seen, and
     *   gives {point, ...} for one that is wanted.
     * @param {function(Object): (Object|null)} [wanted.entity] - the same for each entity.
     * @param {function(Object): (Object|undefined)} [wanted.last] - gets a state, and gives where such a thing was seen before, to begin with that side.
     * @param {number} range - blocks from the eye.
     */
    constructor(ctx, { names, block, entity, last }, range) {
        this.ctx = ctx;
        this.wanted = { names, block, entity, last };
        this.range = range;
        this.gaze = new Gaze(limits());
        this.viewing = null; // the view that is being looked over
        this.open = true;
        this.told = {};
        this.memory = ctx.body.memory;
        this.onSeen = ({ types, cells, entities }) => {
            for (let i = 0; block && i < cells.length; i += 4) this._block(types[cells[i]].name, [cells[i + 1], cells[i + 2], cells[i + 3]]);
            this._entities(entities);
        };
        this.onState = (state) => {
            if (state.waiting_for) return; // the owner has chat open
            this.gaze.state(state);
            if (this.gaze.things.size) this.told.noticed ??= this.gaze.now;
            if (this.gaze.known.length) this.told.known ??= this.gaze.now;
            if (ctx.body.shows_gaze) ctx.body.showGaze(this.gaze.shown);
        };
        this.memory.on('seen', this.onSeen);
        ctx.body.on('state', this.onState);
    }

    close() {
        this.open = false;
        this.memory.off('seen', this.onSeen);
        this.ctx.body.off('state', this.onState);
        // for tests and training: ms since the search began, and how often the eyes went somewhere
        this.ctx.body.emit('looked', { ...this.told, ended: this.gaze.now, looks: this.gaze.looks });
    }

    _block(name, at, remembered) {
        const thing = this.wanted.block(name, at);
        if (thing && this._inRange(thing)) this.gaze.tell(at.join(), thing, name, remembered);
        else if (this.gaze.things.size) this.gaze.drop(at.join()); // something else is there now
    }

    _entities(entities) {
        for (const entity of this.wanted.entity && entities || []) {
            const thing = this.wanted.entity(entity);
            if (thing && this._inRange(thing)) this.gaze.tell(entity.id, thing, entity.type);
        }
    }

    _inRange({ point }) {
        const { x, eye, z } = this.ctx.body.state;
        return Math.hypot(point.x - x, point.y - eye, point.z - z) <= this.range;
    }

    /** Looks over the whole view, which takes some ticks. */
    async _view() {
        const { blocks, entities } = await this.ctx.body.view(this.range, this.wanted.names, undefined, true);
        if (this.wanted.block) for (const [name, { nearest }] of Object.entries(blocks)) for (const at of nearest) this._block(name, at);
        this._entities(entities);
    }

    /** What the eyes know by now, the nearest first. */
    known(state) {
        const away = ({ point }) => Math.hypot(point.x - state.x, point.y - state.eye, point.z - state.z);
        return this.gaze.known.map(({ thing }) => thing).sort((a, b) => away(a) - away(b));
    }

    /**
     * What is seen without turning: when the eyes are done with what they noticed, or after the time a person takes
     * to see that it is not there. What the rest of the view still shows counts in around().
     */
    async glance() {
        const { ctx, gaze } = this;
        gaze.clear();
        this.viewing = this._view();
        this.viewing.catch(() => {}); // the state says why, when the client is gone
        let state = await ctx.nextState();
        if (this.wanted.block) await this._onScreen(state);
        const over = Math.round(limits().look_reaction_ms / TICK_MS) + 1;
        for (let states = 1; gaze.busy || !gaze.known.length && states < over; states++) {
            if (states >= LEADS && !gaze.things.size) gaze.way ||= this._way(state); // the eyes go there first
            state = await ctx.nextState();
        }
        return this.known(state);
    }

    /** Looks at something on the screen that is known from before. That takes a moment too, but no turn of the head. */
    async onto(name, at) {
        const state = await this.ctx.nextState();
        const thing = this.wanted.block(name, at);
        if (!thing || !onScreen(state, thing.point)) return;
        this._block(name, at, true);
        while (this.gaze.busy) await this.ctx.nextState();
    }

    _way(state) {
        return wayRound(this.memory, state, this.wanted.last?.(state), Math.random);
    }

    /**
     * What was on the screen before counts too, and the eyes go straight there. The mod does not tell a block again for 8
     * seconds, and a look over the whole view takes longer than a person needs to see what stands in front of them.
     */
    async _onScreen(state) {
        const from = { x: state.x, y: state.eye, z: state.z };
        const places = this.memory.all(this.wanted.names, from, this.range, ([x, y, z]) => onScreen(state, { x: x + 0.5, y: y + 0.5, z: z + 0.5 })).map(({ x, y, z }) => [x, y, z]);
        for (let i = 0; i < 4 && places.length; i++) {
            let any = false;
            for (const { x, y, z, name } of await this.ctx.body.blocksAt(places.splice(0, AT_ONCE))) {
                if (!this.wanted.names.includes(name)) continue;
                this._block(name, [x, y, z], true);
                any = true;
            }
            this.ctx.check();
            if (any && this.gaze.things.size) return; // the others are further off
        }
    }

    /**
     * Looks around, see lookAround. When it saw nothing and what it looks for can be far off, it goes on round once more,
     * slower. Not for creatures, which the mod tells of all the time, and not where one cannot see far.
     * @param {Object} how - height and exact, as for lookAround.
     * @returns {Promise<Object[]>} what is known then, the nearest first, or nothing. With exact the first is what the crosshair goes onto.
     */
    async around(how) {
        const { x, eye, z } = await this.ctx.nextState();
        const way = this.gaze.way ||= this._way(this.ctx.body.state);
        let far = null; // whether the first round showed anything further off
        const twice = () => far ??= this.range > SURE && !!this.wanted.block && this.memory.sawBeyond({ x, y: eye, z }, SURE, TOLD_MS);
        const found = await this._round({ ...how, way, twice });
        return found.length || !twice() ? found : await this._round({ ...how, way, again: true });
    }

    async _round({ twice = () => false, ...how }) {
        let round = true;
        const views = (async () => {
            await this.viewing;
            while (round && this.open) {
                await (this.viewing = this._view());
                await new Promise(resolve => { setImmediate(resolve); }); // the head and the owner come before the next look
            }
        })();
        views.catch(() => {});
        const look_well = async () => {
            if (twice()) return; // a second round goes on at once, and shows all of this again
            round = false;
            await views;
            this.ctx.check();
            await this._view();
        };
        this.gaze.turns = true;
        try {
            const found = await lookAround(this.ctx, { ...how, eyes: this, look_well });
            if (!found) return [];
            const known = this.known(this.ctx.body.state);
            return how.exact ? [found, ...known.filter(thing => thing !== found)] : known;
        } finally {
            round = this.gaze.turns = false;
        }
    }
}

let good = null;

/** The numbers of the person. The owner changes them while the bot plays, and a slip in the file must not stop it. */
function limits() {
    try {
        good = readLimits().person;
    } catch (error) {
        if (!good) throw new Error(`human_limits.json cannot be used: ${error.message}`, { cause: error });
        console.error(`human_limits.json cannot be used, so the numbers before still hold: ${error.message}`);
    }
    return good;
}

/** 1 to go round to the right, -1 to the left. */
export function wayRound(memory, state, last, random) {
    if (last) {
        const off = wrap(Math.atan2(state.x - last.x, last.z - state.z) * 180 / Math.PI - state.yaw);
        if (Math.abs(off) > 20) return Math.sign(off);
    }
    // where nothing was seen yet, on either side of what is in view now
    const unseen = { 1: 0, [-1]: 0 };
    let all = 0;
    for (const side of [1, -1]) {
        for (let off = 60; off < 180; off += 15) {
            const yaw = (state.yaw + side * off) * Math.PI / 180;
            for (const away of [3, 7, 13]) for (const y of [state.eye, state.y - 0.5]) {
                if (!memory.get(Math.floor(state.x - Math.sin(yaw) * away), Math.floor(y), Math.floor(state.z + Math.cos(yaw) * away))) unseen[side]++;
                all++;
            }
        }
    }
    if (Math.abs(unseen[1] - unseen[-1]) > all * 0.05) return unseen[1] > unseen[-1] ? 1 : -1;
    return random() < 0.5 ? 1 : -1;
}
