import { distance, flatDistance, inMemory, yawTo } from './look.js';

// What is done on the way past something, beside a walk that goes on.

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const LOOK_MS = 1000; // the longest a look takes
const STATES = LOOK_MS / 50;
const REST = 6; // states on the thing, and it was looked at
const ON_IT = 5; // degrees
const FAR = 18; // blocks
const FRESH_MS = 500; // creatures in view are reported five times a second
const TAKES = 14; // states until the view has been on it
// the angle from the way at which it is then. A smaller one needs no turn of the head, and a wider one costs speed and has
// the way out of the picture
const ASIDE = [30, 48];
const CLOSE = 1.5; // blocks from the line. What passes closer goes by faster than the view can turn
const BESIDE = 75; // degrees from the way. Nobody looks after a thing for longer
const LAG = 3.6; // states the view is behind something that goes past, by AimCurve.java. It aims that much ahead
const STARES = 20; // degrees kept from an enderman's face, which makes it attack

/** How far the view is off a point, as {yaw, pitch}. */
function offBy(state, point) {
    const pitch = Math.atan2(state.eye - point.y, flatDistance(point, state)) * 180 / Math.PI;
    return { yaw: wrap(yawTo(state, point) - state.yaw), pitch: pitch - state.pitch };
}

/** Whether a turn from the way to a point would lead over the face of an enderman. */
function meetsStare(memory, state, way, point) {
    const turn = wrap(yawTo(state, point) - way);
    return memory.entities.some(({ type, seen_at, ...at }) => {
        if (type !== 'enderman' || Date.now() - seen_at > 5000 || distance(at, state) > 64) return false;
        const its = wrap(yawTo(state, at) - way);
        return its > Math.min(turn, 0) - STARES && its < Math.max(turn, 0) + STARES;
    });
}

/** Why now is no time to look at a thing, or null when it is. */
function notNow(ctx, state, thing, moved) {
    const { eyes, body } = ctx;
    if (thing.entity && Date.now() - thing.entity.seen_at > FRESH_MS) return { why: 'it was out of view' };
    if (distance(thing.point, state) > FAR) return { why: 'it was too far away' };
    if (thing.entity?.type === 'enderman') return { why: 'one does not look at an enderman' };
    const then = { x: state.x + moved.x * TAKES, z: state.z + moved.z * TAKES };
    const way = eyes.spare > 0 ? eyes.way : yawTo({ x: 0, z: 0 }, moved);
    const aside = Math.abs(wrap(yawTo(then, thing.point) - way));
    if (flatDistance(thing.point, state) * Math.abs(Math.sin(wrap(yawTo(state, thing.point) - way) * Math.PI / 180)) < CLOSE) return { why: 'it was right beside the way' };
    if (aside < ASIDE[0]) return { why: 'it was right ahead' };
    if (aside > ASIDE[1]) return { why: 'it was too far to the side' };
    if (eyes.spare < LOOK_MS) return { why: eyes.why || 'the way was busy', refused: true };
    if (meetsStare(body.memory, state, way, thing.point)) return { why: 'an enderman was there', refused: true };
    return null;
}

/** Turns to a thing and stays on it for a moment. Once begun it is finished, or it would look like a twitch. */
async function look(ctx, target, thing, state, moved) {
    const { body, limbs } = ctx;
    limbs.borrow();
    let aimed = null, on = 0;
    try {
        for (let states = 0; states < STATES && on < REST; states++) {
            const { point } = thing;
            const ahead = { x: point.x - moved.x * LAG, y: point.y, z: point.z - moved.z * LAG };
            if (!aimed || distance(aimed, ahead) > 0.15) {
                aimed = ahead;
                await body.aimAt(ahead);
            }
            const next = await ctx.nextState();
            if (next.waiting_for) return false;
            moved = { x: next.x - state.x, z: next.z - state.z };
            state = next;
            thing = inMemory(body.memory, target, state, FAR + 10) ?? thing;
            const { yaw, pitch } = offBy(state, thing.point);
            on = Math.hypot(yaw, pitch) < ON_IT ? on + 1 : 0;
            if (Math.abs(wrap(yawTo(state, thing.point) - yawTo({ x: 0, z: 0 }, moved))) > BESIDE) break;
        }
        return on >= REST;
    } finally {
        limbs.giveBack();
    }
}

/** Job beside a walk: one look at something on the way past it, at a moment when the walk can spare the eyes. */
export async function lookInPassing(ctx, target) {
    const { body, eyes } = ctx;
    const result = { begun: 0, finished: 0, refused: 0, why: 'it was not in view' };
    ctx.run.looks = result;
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
            const no = notNow(ctx, state, thing, moved);
            if (no) {
                // the last reason before it was past, and that the walk was in the way counts for more than where the thing was
                const ahead = (thing.point.x - state.x) * moved.x + (thing.point.z - state.z) * moved.z > 0;
                if (no.refused || ahead && !result.refused) result.why = no.why;
                if (no.refused) result.refused++;
                continue;
            }
            result.begun++;
            ctx.resumeWith({ watch: undefined });
            if (await look(ctx, target, thing, state, moved)) result.finished++;
            return;
        }
    } finally {
        if (result.begun) ctx.log(`You looked at ${name} on the way.`);
        else ctx.log(`You did not get to look at ${name ?? 'what you were to look at'} on the way: ${result.why}.`);
    }
}

// whether it hits on its own account is for the owner to decide. These are always hostile, and do not blow up
const MAY_HIT = new Set(['zombie', 'husk', 'drowned', 'zombie_villager']);
const TURN_AT = 7; // blocks from it when the view goes over to it
const REACH = 2.9;
const PAST = 65; // degrees from the way. Further round it is as good as past
const HIT_STATES = 22;
const READY = 0.6; // of the weapon when it turns to one. The rest comes on the way

/** Job beside a walk: hits each of these creatures once when it comes past, with the crosshair on it. */
export async function hitInPassing(ctx, ids) {
    const { body, eyes, limbs } = ctx;
    const left = new Map(ids.map(id => [id, 'it did not come near enough']));
    ctx.run.hits = [];
    let before = null;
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
                else if (meetsStare(body.memory, state, way, entity)) left.set(entity.id, 'an enderman was there');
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
        for (const [id, why] of left) ctx.log(`You did not hit entity ${id} on the way: ${why}.`);
    }
}

/** Keeps the view on a creature until the click came, or it is past. @returns {Promise<boolean>} whether it clicked. */
async function strike(ctx, id, { strikes, x, z }) {
    const { body, limbs, eyes } = ctx;
    limbs.borrow();
    try {
        await body.aimAtCreature(id, true);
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

/** What to do beside a walk, by its params. */
export function inPassing({ watch, hit }) {
    if (!watch && !hit?.length) return null;
    return (ctx) => Promise.all([watch && lookInPassing(ctx, watch), hit?.length && hitInPassing(ctx, hit)]);
}
