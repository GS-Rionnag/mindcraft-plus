import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { ClientModes, Reflexes } from '../../src/body/reflexes.js';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { SimWorld } from './helpers/sim_body.js';
import { SimFight } from './helpers/sim_fight.js';

const SWORD = [{ slot: 0, name: 'iron_sword', count: 1 }];
const at = (type, x, z, more) => ({ type, x, z, ...more });
const goal = (z) => ({ target: { block_loc: [0, 64, z] }, closeness: 1 });
const me = { name: 'tester' };

function seeded(seed = 7) {
    return () => (seed = seed * 16807 % 2147483647) / 2147483647;
}
beforeEach(() => {
    mock.timers.enable({ apis: ['Date'], now: 1.7e12 });
    mock.method(Math, 'random', seeded());
});
afterEach(() => { mock.timers.reset(); mock.restoreAll(); });

/** A player with reflexes among creatures: gives {body, runner, modes, reflexes} to fn. */
async function among(mobs, fn, { modes = {}, items = SWORD, health } = {}) {
    const body = new SimFight(new SimWorld(), {}, { items, mobs, health, random: seeded(3), clock: () => mock.timers.tick(50) });
    const own = new ClientModes(modes);
    const reflexes = new Reflexes(body, own);
    const runner = new TaskRunner(body, TASKS, reflexes);
    try {
        await fn({ body, runner, modes: own, reflexes });
    } finally {
        body.stop();
    }
}

test('attacked on the way it fights back, and then arrives', () => among([at('zombie', 0.5, 12)], async ({ body, runner }) => {
    const { status, message } = await runner.run('goTo', goal(25), me);
    assert.equal(status, 'done', message);
    assert.match(message, /attacked and killed a zombie/);
    assert.ok(body.state.z > 23, `z ${body.state.z}`);
    assert.deepEqual(body.keys, []);
}));

test('with cowardice it runs and does not hit', () => among([at('zombie', 0.5, 12)], async ({ body, runner }) => {
    const { message } = await runner.run('goTo', goal(25), me);
    assert.match(message, /ran away from a zombie/);
    assert.equal(body.strikes, 0);
}, { modes: { cowardice: true } }));

test('with the modes off it does nothing by itself', () => among([at('zombie', 0.5, 12)], async ({ body, runner }) => {
    const { status } = await runner.run('goTo', goal(25), me);
    assert.equal(status, 'done');
    assert.equal(body.strikes, 0);
}, { modes: { self_defense: false, self_preservation: false } }));

test('a player who hits it is named and never hit back', () => among([at('player', 0.5, 8)], async ({ body, runner }) => {
    body.on('state', ({ z }) => {
        if (z > 5 && !body.hurt.count) body._hurt(1, body.mobs[0]);
    });
    const { status, message } = await runner.run('goTo', goal(25), me);
    assert.equal(status, 'failed');
    assert.match(message, /The player Steve hit you\. You did not hit back/);
    assert.equal(body.strikes, 0);
}));

test('at low health it gets away and the task ends with the reason', () => among([at('zombie', 0.5, 9)], async ({ body, runner }) => {
    const { status, message } = await runner.run('goTo', goal(25), me);
    assert.equal(status, 'failed');
    assert.match(message, /ran away.*So you broke off goTo/s);
    assert.ok(!body.dead);
}, { health: 7 }));

test('the owner stops it in the middle of a reflex', () => among([at('zombie', 0.5, 12)], async ({ body, runner }) => {
    body.on('state', () => { if (body.strikes === 2 && !runner.stopped) runner.stop('input'); });
    const { status, by } = await runner.run('goTo', goal(25), me);
    assert.deepEqual([status, by], ['interrupted', 'owner']);
    assert.equal(body.has_control, false);
    assert.equal(body.strikes, 2);
}, { items: [] }));

test('while the owner plays nothing happens by itself', () => among([at('zombie', 0.5, 5)], async ({ body, runner }) => {
    const took = mock.method(body, 'takeControl');
    for (let i = 0; i < 100; i++) await body.nextState();
    assert.ok(body.health < 20, 'it was hit');
    assert.equal(took.mock.callCount(), 0);
    assert.equal(runner.current, null);
}));

test('between two tasks it defends itself too, and the next task waits for that', () => among([at('zombie', 0.5, 14)], async ({ body, runner }) => {
    const told = [];
    runner.on('reflex', (text, driver) => told.push([text, driver]));
    await runner.run('goTo', goal(2), me);
    while (!body.strikes) await body.nextState();
    const { status } = await runner.run('goTo', goal(4), me);
    assert.equal(status, 'done');
    assert.equal(told.length, 1);
    assert.match(told[0][0], /killed a zombie/);
    assert.equal(told[0][1], me);
}));

test('what matters most comes first', () => among([], async ({ body, reflexes, modes }) => {
    await body.nextState();
    const state = { ...body.state, hurt: undefined };
    const name = (changes, ...rest) => reflexes.react({ ...state, ...changes }, ...rest)?.name;
    assert.equal(name({}), undefined);
    assert.equal(name({ in_lava: true, on_fire: true }), 'lava');
    assert.equal(name({ on_fire: true }), 'fire');
    assert.equal(name({ on_fire: true }, 5), undefined, 'not while it does that');
    assert.equal(name({ food: 5 }), undefined, 'nothing to eat');
    reflexes.food = { slot: 1, name: 'bread' };
    assert.equal(name({ food: 5 }), 'eat');
    assert.equal(name({ food: 16, health: 8 }), 'eat');
    assert.equal(name({ food: 16 }), undefined);
    assert.equal(name({ in_lava: true, gamemode: 'creative' }), undefined);
    modes.setOn('self_preservation', false);
    assert.equal(name({ in_lava: true }), undefined);
}));

test('the modes as the commands and the web page use them', () => {
    const modes = new ClientModes({ self_defense: false, hunting: true });
    assert.equal(modes.isOn('self_defense'), false);
    assert.equal(modes.isOn('self_preservation'), true);
    assert.equal(modes.exists('hunting'), false);
    modes.setOn('cowardice', true);
    assert.match(modes.getDocs(), /cowardice\(ON\)/);
    assert.deepEqual(modes.getList().map(({ name }) => name), ['self_preservation', 'self_defense', 'cowardice']);
});
