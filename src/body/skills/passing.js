import { person } from '../practice/limits.js';
import { hitPart } from './hit_part.js';
import { distance, flatDistance, inMemory, yawTo } from './look.js';

// What is done on the way past something, beside a walk that goes on.

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const FAR = 18; // blocks
const FRESH_MS = 500; // creatures in view are reported five times a second
const TURN_STATES = 7; // which a small turn of the head takes
const GLANCE_STATES = 20; // the longest a glance takes
const BEGINS = [16, 36]; // degrees from the way at which it comes to mind to look. Anywhere between, another each time
const BESIDE = 70; // degrees from the way. Nobody looks after a thing for longer
const ARRIVED = 3; // degrees
const NO_TURN = 4; // degrees. Less is no movement of the head but a twitch
const ON_SCREEN = 35; // degrees the head can turn with the way still on the screen
const STARES = 20; // degrees kept from an enderman's face, which makes it attack

/** Whether a turn from the way by this many degrees would lead over the face of an enderman. */
function meetsStare(memory, state, way, turn) {
    return memory.entities.some(({ type, seen_at, ...at }) => {
        if (type !== 'enderman' || Date.now() - seen_at > 5000 || distance(at, state) > 64) return false;
        const its = wrap(yawTo(state, at) - way);
        return its > Math.min(turn, 0) - STARES && its < Math.max(turn, 0) + STARES;
    });
}

/**
 * How far the head turns for a glance. To see what something is it only has to be on the screen, so the crosshair does not
 * go to it: what is far to the side is brought comfortably onto the screen, and what is on it already gets a small turn or none.
 * @param {number} aside - degrees from the way to the thing.
 * @param {Object} hands - the person of human_limits.json.
 * @param {function(): number} random - from 0 to 1.
 * @returns {number} degrees from the way.
 */
export function glanceTurn(aside, hands, random) {
    const screen = hands.glance_on_screen + (random() * 2 - 1) * hands.glance_on_screen_varies;
    const small = random() * 100 < hands.glance_none_percent ? 0 : (0.5 + 0.5 * random()) * hands.glance_small_turn_percent / 100;
    const turn = Math.max(Math.abs(aside) - screen, Math.abs(aside) * small);
    return turn < NO_TURN ? 0 : Math.sign(aside) * turn;
}

/** Why now is no time to look at a thing, or null when it is. */
function notNow(ctx, state, thing, { way, aside, begins, turn, states }) {
    const { eyes, body } = ctx;
    if (thing.entity && Date.now() - thing.entity.seen_at > FRESH_MS) return { why: 'it was out of view' };
    if (distance(thing.point, state) > FAR) return { why: 'it was too far away' };
    if (thing.entity?.type === 'enderman') return { why: 'one does not look at an enderman' };
    if (Math.abs(aside) < begins) return { why: 'it was right ahead' };
    if (Math.abs(aside) > BESIDE) return { why: 'it was too far to the side' };
    if (!turn) return null;
    if ((Math.abs(turn) <= ON_SCREEN ? eyes.glance : eyes.spare) < states * 50) return { why: eyes.why || 'the way was busy', refused: true };
    if (meetsStare(body.memory, state, way, turn)) return { why: 'an enderman was there', refused: true };
    return null;
}

/** Turns the head a little to the side, once, for as long as a glance takes. */
async function glance(ctx, state, yaw, rest) {
    const { body, limbs } = ctx;
    limbs.borrow();
    try {
        await body.aimAlong(yaw, state.pitch, 'glance');
        for (let states = 0, on = 0; states < GLANCE_STATES && on < rest; states++) {
            state = await ctx.nextState();
            if (state.waiting_for) return false;
            if (on || Math.abs(wrap(yaw - state.yaw)) < ARRIVED) on++;
        }
        return true;
    } finally {
        limbs.giveBack();
    }
}

