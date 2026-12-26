import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { ClientModes, Reflexes } from '../../src/body/reflexes.js';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { SimWorld } from './helpers/sim_body.js';
import { SimFight } from './helpers/sim_fight.js';

// time to think goes by with what is done and not with how busy the machine is, as in travel.test.js
let clock = 0;
performance.now = () => clock += 0.2;

const SWORD = [{ slot: 0, name: 'iron_sword', count: 1 }];
const at = (type, x, z, more) => ({ type, x, z, ...more });
const ROW = [-1.4, 0, 1.4, 2.8].map(x => at('zombie', x, 9)); // too many to slip past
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

/** Walks on with a choice made as soon as it walks. */
async function walks({ body, runner }, choice, to = 25) {
    const task = runner.run('goTo', goal(to), me);
    while (!body.has_control) await body.nextState();
    if (choice) assert.equal(runner.choose(choice, me), true);
    return task;
}

test('nobody has chosen: it walks on, whatever hits it, and neither fights nor runs', () => among(ROW, async (t) => {
    const { status, message } = await walks(t, null);
    assert.equal(status, 'done', message);
    assert.equal(t.body.strikes, 0);
    assert.ok(t.body.health < 20, 'it was hit');
    assert.equal(message.includes('zombie'), false);
}));

test('kill: the walk waits for the fight, and then arrives', () => among([at('zombie', 0.5, 12)], async (t) => {
    const { status, message } = await walks(t, { do: 'kill', leave: 6 });
    assert.equal(status, 'done', message);
    assert.match(message, /You killed a zombie on the way\. Your health/);
    assert.ok(t.body.state.z > 23, `z ${t.body.state.z}`);
    assert.deepEqual(t.body.keys, []);
}));

test('away: it gets clear without a blow, and the task ends with that', () => among([at('zombie', 0.5, 12)], async (t) => {
    const { status, message } = await walks(t, { do: 'away' });
    assert.equal(status, 'failed');
    assert.match(message, /You got away from a zombie.*So you broke off goTo/s);
    assert.equal(t.body.strikes, 0);
    assert.equal(t.reflexes.choice, null, 'it is carried out');
}));

test('leave: at that health it gets away, whatever was chosen', async () => {
    for (const choice of ['kill', 'ignore']) {
        await among(ROW, async (t) => {
            const { status, message } = await walks(t, { do: choice, leave: 17 });
            assert.equal(status, 'failed', message);
            assert.match(message, /Your health was down to 17, so you got away from a zombie/, choice);
            if (choice === 'ignore') assert.equal(t.body.strikes, 0);
        }, { items: [] });
    }
});

test('a choice is only about those it names, and never about a player', () => among([at('zombie', 0.5, 6), at('spider', 3, 6), at('player', -2, 6), at('zombie', -4, 7, { name_tag: 'Bob' })], async ({ body, reflexes }) => {
    for (let i = 0; i < 6; i++) await body.nextState();
    const about = (choice) => {
        reflexes.choose(choice);
        return reflexes._covered(body.state).map(({ id }) => id).sort();
    };
    assert.deepEqual(about({ do: 'kill' }), [100, 101]);
    assert.deepEqual(about({ do: 'kill', types: ['zombie'] }), [100], 'Bob is spared');
    assert.deepEqual(about({ do: 'kill', ids: [103] }), [103], 'unless he is meant');
    assert.deepEqual(about({ do: 'kill', ids: [102] }), []);
    assert.throws(() => reflexes.choose({ do: 'hug' }), /none of/);
}));

test('a choice ends with a stop by the owner, and with another driver', () => among([], async ({ body, runner, reflexes }) => {
    const other = { name: 'other' };
    await runner.run('goTo', goal(2), me);
    assert.equal(runner.choose({ do: 'away' }, other), false, 'who does not play has no say');
    runner.choose({ do: 'kill' }, me);
    await runner.run('goTo', goal(3), me);
    assert.equal(reflexes.choice.do, 'kill', 'it holds for the next task');
    await runner.run('goTo', goal(4), other);
    assert.equal(reflexes.choice, null);
    runner.choose({ do: 'kill' }, other);
    runner.stop('input');
    assert.equal(reflexes.choice, null);
    assert.equal(runner.choose({ do: 'kill' }, other), false);
    assert.equal(body.has_control, false);
}));

