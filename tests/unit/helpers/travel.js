import assert from 'node:assert/strict';
import { travel } from '../../../src/body/skills/travel.js';
import { TaskRunner } from '../../../src/body/task_runner.js';
import { SimBody } from './sim_body.js';

// What the tests of the walk share.

// The walker thinks for some milliseconds a state. On a busy machine it got little done in those, and then took other ways
// than the ones a test is about. So here time goes by with what it does: as on the PC, about 80 places to a millisecond
let clock = 0;
performance.now = () => clock += 0.2;

/** Goes somewhere in a simulated world, and gives {reason, end, trace, body}. */
export async function go(world, [x, y, z], { radius = 0.6, start, states = 1200, on_tick, before } = {}) {
    const body = new SimBody(world, start);
    before?.(body);
    body.on_tick = on_tick;
    await body.takeControl();
    let left = states;
    const ctx = {
        body,
        check() {},
        nextState() {
            if (left-- < 0) return Promise.reject(new Error(`still going after ${states} states, at ${JSON.stringify(body.player.pos)}`));
            return body.nextState();
        },
    };
    try {
        const { reason, water } = await travel(ctx, () => ({ x: x + 0.5, y, z: z + 0.5, radius }));
        return { reason, water, end: body.state, trace: body.trace, body };
    } finally {
        body.stop();
    }
}

/** The longest time without moving between the first step and the last, in ticks. */
export function longestHalt(trace) {
    const moving = trace.map(({ moved }) => moved > 0.03);
    let longest = 0, now = 0;
    for (let i = moving.indexOf(true); i <= moving.lastIndexOf(true); i++) {
        now = moving[i] ? 0 : now + 1;
        longest = Math.max(longest, now);
    }
    return longest;
}

export const near = ({ end, reason }, [x, y, z]) => {
    assert.equal(reason, null);
    assert.ok(Math.hypot(end.x - x - 0.5, end.z - z - 0.5) < 1 && Math.abs(end.y - y) < 0.6, `ended at ${end.x.toFixed(2)} ${end.y.toFixed(2)} ${end.z.toFixed(2)}`);
};

/** Lets it be for a while after the walk, as when nobody asks for anything more. */
export function wait(body, states) {
    for (let i = 0; i < states; i++) body.tick();
}

export const least = (trace) => Math.min(...trace.map(({ air }) => air));

/** Runs tasks on a body in a world, and gives {runner, body}. */
export async function withRunner(world, start, tasks, fn) {
    const body = new SimBody(world, start);
    const runner = new TaskRunner(body, tasks);
    try {
        await fn({ runner, body });
    } finally {
        body.stop();
    }
}

/** What it saw before the water and the roof over it were there. */
export function oldAir(body) {
    const types = [], cells = [];
    for (let x = -8; x <= 8; x++) for (let y = 55; y <= 63; y++) for (let z = -4; z <= 14; z++) cells.push(types.push({ name: 'air' }) - 1, x, y, z);
    body.memory.learn({ world: 'sim', dimension: 'overworld', types, cells });
}

/** Teaches it everything there is around the way. */
export function learnAll(memory, world, [x1, y1, z1], [x2, y2, z2]) {
    const types = [], cells = [];
    for (let x = x1; x <= x2; x++) for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) cells.push(types.push(world.kind(x, y, z).seen) - 1, x, y, z);
    memory.learn({ world: 'sim', dimension: 'overworld', types, cells });
}

/** How far it fell at most, from what it last stood on. */
export function deepestFall(trace) {
    let from = trace[0].y, most = 0;
    for (const { y, on_ground, climbing, in_water } of trace) {
        if (on_ground || climbing || in_water) from = y;
        most = Math.max(most, from - y);
    }
    return most;
}
