import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { ClientModes, Reflexes } from '../../src/body/reflexes.js';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { cave, roofed } from './helpers/flooded.js';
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
async function among(mobs, fn, { modes = {}, items = SWORD, health, world = new SimWorld(), start = {} } = {}) {
    const body = new SimFight(world, start, { items, mobs, health, random: seeded(3), clock: () => mock.timers.tick(50) });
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
    const state = { ...body.state, hurt: undefined, on_ground: true };
    const name = (changes, ...rest) => reflexes.react({ ...state, ...changes }, ...rest)?.name;
    assert.equal(name({}), undefined);
    assert.equal(name({ in_lava: true, on_fire: true }), 'lava');
    assert.equal(name({ on_fire: true }), undefined, 'nothing to put it out with');
    assert.match(reflexes.note(), /on fire, and there is no water near/);
    reflexes.items = [{ slot: 1, name: 'water_bucket' }];
    reflexes.rest = {};
    assert.equal(name({ on_fire: true }), 'fire');
    assert.equal(name({ on_fire: true, on_ground: false }), undefined, 'not in the middle of a jump');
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
    assert.equal(due(180), 'air');
    reflexes._notice({ ...body.state, in_water: true, air: 30 });
    reflexes._notice({ ...body.state, in_water: true, air: 34 });
    assert.equal(reflexes.react({ ...body.state, in_water: true, air: 34 }), null, 'it breathes');
    assert.equal(reflexes.react({ ...body.state, in_water: true, air: 20 }, 0, false, new Set(['air'])), null, 'the walker finds its way to air itself');
}));

test('a player who hits it is told of also in a task that nobody drives', () => among([at('player', 0.5, 8)], async ({ body, runner }) => {
    body.on('state', ({ z }) => {
        if (z > 2 && !body.hurt.count) body._hurt(1, body.mobs[0]);
    });
    assert.match((await runner.run('goTo', goal(25))).message, /The player Steve hit you\./);
}));

test('out of lava it swims to one shore, and does not sink back when it bobs up', async () => {
    for (const [x, z] of [[-1.5, 8], [0.5, 8], [1.5, 7], [-2.5, 8.5], [0.5, 7.5]]) {
        const world = new SimWorld();
        world.fill(-3, 62, 6, 3, 63, 9, 'lava');
        await among([], async ({ body, runner }) => {
            let pushed = false, hot = 0;
            body.on_tick = ({ player }) => {
                if (!pushed && player.pos.z > 1.5) [pushed, player.pos.x, player.pos.y, player.pos.z] = [true, x, 63, z];
                body.in_lava = player.isInLava;
                hot += body.in_lava;
            };
            const { message } = await runner.run('goTo', { target: { block_loc: [12, 64, 20] }, closeness: 2 }, me);
            assert.match(message, /You fell into lava and got out/);
            assert.ok(pushed && hot < 45, `${hot} ticks in it from ${x} ${z}`);
        }, { world });
    }
});

test('under a lid with one hole it comes up through that in time', async () => {
    const world = new SimWorld();
    world.fill(-4, 63, 4, 4, 71, 12, 'glass');
    world.fill(-3, 64, 5, 3, 70, 11, 'water');
    world.fill(3, 71, 11, 3, 71, 11, 'air');
    await among([], async ({ body, runner }) => {
        let least = 300;
        body.on('state', ({ air }) => { least = Math.min(least, air); });
        body.air = 200;
        const wait = { run: async (ctx) => { for (let i = 0; i < 400; i++) await ctx.nextState(); } };
        runner.tasks = { ...TASKS, wait };
        const { message } = await runner.run('wait', {}, me);
        assert.match(message, /came up to breathe/);
        assert.ok(least > 0 && body.health === 20, `air ${least}, health ${body.health}`);
    }, { world, start: { x: 0.5, y: 64, z: 8, pitch: 20 } });
});

