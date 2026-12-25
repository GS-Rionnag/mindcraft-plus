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
        }
        return on >= REST;
    } finally {
        limbs.giveBack();
    }
}

/** Job beside a walk: one look at something on the way past it, at a moment when the walk can spare the eyes. */
export async function lookInPassing(ctx, target) {
    const { body } = ctx;
    const result = { begun: 0, finished: 0, refused: 0, why: 'it was not in view' };
    ctx.run.looks = result;
    let before = null, name = null;
    try {
        for (;;) {
            const state = await ctx.nextState();
            const moved = before ? { x: state.x - before.x, z: state.z - before.z } : { x: 0, z: 0 };
            before = state;
            if (state.waiting_for || Math.hypot(moved.x, moved.z) < 0.15) continue;
            const thing = inMemory(body.memory, target, state, FAR + 10);
            if (!thing) continue;
            ({ name } = thing);
            const no = notNow(ctx, state, thing, moved);
            if (no) {
                // that the walk was in the way counts for more than that it was still far off, or behind it by then
                if (no.refused || !result.refused) result.why = no.why;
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
