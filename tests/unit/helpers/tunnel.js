import { travel } from '../../../src/body/skills/travel.js';
import { TUNNELS, rockOf } from '../../client/lib/tunnels.js';
import { SimBody, SimWorld } from './sim_body.js';

export const GROUND = 64;

/** Limits of the hands that stay the same when the owner tunes human_limits.json. */
export const HANDS = {
    person: { presses_per_second: 7, shortest_press_ms: 100, shortest_pause_ms: 50, unevenness_ms: 25, late_keys_percent: 5 },
    race: { presses_per_second: 7, shortest_press_ms: 100, shortest_pause_ms: 50, unevenness_ms: 0, late_keys_percent: 0 },
};

export function dig(rooms) {
    const world = new SimWorld();
    const [x1, y1, z1, x2, y2, z2] = rockOf(rooms);
    world.fill(x1, GROUND + y1, z1, x2, GROUND + y2, z2, 'stone');
    for (const [rx1, rx2, rz1, rz2, high] of rooms) world.fill(rx1, GROUND, rz1, rx2, GROUND + high - 1, rz2, 'air');
    return world;
}

/** Numbers between 0 and 1 that are the same every time. */
export function chance(seed) {
    return () => {
        seed = seed * 16807 % 2147483647;
        return seed / 2147483647;
    };
}

/**
 * Goes through a tunnel with a book, or without.
 * @returns {{reason, trace, body, asked, book}} asked: for each tick, what was asked of the body in it
 */
export async function go(tunnel, { book, start, memory, world, to, on_tick, before, states = 1500 } = {}) {
    const { rooms, to: end } = typeof tunnel === 'string' ? TUNNELS[tunnel] : tunnel;
    const body = new SimBody(world ?? dig(rooms), start);
    if (memory) body.memory = memory;
    before?.(body);
    const asked = [];
    for (const name of ['hold', 'aimAt', 'aimAlong']) {
        const act = body[name].bind(body);
        body[name] = (...args) => {
            (asked[body.trace.length] ??= []).push([name, ...args]);
            return act(...args);
        };
    }
    await body.takeControl();
    let left = states;
    const ctx = { body, book, check() {}, log() {}, fail() {}, waited: 0, nextState() {
        return left-- < 0 ? Promise.reject(new Error('too long')) : body.nextState();
    } };
    body.on_tick = on_tick && (sim => on_tick(sim, ctx));
    const [x, y, z] = to ?? end;
    let reason;
    try {
        ({ reason } = await travel(ctx, () => ({ x: x + 0.5, y: GROUND + y, z: z + 0.5, radius: 0.6 })));
    } catch (error) {
        reason = error.message;
    } finally {
        body.stop();
    }
    return { reason, trace: body.trace, body, asked, book };
}

export const seconds = (trace) => trace.length / 20;
/** How long it took between two planes along z, in ticks. */
export function between(trace, z1, z2) {
    return trace.findIndex(s => s.z >= z2) - trace.findIndex(s => s.z >= z1);
}
/** Each press of a key: {from, ticks}. */
export function presses(trace, key = 'jump') {
    const list = [];
    trace.forEach((state, t) => {
        if (!state.keys.split(',').includes(key)) return;
        if (list.at(-1)?.from + list.at(-1)?.ticks === t) list.at(-1).ticks++;
        else list.push({ from: t, ticks: 1 });
    });
    return list;
}