test('a lid that came since it saw the water open costs it a few hearts, and not its life', async () => {
    const world = new SimWorld();
    world.fill(-4, 63, 4, 4, 70, 12, 'glass');
    world.fill(-3, 64, 5, 3, 70, 11, 'water');
    for (const yaw of [0, 90, 180]) {
        await among([], async ({ body, runner }) => {
            const [name, dimension] = JSON.parse(body.memory.place_name);
            const cells = [-3, -2, -1, 0, 1, 2, 3].flatMap(x => [5, 6, 7, 8, 9, 10, 11].flatMap(z => [64, 65, 66, 67, 68, 69, 70, 71, 72].flatMap(y => [y > 70 ? 1 : 0, x, y, z])));
            body.memory.learn({ world: name, dimension, types: [{ name: 'water', liquid: true }, { name: 'air' }], cells });
            world.fill(-4, 71, 4, 4, 71, 12, 'glass');
            world.fill(3, 71, 11, 3, 71, 11, 'air');
            runner.tasks = { ...TASKS, wait: { run: async (ctx) => { for (let i = 0; i < 500; i++) await ctx.nextState(); } } };
            const { message } = await runner.run('wait', {}, me);
            assert.match(message, /came up to breathe/);
            assert.ok(body.health >= 14, `health ${body.health}`);
        }, { world, items: [], start: { x: 0.5, y: 64, z: 8.5, yaw, pitch: 20 } });
        world.fill(-4, 71, 4, 4, 71, 12, 'air');
    }
});

test('what the reflexes do in random flooded caves: a walk through them drowns no more than without', async () => {
    let clock = 0;
    mock.method(performance, 'now', () => clock += 0.2);
    for (const [make, seeds] of [[cave, [25]], [roofed, [9]]]) for (const seed of seeds) {
        const { world, start, goal } = make(seed);
        await among([], async ({ body, runner }) => {
            let least = 20;
            body.on('state', ({ health }) => { least = Math.min(least, health); });
            await runner.run('goTo', { target: { block_loc: goal }, closeness: 1 }, me);
            for (let i = 0; i < 200 && body.has_control; i++) await body.nextState(); // the driver thinks
            assert.equal(least, 20, `${make.name} ${seed}`);
        }, { world, start, items: [] });
    }
});

/** Burns as in the game: for 8 seconds after it was in flames. */
function burning(body, for_ticks = 0) {
    let burns = for_ticks;
    body.on_tick = () => {
        const { x, y, z } = body.player.pos;
        const flames = [-0.29, 0.29].some(dx => [-0.29, 0.29].some(dz => body.world.kind(...[x + dx, y + 0.01, z + dz].map(Math.floor)).seen.name === 'fire'));
        if (flames) burns = 160;
        body.on_fire = burns-- > 0;
        if (flames && body.ticks % 10 === 0) body.hurt = { count: body.hurt.count + 1, kind: 'inFire' };
        body.in_flames = (body.in_flames ?? 0) + flames;
    };
}
const wait = { run: async (ctx) => { for (let i = 0; i < 160; i++) await ctx.nextState(); } };

test('out of flames it steps to the side that is safe, wherever it looks', async () => {
    for (const pitch of [0, 25, 50]) for (const edge of ['lava', 'air']) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const world = new SimWorld();
        const side = [2 * dx, 2 * dz]; // a pool or a pit two blocks from the middle
        world.fill(side[0] - 1 + dx, 45, side[1] - 1 + dz, side[0] + 1 + dx, 63, side[1] + 1 + dz, edge);
        world.fill(-1, 64, -1, 1, 64, 1, 'fire');
        await among([], async ({ body, runner }) => {
            burning(body);
            runner.tasks = { wait };
            const { message } = await runner.run('wait', {}, me);
            const { x, y, z } = body.player.pos;
            const what = `${edge} at ${dx} ${dz}, pitch ${pitch}: ${message}, at ${x.toFixed(1)} ${y.toFixed(1)} ${z.toFixed(1)}`;
            assert.match(message, /stepped out of it/, what);
            assert.ok(y === 64 && body.in_flames < 70, `${what}, ${body.in_flames} ticks in it`);
        }, { world, start: { x: 0.5, y: 64, z: 0.5, yaw: 40, pitch }, items: [] });
    }
});

test('with flames on all sides it steps out of them first, and then puts itself out in water', async () => {
    for (const yaw of [0, 90, 180, 270]) {
        const world = new SimWorld();
        world.fill(5, 63, 3, 7, 63, 5, 'water');
        world.fill(-1, 64, -1, 2, 64, 2, 'fire');
        await among([], async ({ body, runner }) => {
            burning(body);
            const seen = [], cells = [];
            for (let x = -8; x <= 9; x++) for (let z = -8; z <= 8; z++) for (let y = 62; y <= 66; y++) cells.push(seen.push(world.kind(x, y, z).seen) - 1, x, y, z);
            const [name, dimension] = JSON.parse(body.memory.place_name);
            body.memory.learn({ world: name, dimension, types: seen, cells });
            runner.tasks = { ...TASKS, wait: { run: async (ctx) => { for (let i = 0; i < 200; i++) await ctx.nextState(); } } };
            const { message } = await runner.run('wait', {}, me);
            assert.match(message, /put it out in water/);
            assert.ok(body.in_flames < 25, `${body.in_flames} ticks in the flames`);
        }, { world, items: [], start: { x: 0.5, y: 64, z: 0.5, yaw } });
    }
});

