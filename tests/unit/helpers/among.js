import { afterEach, beforeEach, mock } from 'node:test';
import { TASKS } from '../../../src/body/skills/index.js';
import { SimWorld } from './sim_body.js';
import { SimFight } from './sim_fight.js';

// Skills among simulated creatures, with a clock that goes on 50 ms a tick.

export const SWORD = [{ slot: 0, name: 'iron_sword', count: 1 }];
export const BOW = [...SWORD, { slot: 1, name: 'bow', count: 1 }, { slot: 9, name: 'arrow', count: 20 }];
export const at = (type, x, z, more) => ({ type, x, z, ...more });

// the same numbers every time
function seeded(seed = 7) {
    return () => (seed = seed * 16807 % 2147483647) / 2147483647;
}

/** To be called once in a test file. */
export function mockTime() {
    beforeEach(() => {
        mock.timers.enable({ apis: ['Date'], now: 1.7e12 });
        mock.method(Math, 'random', seeded());
    });
    afterEach(() => { mock.timers.reset(); mock.restoreAll(); });
}

/**
 * Does something among creatures, and gives {body, log, failed}.
 * @param {Object} [options] - known: the ground all around was seen before. after: for how many states to go on with control when it is
 *   done, as while a model thinks. cut: the driver ends it after so many states.
 */
export async function among(mobs, act, { items = SWORD, health, world = new SimWorld(), start = {}, on_tick, states = 2400, known = false, after = 0, cut = Infinity, seed = 3 } = {}) {
    const body = new SimFight(world, start, { items, mobs, health, random: seeded(seed), clock: () => mock.timers.tick(50) });
    body.on_tick = on_tick;
    if (known) {
        const types = [], cells = [];
        for (let x = -45; x <= 45; x++) for (let z = -45; z <= 45; z++) for (let y = 60; y <= 68; y++) cells.push(types.push(world.kind(x, y, z).seen) - 1, x, y, z);
        body.memory.learn({ world: 'sim', dimension: 'overworld', types, cells });
        body._look = () => {}; // which takes most of the time
    }
    await body.takeControl();
    const log = [];
    let failed = false, left = states, gone = 0;
    const ctx = {
        body,
        check() {},
        log: text => { log.push(text); },
        fail: text => { log.push(text); failed = true; },
        nextState: () => {
            if (gone++ >= cut) return Promise.reject(new Error('cut'));
            return left-- < 0 ? Promise.reject(new Error(`still at it after ${states} states`)) : body.nextState();
        },
    };
    for (let i = 0; i < 5; i++) await body.nextState(); // what is in view was seen before anything is asked for
    try {
        const result = await Promise.resolve().then(() => act(ctx)).catch(error => { if (error.message !== 'cut') throw error; });
        await body.hold([]); // as TaskRunner does
        const strikes = body.strikes;
        for (let i = 0; i < after; i++) await body.nextState();
        return { body, result, log: log.join(' '), failed, strikes };
    } finally {
        body.stop();
    }
}

export const task = (name, params) => (ctx) => TASKS[name].run(ctx, { min_health: 6, ...params });
export const attack = (entity_type, num = 1, more) => task('attack', { target: { entity_type }, num, ...more });
