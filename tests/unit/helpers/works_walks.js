import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { getReady } from '../../../src/body/calm/calm_walk.js';
import { getReady as getWorksReady } from '../../../src/body/works/works.js';
import { travel } from '../../../src/body/skills/travel.js';
import { SimWorld } from './sim_body.js';
import { SimMiner } from './sim_miner.js';

// Whole walks with digging in them, with the threads that think in real time, so the body has to live in real time too.

/** For before(): the first plans of a new thread take long. */
export const ready = () => {
    getReady();
    getWorksReady();
    return sleep(3000);
};

class Miner extends SimMiner {
    _state() {
        return { ...super._state(), world: 'single:sim' };
    }
}

/** Learns all of a piece of world, as who came by there before. */
function knowing(body, [x1, y1, z1], [x2, y2, z2]) {
    const types = [], cells = [];
    for (let x = x1; x <= x2; x++) for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) {
        types.push(body.world.kind(x, y, z).seen);
        cells.push(types.length - 1, x, y, z);
    }
    body.memory.learn({ world: 'sim', dimension: 'overworld', types, cells });
}

export async function going(world, goal, { change = 'dig', knows, each = () => {} } = {}) {
    const body = new Miner(world, {});
    Object.assign(body, { tick_ms: 47, calm: true });
    if (knows) knowing(body, ...knows);
    const jobs = [], walks = [], thoughts = [];
    body.on('works', job => jobs.push(job));
    body.on('calm', walk => walks.push(walk));
    body.on('works_thought', thought => thoughts.push(thought));
    body.on('state', () => each(body));
    await body.takeControl();
    const ctx = { body, check() {}, nextState: () => body.nextState() };
    try {
        const result = await travel(ctx, () => ({ radius: 0.6, ...goal }), { change });
        return { result, body, jobs, walks, thoughts, ticks: body.trace.length };
    } finally {
        body.stop();
    }
}

/** Grass at y 64, and a ridge across it from z 8 on, two thick and uneven, so wide to each side. */
export function ridge({ half = 30, high = (x) => 3 + Math.abs(x * 5 % 3), thick = 2 } = {}) {
    const world = new SimWorld();
    for (let x = -half; x <= half; x++) {
        world.fill(x, 64, 8, x, 63 + high(x), 7 + thick, 'dirt');
        world.fill(x, 63 + high(x), 8, x, 63 + high(x), 7 + thick, 'grass_block');
    }
    return world;
}
export const BEHIND = { x: 0.5, y: 64, z: 18.5 }, ALL = [[-40, 61, -40], [40, 72, 45]];

export const arrived = ({ result, body }, { x, y, z } = BEHIND) => {
    assert.equal(result.reason, null);
    assert.ok(Math.hypot(body.state.x - x, body.state.y - y, body.state.z - z) < 1.2, JSON.stringify(body.state));
};