/** Job beside a walk: one glance at something on the way past it, at a moment when the walk can spare the eyes. */
export async function lookInPassing(ctx, target, random = Math.random) {
    const { body, eyes } = ctx;
    const result = { begun: 0, finished: 0, refused: 0, why: 'it was not in view' };
    ctx.run.looks = result;
    const hands = person();
    const begins = BEGINS[0] + (BEGINS[1] - BEGINS[0]) * random();
    const rest = Math.round((hands.glance_shortest_ms + (hands.glance_longest_ms - hands.glance_shortest_ms) * random()) / 50);
    const seed = [random(), random(), random()]; // one mind for the whole way, or it would change with every state
    let before = null, name = null;
    try {
        for (;;) {
            const state = await ctx.nextState();
            const moved = before ? { x: state.x - before.x, z: state.z - before.z } : { x: 0, z: 0 };
            before = state;
            if (state.waiting_for || eyes.lent || Math.hypot(moved.x, moved.z) < 0.15) continue;
            const thing = inMemory(body.memory, target, state, FAR + 10);
            if (!thing) continue;
            ({ name } = thing);
            const way = eyes.glance > 0 ? eyes.way : yawTo({ x: 0, z: 0 }, moved);
            const states = TURN_STATES + rest;
            // where it is in the middle of the glance
            const then = { x: state.x + moved.x * (states - rest / 2), z: state.z + moved.z * (states - rest / 2) };
            const aside = wrap(yawTo(then, thing.point) - way);
            const picks = [...seed];
            const turn = glanceTurn(aside, hands, () => picks.shift());
            const no = notNow(ctx, state, thing, { way, aside, begins, turn, states });
            if (no) {
                // the last reason before it was past, and that the walk was in the way counts for more than where the thing was
                const ahead = (thing.point.x - state.x) * moved.x + (thing.point.z - state.z) * moved.z > 0;
                if (no.refused || ahead && !result.refused) result.why = no.why;
                if (no.refused) result.refused++;
                continue;
            }
            ctx.resumeWith({ watch: undefined });
            Object.assign(result, { turn, yaw: turn ? way + turn : undefined });
            if (turn) result.begun++;
            if (!turn || await glance(ctx, state, way + turn, rest)) result.finished++;
            return;
        }
    } finally {
        if (result.begun) ctx.log(`You glanced at ${name} on the way.`);
        else if (result.finished) ctx.log(`You saw ${name} on the way, without turning to it.`);
        else ctx.log(`You did not get to look at ${name ?? 'what you were to look at'} on the way: ${result.why}.`);
    }
}

// whether it hits on its own account is for the owner to decide. These are always hostile, and do not blow up
const MAY_HIT = new Set(['zombie', 'husk', 'drowned', 'zombie_villager']);
// Blocks from it when the view goes over to it, in one flick that ends as it comes into reach: under half a second before the
// click. Until then the eyes stay on the way
const TURN_AT = 6;
const REACH = 2.9;
const PAST = 65; // degrees from the way. Further round it is as good as past
const HIT_STATES = 22;
// Blocks to pass it at. One that is hit straight ahead lands on the way, and hits back when the player comes by: from the side,
// 28 degrees or more off the way, none did
const HIT_ROOM = 3;
const READY = 0.6; // of the weapon when it turns to one. The rest comes on the way

/** Job beside a walk: hits each of these creatures once when it comes past, with the crosshair on it. */
export async function hitInPassing(ctx, ids) {
    const { body, eyes, limbs } = ctx;
    const left = new Map(ids.map(id => [id, 'it did not come near enough']));
    ctx.run.hits = [];
    let before = null;
    eyes.past.push(...ids.map(id => ({ id, room: HIT_ROOM })));
    try {
        while (left.size) {
            const state = await ctx.nextState();
            const moved = before ? { x: state.x - before.x, z: state.z - before.z } : { x: 0, z: 0 };
            before = state;
            if (state.waiting_for || eyes.lent || Math.hypot(moved.x, moved.z) < 0.15) continue;
            const near = [...left.keys()].map(id => body.memory.entity(id)).filter(entity => entity && Date.now() - entity.seen_at < FRESH_MS)
                .map(entity => ({ ...entity, away: flatDistance(entity, state) })).sort((a, b) => a.away - b.away);
            for (const entity of near) {
                if (!MAY_HIT.has(entity.type)) {
                    ctx.log(`You do not hit ${entity.type} (entity ${entity.id}): only zombies, husks and drowned.`);
                    left.delete(entity.id);
                    continue;
                }
                if (entity.away > TURN_AT) break;
                const way = eyes.spare > 0 ? eyes.way : yawTo({ x: 0, z: 0 }, moved);
                if (Math.abs(wrap(yawTo(state, entity) - way)) > PAST - 15) continue;
                // it comes towards the player, but it need not
                const takes = Math.max(entity.away - REACH, 0) / Math.hypot(moved.x, moved.z) * 50 + 150;
                if (eyes.spare < takes) left.set(entity.id, eyes.why || 'the way was busy');
                else if (state.charge < READY) left.set(entity.id, 'your weapon was not ready');
                else if (meetsStare(body.memory, state, way, wrap(yawTo(state, entity) - way))) left.set(entity.id, 'an enderman was there');
                else {
                    // a click asked for before a stop must never come after it
                    const others = [...left.keys()].filter(id => id !== entity.id);
                    ctx.resumeWith({ hit: others.length ? others : undefined });
                    const hit = await strike(ctx, entity.id, state);
                    ctx.run.hits.push({ id: entity.id, hit });
                    if (hit) ctx.log(`You hit ${entity.type} (entity ${entity.id}) once on the way.`);
                    else ctx.log(`You turned to ${entity.type} (entity ${entity.id}) on the way but did not get to hit it.`);
                    left.delete(entity.id);
                    before = null;
                    break;
                }
            }
        }
    } finally {
        limbs.giveBack();
        eyes.past = eyes.past.filter(({ id }) => !ids.includes(id));
        for (const [id, why] of left) ctx.log(`You did not hit entity ${id} on the way: ${why}.`);
    }
}