test('a player who hits it is named, and nothing is done about it', () => among([at('player', 0.5, 8)], async ({ body, runner }) => {
    body.on('state', ({ z }) => {
        if (z > 2 && !body.hurt.count) body._hurt(1, body.mobs[0]);
    });
    const { status, message } = await runner.run('goTo', goal(25), me);
    assert.equal(status, 'done', message);
    assert.equal(message.match(/The player Steve hit you\. You did nothing about it\./g).length, 1);
    assert.equal(body.strikes, 0);
}));

test('a creeper that hisses is left by itself, also when nobody has chosen', () => among([at('creeper', 0.5, 7, { swell: 5 })], async (t) => {
    const { message } = await walks(t, null);
    assert.match(message, /A creeper was about to blow up/);
    assert.ok(t.body.health >= 10, `health ${t.body.health}`);
    assert.equal(t.body.strikes, 0);
}));

test('the owner stops it in the middle of a fight that was chosen', () => among([at('zombie', 0.5, 12)], async (t) => {
    const { body, runner } = t;
    body.on('state', () => { if (body.strikes === 2 && !runner.stopped) runner.stop('input'); });
    const { status, by } = await walks(t, { do: 'kill' });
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

test('a choice holds between two tasks too, and the next task waits for that', () => among([at('zombie', 0.5, 14)], async ({ body, runner }) => {
    const told = [];
    runner.on('reflex', (text, driver) => told.push([text, driver]));
    await runner.run('goTo', goal(2), me);
    runner.choose({ do: 'kill', leave: 4 }, me);
    while (!body.strikes) await body.nextState();
    const { status } = await runner.run('goTo', goal(4), me);
    assert.equal(status, 'done');
    assert.equal(told.length, 1);
    assert.match(told[0][0], /You killed a zombie/);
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
    assert.equal(name({ health: 2, food: 1 }), undefined, 'low health alone is no reflex');
    assert.equal(name({ in_lava: true, gamemode: 'creative' }), undefined);
    modes.setOn('self_preservation', false);
    assert.equal(name({ in_lava: true }), undefined);
}));

test('it goes up for air in time, the earlier the deeper it is', () => among([], async ({ body, reflexes }) => {
    await body.nextState();
    let depth = 2;
    body.memory.get = (x, y, z) => y < 64 + depth ? { liquid: true } : x === 3 || z > 90 ? { top: 1 } : {};
    const due = (air) => {
        const state = { ...body.state, y: 62.5, eye: 64.1, in_water: true };
        reflexes._notice({ ...state, air: air + 1 });
        reflexes._notice({ ...state, air });
        return reflexes.react({ ...state, air })?.name;
    };
    assert.equal(due(200), undefined);
    assert.equal(due(50), 'air');
    depth = 20;
    assert.equal(due(200), 'air');
    reflexes._notice({ ...body.state, in_water: true, air: 30 });
    reflexes._notice({ ...body.state, in_water: true, air: 34 });
    assert.equal(reflexes.react({ ...body.state, in_water: true, air: 34 }), null, 'it breathes');
    const open = reflexes._openWater({ x: 3.5, z: 0.5, eye: 64.1 });
    assert.equal(Math.abs(open.x - 3.5), 1, 'beside the lid over it');
}));

test('the modes as the commands and the web page use them', () => {
    const modes = new ClientModes({ hunting: true });
    assert.equal(modes.isOn('self_preservation'), true);
    assert.equal(modes.exists('hunting'), false);
    assert.equal(modes.exists('self_defense'), false, 'that is for the model to say');
    modes.setOn('self_preservation', false);
    assert.match(modes.getDocs(), /self_preservation\(OFF\)/);
    assert.deepEqual(modes.getList().map(({ name }) => name), ['self_preservation']);
});