test('burning it still jumps over gaps, and tells once that it knows no water', async () => {
    const world = new SimWorld(() => 40);
    for (const z of [-3, 5, 13]) world.fill(-1, 60, z, 1, 63, z + 4, 'stone');
    await among([], async ({ body, runner }) => {
        burning(body, 200);
        const { status, message } = await runner.run('goTo', goal(16), me);
        assert.equal(status, 'done', message);
        assert.equal(message.match(/no water near/g).length, 1);
    }, { world, start: { x: 0.5, y: 64, z: -1.5 }, items: [] });
});

test('a player it was told to fight is no news, nor is a blow at the owner or one of long ago', () => among([at('player', 0.5, 6)], async ({ body, runner, reflexes }) => {
    await body.nextState();
    const hit = () => reflexes._notice({ ...body.state, hurt: { count: (reflexes.hurts ?? 0) + 1, kind: 'player', by: 100 } });
    hit();
    assert.equal(reflexes.note(), null, 'the owner played');
    await runner.run('goTo', goal(1), me);
    hit();
    assert.equal(reflexes.note(true), null);
    assert.equal(reflexes.note(), null, 'and it is not kept for later');
    hit();
    mock.timers.tick(6000);
    assert.equal(reflexes.note(), null);
    hit();
    assert.match(reflexes.note(), /hit you/);
}));

test('against a bank that is too high it does not say it got out of the lava', async () => {
    const world = new SimWorld();
    world.fill(-3, 64, 5, 3, 64, 11, 'stone');
    world.fill(-2, 62, 6, 2, 63, 10, 'lava');
    world.fill(-2, 64, 6, 2, 64, 10, 'air');
    await among([], async ({ body, reflexes }) => {
        // it hops: out of the lava for a while, but never on the ground
        let i = 0;
        const ctx = { body, nextState: async () => ({ ...await body.nextState(), on_ground: false, in_water: false, in_lava: i++ % 24 < 10 }) };
        await body.takeControl();
        assert.match((await reflexes._leaveLava(ctx)).text, /cannot get out/);
    }, { world, start: { x: 0.5, y: 63, z: 8 } });
});

test('after a reflex the skill has its view again and asks for its keys anew, and one watcher does for all tasks', () => among([], async ({ body, runner, reflexes }) => {
    let once = true;
    const held = [];
    reflexes.react = (state) => {
        if (!once || state.z < 3) return null;
        once = false;
        return { level: 5, name: 'test', run: async (ctx) => {
            await ctx.body.aimAlong(90, 0);
            for (let i = 0; i < 12; i++) await ctx.nextState();
            return {};
        } };
    };
    const hold = body.hold.bind(body);
    body.hold = (keys, ...rest) => {
        held.push([keys.join(), Math.abs(body.yaw)]);
        return hold(keys, ...rest);
    };
    const { status } = await runner.run('goTo', goal(12), me);
    assert.equal(status, 'done');
    const sideways = held.filter(([keys, yaw]) => /^forward(,sprint)?$/.test(keys) && yaw > 45);
    assert.deepEqual(sideways, [], 'it does not walk on while it looks elsewhere');
    const watchers = () => body.listenerCount('state');
    await runner.run('keepAway', { seconds: 1 }, me);
    const before = watchers();
    for (let i = 0; i < 5; i++) await runner.run('keepAway', { seconds: 1 }, me);
    assert.equal(watchers(), before);
}));

test('two minds have one switch, each with its own log', () => {
    const sight = new ClientModes(), see_all = new ClientModes(undefined, sight);
    see_all.setOn('self_preservation', false);
    assert.equal(sight.isOn('self_preservation'), false);
    see_all.behavior_log = 'what see-all showed';
    assert.equal(sight.flushBehaviorLog(), '');
});

test('the modes as the commands and the web page use them', () => {
    const modes = new ClientModes({ hunting: true });
    assert.equal(modes.isOn('self_preservation'), true);
    assert.equal(modes.exists('hunting'), false);
    assert.equal(modes.exists('self_defense'), false, 'that is for the model to say');
    modes.setOn('self_preservation', false);
    assert.match(modes.getDocs(), /self_preservation\(OFF\)/);
    assert.deepEqual(modes.getList().map(({ name }) => name), ['self_preservation']);
});
