import { setImmediate } from 'node:timers';
import { readLimits } from '../practice/limits.js';

// Looking around for something, in one movement of the head. Whatever looks for a thing or a place uses this and has no
// loop of its own.

const CIRCLE = 300; // degrees to turn. The view is some 100 wide, so that is all there is and a little of the beginning again
const ENDS = 25; // degrees before the end at which it has seen everything, and is slowing down already
const TICK_MS = 50;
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
 * @param {boolean} [how.all] - see everything there is before turning to what notice gives then.
 * @param {number} [how.range] - of what is looked for, in blocks.
 * @returns {Promise<Object|null>} what notice gave.
 */
export async function lookAround(ctx, { notice, height, last, all = false, range = 64, random = Math.random }) {
    const { body } = ctx;
    const person = limits();
    let state = await ctx.nextState();
    const turn = CIRCLE * wayRound(body.memory, state, last, random);
    const pitch = clamp(state.pitch, height);
    const reaction = person.look_reaction_ms + (random() * 2 - 1) * person.look_reaction_varies_ms;
    let found = null, seen_for = 0, turned = 0, { yaw } = state;
    const looking = keepViewing(body, range);
    try {
        await body.lookRound({
            turn, pitch, speed: person.look_speed, varies: person.look_speed_varies_percent / 100, drift: person.look_height_drift,
            speed_up: person.look_speed_up_ms / 1000, slow_down: person.look_slow_down_ms / 1000,
        });
        for (let i = 0; i < SLOWEST; i++) {
            state = await ctx.nextState();
            turned += Math.abs(wrap(state.yaw - yaw));
            ({ yaw } = state);
            found = await notice(state) ?? found;
            ctx.check();
            if (found && (all ? turned >= CIRCLE - ENDS : seen_for >= reaction - TICK_MS / 2)) break;
            if (found) seen_for += TICK_MS;
            if (state.aimed) break;
        }
    } finally {
        looking.stop();
    }
    if (!found) { // what came into view last may not have been told yet
        await body.view(range);
        found = await notice(await ctx.nextState());
        ctx.check();
    }
    if (found?.point) await body.aimAt(found.point);
    else if (found) await body.aimAlong(found.yaw, found.pitch);
    ctx.check();
    return found;
}

/**
 * Looks around for things.
 * @param {Object} what
 * @param {function(string, number[]): (Object|null)} [what.block] - gets the name and place of each block seen, and gives {point, ...} for
 *   one that is wanted.
 * @param {function(Object): (Object|null)} [what.entity] - the same for each entity.
 * @param {Object} how - as for lookAround, without notice.
 * @returns {Promise<Object[]>} what block and entity gave, the nearest first. It turns to that one.
 */
export async function lookFor(ctx, { block, entity }, { range = 64, ...how }) {
    const { memory } = ctx.body;
    const found = new Map(); // where an entity was seen last counts
    const take = (key, thing) => { if (thing) found.set(key, thing); };
    const onSeen = ({ types, cells, entities }) => {
        if (block) for (let i = 0; i < cells.length; i += 4) {
            const at = [cells[i + 1], cells[i + 2], cells[i + 3]];
            take(at.join(), block(types[cells[i]].name, at));
        }
        if (entity) for (const one of entities ?? []) take(one.id, entity(one));
    };
    let nearest = [];
    const notice = (state) => {
        const away = ({ point }) => Math.hypot(point.x - state.x, point.y - state.eye, point.z - state.z);
        nearest = [...found.values()].filter(thing => away(thing) <= range).sort((a, b) => away(a) - away(b));
        return nearest[0] ?? null;
    };
    memory.on('seen', onSeen);
    try {
        await lookAround(ctx, { ...how, range, notice });
    } finally {
        memory.off('seen', onSeen);
    }
    return nearest;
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

/** Looks over the whole view again and again. What the mod tells by itself while the head turns would miss small things. */
function keepViewing(body, range) {
    let on = true;
    (async () => {
        while (on) {
            await body.view(range);
            await new Promise(resolve => { setImmediate(resolve); }); // the head and the owner come before the next look
        }
    })().catch(() => {}); // the state says why, when the client is gone
    return { stop: () => { on = false; } };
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