/** One flick to the middle of a creature's body, and a click on the way. The view goes straight back then, or when it is past. @returns {Promise<boolean>} whether it clicked. */
async function strike(ctx, id, { strikes, x, z }) {
    const { body, limbs, eyes } = ctx;
    limbs.borrow();
    try {
        await body.aimAtCreature(id, { strike: true, part: hitPart(person()) });
        let before = { x, z };
        for (let states = 0; states < HIT_STATES; states++) {
            const state = await ctx.nextState();
            if (state.strikes > strikes) return true;
            if (state.waiting_for) return false;
            const entity = body.memory.entity(id);
            if (!entity || Date.now() - entity.seen_at > FRESH_MS) return false;
            const way = eyes.spare > 0 ? eyes.way : yawTo(before, state);
            if (flatDistance(before, state) > 0.1 && Math.abs(wrap(yawTo(state, entity) - way)) > PAST) return false;
            before = state;
        }
        return false;
    } finally {
        limbs.giveBack();
    }
}

const ROUND_ROOM = 4; // blocks. A husk bites from 1.9 and comes closer meanwhile, and a creeper goes off within 3

/** Job beside a walk: has it go round these creatures, where there is room, until each is behind. */
export async function roundInPassing(ctx, ids) {
    const { body, eyes } = ctx;
    const left = new Map(ids.map(id => [id, { nearest: Infinity }]));
    const mine = ids.map(id => ({ id, room: ROUND_ROOM }));
    const tell = ({ name, nearest }, id) => ctx.log(nearest < Infinity ? `You passed ${name} (entity ${id}) at ${nearest.toFixed(1)} blocks.` : `You did not see entity ${id} on the way.`);
    let before = null;
    eyes.past.push(...mine);
    try {
        while (left.size) {
            const state = await ctx.nextState();
            const moved = before ? { x: state.x - before.x, z: state.z - before.z } : { x: 0, z: 0 };
            before = state;
            for (const [id, who] of left) {
                const entity = body.memory.entity(id);
                if (!entity || Date.now() - entity.seen_at > FRESH_MS) continue;
                const away = flatDistance(entity, state);
                if (away < FAR) Object.assign(who, { name: entity.type, nearest: Math.min(who.nearest, away) });
                const behind = (entity.x - state.x) * moved.x + (entity.z - state.z) * moved.z < 0;
                if (!behind || away < ROUND_ROOM || who.nearest === Infinity) continue;
                left.delete(id);
                tell(who, id);
                ctx.resumeWith({ round: left.size ? [...left.keys()] : undefined });
            }
        }
    } finally {
        eyes.past = eyes.past.filter(one => !mine.includes(one));
        for (const [id, who] of left) tell(who, id);
    }
}

/** What to do beside a walk, by its params. */
export function inPassing({ watch, hit, round }) {
    if (!watch && !hit?.length && !round?.length) return null;
    return (ctx) => Promise.all([watch && lookInPassing(ctx, watch), hit?.length && hitInPassing(ctx, hit), round?.length && roundInPassing(ctx, round)]);
}
