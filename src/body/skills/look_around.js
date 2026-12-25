import { setImmediate } from 'node:timers';
import { readLimits } from '../practice/limits.js';

// Looking around for something, in one movement of the head. Whatever looks for a thing or a place uses this and has no
// loop of its own.

const CIRCLE = 300; // degrees to turn. The view is some 100 wide, so that is all there is and a little of the beginning again
const ENDS = 25; // degrees before the end at which it has seen everything, and is slowing down already
const SURE = 24; // blocks. In the game nothing nearer went by unnoticed at full speed, and one in nine of what was further off
const TICK_MS = 50;
const LAG_MS = 50; // from when something is in view until it is known here, and back until the head moves by it
const SLOWEST = 200; // states. A window that is minimized draws few pictures, and the head moves with those

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const clamp = (value, [least, most]) => Math.min(Math.max(value, least), most);

/**
 * Turns the head round until notice gives something, and then onto that, all in one movement: what is found a reaction
 * time after it was seen is turned to from the speed there is. When nothing is found it goes on to the end and rests there.
 * It does not wait until the view is on what was found.
 * @param {Object} how
 * @param {function(Object): (Object|null|Promise)} how.notice - gets each state, and gives what is to be looked at, as
 *   {point} or {yaw, pitch}, or null. It may change its mind until the head turns there.
 * @param {number[]} how.height - the least and the most pitch the view may have on the way. Within that it stays as it is.
 * @param {{x, z}} [how.last] - where such a thing was seen before, to begin with that side.
 * @param {number} [how.way] - 1 to go round to the right and -1 to the left, when that is decided already.
 * @param {boolean} [how.again] - it is the second look, which is slower.
 * @param {boolean} [how.all] - see everything there is before turning to what notice gives then.
 * @param {function(): Promise} [how.look_well] - called at the end when nothing was found, before notice is asked once more.
 * @returns {Promise<Object|null>} what notice gave.
 */
export async function lookAround(ctx, { notice, height, last, all = false, look_well, random = Math.random, way, again = false }) {
    const { body } = ctx;
    const person = limits();
    let state = await ctx.nextState();
    const reaction = person.look_reaction_ms + (random() * 2 - 1) * person.look_reaction_varies_ms;
    let found = null, seen_for = null, turned = 0, { yaw } = state;
    const yaws = []; // one for each state on the way
    await body.lookRound({
        turn: CIRCLE * (way ?? wayRound(body.memory, state, last, random)), pitch: clamp(state.pitch, height),
        speed: again ? person.look_again_speed : person.look_speed, varies: person.look_speed_varies_percent / 100, drift: person.look_height_drift,
        speed_up: person.look_speed_up_ms / 1000, slow_down: person.look_slow_down_ms / 1000,
    });
    for (let i = 0; i < SLOWEST; i++) {
        state = await ctx.nextState();
        turned += Math.abs(wrap(state.yaw - yaw));
        ({ yaw } = state);
        yaws.push(yaw);
        found = await notice(state) ?? found;
        ctx.check();
        if (found) seen_for = seen_for === null ? inViewFor(found, yaws, state) : seen_for + TICK_MS;
        if (found && (all ? turned >= CIRCLE - ENDS : seen_for + LAG_MS >= reaction - TICK_MS / 2)) break;
        if (state.aimed) break;
    }
    if (!found) { // what came into view last may not have been told yet
        await look_well?.();
        found = await notice(await ctx.nextState());
        ctx.check();
    }
    if (found?.point) await body.aimAt(found.point);
    else if (found) await body.aimAlong(found.yaw, found.pitch);
    ctx.check();
    return found;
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
 * Eyes for things of some kind. What they notice is told by the mod while it is in view: by itself, and in the views that
 * are asked for one after the other as long as they are open, or small things would be missed while the head turns.
 */
export class Lookout {
    /**
     * @param {Object} wanted
     * @param {function(string, number[]): (Object|null)} [wanted.block] - gets the name and place of each block seen, and
     *   gives {point, ...} for one that is wanted.
     * @param {function(Object): (Object|null)} [wanted.entity] - the same for each entity.
     * @param {number} range - blocks from the eye.
     */
    constructor(ctx, { block, entity }, range) {
        this.ctx = ctx;
        this.wanted = { block, entity };
        this.range = range;
        this.found = new Map(); // where an entity was seen last counts
        this.viewing = null; // the view that is being looked over
        this.open = true;
        this.memory = ctx.body.memory;
        this.onSeen = ({ types, cells, entities }) => {
            for (let i = 0; block && i < cells.length; i += 4) this._block(types[cells[i]].name, [cells[i + 1], cells[i + 2], cells[i + 3]]);
            this._entities(entities);
        };
        this.memory.on('seen', this.onSeen);
    }

    close() {
        this.open = false;
        this.memory.off('seen', this.onSeen);
    }

    _block(name, at) {
        const thing = this.wanted.block(name, at);
        if (thing) this.found.set(at.join(), thing);
    }

    _entities(entities) {
        for (const entity of this.wanted.entity && entities || []) {
            const thing = this.wanted.entity(entity);
            if (thing) this.found.set(entity.id, thing);
        }
    }

    /** Looks over the whole view, which takes some ticks. */
    async _view() {
        const { blocks, entities } = await this.ctx.body.view(this.range);
        if (this.wanted.block) for (const [name, { nearest }] of Object.entries(blocks)) for (const at of nearest) this._block(name, at);
        this._entities(entities);
    }

    /** What was noticed, the nearest first. */
    nearest(state) {
        const away = ({ point }) => Math.hypot(point.x - state.x, point.y - state.eye, point.z - state.z);
        return [...this.found.values()].filter(thing => away(thing) <= this.range).sort((a, b) => away(a) - away(b));
    }

    /**
     * What is noticed at first sight, without turning: when the whole view was looked over, or after the time a person takes
     * to see that it is not there. What the rest of the view still shows counts in around().
     */
    async glance() {
        this.found.clear();
        let over = false;
        this.viewing = this._view().finally(() => { over = true; });
        this.viewing.catch(() => {}); // the state says why, when the client is gone
        let state = await this.ctx.nextState();
        for (let ms = TICK_MS; !over && ms < limits().look_reaction_ms + TICK_MS; ms += TICK_MS) state = await this.ctx.nextState();
        this.ctx.check();
        return this.nearest(state);
    }

    /**
     * Looks around, see lookAround. When it saw nothing and what it looks for can be far off, it goes on round once more,
     * slower.
     * @param {Object} how - as for lookAround, without notice, and best: a function that gets what was noticed, the nearest
     *   first, and the state, and gives the one to turn to or null when none will do. It is the nearest without it.
     * @returns {Promise<Object[]>} what was noticed, the nearest first, or nothing when none will do.
     */
    async around({ last, ...how }) {
        const way = wayRound(this.memory, await this.ctx.nextState(), last, Math.random);
        const found = await this._round({ ...how, way });
        return found.length || this.range <= SURE ? found : await this._round({ ...how, way, again: true });
    }

    async _round({ best = ([first]) => first ?? null, ...how }) {
        let nearest = [];
        const notice = (state) => {
            nearest = this.nearest(state);
            return best(nearest, state);
        };
        let round = true;
        const views = (async () => {
            await this.viewing;
            while (round && this.open) {
                await this._view();
                await new Promise(resolve => { setImmediate(resolve); }); // the head and the owner come before the next look
            }
        })();
        views.catch(() => {});
        const look_well = async () => {
            round = false;
            await views;
            this.ctx.check();
            await this._view();
        };
        try {
            return await lookAround(this.ctx, { ...how, notice, look_well }) ? nearest : [];
        } finally {
            round = false;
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
