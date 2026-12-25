import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { TASKS } from '../../src/body/skills/index.js';
import { getAway } from '../../src/body/skills/fight.js';
import { isShooter, isThreat, kitOf, spared, toSpare } from '../../src/body/skills/foes.js';
import { step, wayOut } from '../../src/body/skills/footwork.js';
import { ClientAgent } from '../../src/body/client_agent.js';
import { SimWorld } from './helpers/sim_body.js';
import { SimFight } from './helpers/sim_fight.js';

const SWORD = [{ slot: 0, name: 'iron_sword', count: 1 }];
const at = (type, x, z, more) => ({ type, x, z, ...more });

// the same numbers every time
function seeded(seed = 7) {
    return () => (seed = seed * 16807 % 2147483647) / 2147483647;
}

beforeEach(() => {
    mock.timers.enable({ apis: ['Date'], now: 1.7e12 });
    mock.method(Math, 'random', seeded());
});
afterEach(() => { mock.timers.reset(); mock.restoreAll(); });

/** Does something among creatures, and gives {body, log, failed}. */
async function among(mobs, act, { items = SWORD, health, world = new SimWorld(), on_tick, states = 2400 } = {}) {
    const body = new SimFight(world, {}, { items, mobs, health, random: seeded(3), clock: () => mock.timers.tick(50) });
    body.on_tick = on_tick;
    await body.takeControl();
    const log = [];
    let failed = false, left = states;
    const ctx = {
        body,
        check() {},
        log: text => { log.push(text); },
        fail: text => { log.push(text); failed = true; },
        nextState: () => left-- < 0 ? Promise.reject(new Error(`still at it after ${states} states`)) : body.nextState(),
    };
    try {
        const result = await act(ctx);
        return { body, result, log: log.join(' '), failed };
    } finally {
        body.stop();
    }
}
const attack = (entity_type, num = 1) => (ctx) => TASKS.attack.run(ctx, { target: { entity_type }, num });

for (const [name, kind, mobs, items, least] of [
    ['a zombie, with a sword', 'zombie', [at('zombie', 1, 10)], SWORD, 17],
    ['a zombie, with bare hands', 'zombie', [at('zombie', 1, 10)], [], 11],
    ['a spider', 'spider', [at('spider', 1, 10)], SWORD, 16],
    ['a skeleton, with a sword', 'skeleton', [at('skeleton', 1, 12)], SWORD, 11],
    ['a creeper, which does not blow up', 'creeper', [at('creeper', 1, 10)], SWORD, 20],
    ['a creeper, with bare hands', 'creeper', [at('creeper', 1, 10)], [], 20],
]) {
    test(`it kills ${name}`, async () => {
        const { body, log, failed } = await among(mobs, attack(kind), { items });
        assert.equal(failed, false, log);
        assert.match(log, new RegExp(`You killed 1 ${kind}`));
        assert.ok(body.health >= least, `health ${body.health}`);
        assert.deepEqual(body.keys, []);
    });
}

test('three zombies at once', async () => {
    const { body, log, failed } = await among([at('zombie', 1, 10), at('zombie', -3, 11), at('zombie', 4, 9)], attack('zombie', 3));
    assert.equal(failed, false, log);
    assert.match(log, /3 zombie/);
    assert.ok(body.health > 6);
});

test('a creeper that was in view, and comes from the side while it fights another, does not get it', async () => {
    for (const [x, z] of [[-6, 7], [-5, 5.5], [5, 5.5], [6, 7]]) {
        const { body } = await among([at('zombie', 1, 10), at('creeper', x, z)], attack('zombie'));
        assert.ok(body.health >= 14, `creeper from ${x} ${z}: health ${body.health}`);
    }
});

test('too many for bare hands: it stops, gets away alive and says so', async () => {
    const { body, log, failed } = await among([at('zombie', 1, 10), at('zombie', -3, 11), at('zombie', 4, 9)], attack('zombie', 3), { items: [] });
    assert.equal(failed, true);
    assert.match(log, /because your health was down to .* and got away/);
    assert.ok(body.health > 0);
});

test('a fight is not begun with low health', async () => {
    const { body, log } = await among([at('zombie', 1, 10)], attack('zombie'), { health: 5 });
    assert.match(log, /too low to start/);
    assert.equal(body.strikes, 0);
});

test('nothing but what attacks is hit, also right beside it', async () => {
    const { body } = await among([at('zombie', 0.5, 9), at('wolf', 1.5, 5), at('villager', -0.6, 5), at('player', 2.5, 6)], attack('zombie'));
    assert.deepEqual([...new Set(body.hits.map(({ type }) => type))], ['zombie']);
});

test('those with a name, a master or a lead are not attacked by their kind', async () => {
    const { body, log, failed } = await among([at('zombie', 0.5, 9, { name_tag: 'Bob', speed: 0, damage: 0 })], attack('zombie'));
    assert.equal(failed, true);
    assert.equal(body.strikes, 0);
    assert.match(log, /left alone: entity 100 has a name/);
});

test('attack does not take a player, by kind or by id', async () => {
    const mobs = [at('player', 0.5, 5)];
    assert.match((await among(mobs, attack('player'))).log, /only when the owner asks/);
    const { body, log } = await among(mobs, async (ctx) => {
        while (!ctx.body.memory.entity(100)) await ctx.nextState();
        await TASKS.attack.run(ctx, { target: { entity_id: 100 } });
    });
    assert.match(log, /is the player Steve/);
    assert.equal(body.strikes, 0);
});

test('when the owner takes over, the fight ends at once', async () => {
    let since = 0;
    await assert.rejects(among([at('zombie', 0.5, 8)], attack('zombie'), {
        items: [],
        on_tick: (body) => {
            if (body.strikes === 2 && !since) {
                since = body.ticks;
                body.has_control = false;
                body.keys = [];
            }
            assert.ok(!since || body.ticks - since < 5 && !body.keys.length, 'it went on');
        },
    }), /The owner has control/);
    assert.ok(since > 0);
});

test('it runs from those behind it', async () => {
    const { result, body } = await among([at('zombie', 0.5, -2), at('zombie', 2, -2)], (ctx) => getAway(ctx, undefined), {
        on_tick: (own) => { if (own.ticks < 3) own.memory.learn({ world: 'sim', dimension: 'overworld', types: [], cells: [], entities: own.mobs.map(mob => own._told(mob)) }); },
    });
    assert.equal(result.away, true);
    assert.ok(body.health > 10, `health ${body.health}`);
});

test('it does not step or run over an edge', () => {
    const world = new SimWorld((x, z) => z < 0 ? 40 : 63);
    const seen = { get: (x, y, z) => world.kind(x, y, z).seen };
    const state = { x: 0.5, y: 64, z: 0.5, yaw: 0, on_ground: true };
    assert.equal(step(seen, state, { x: 0, z: -1 }, { least: 0.6 }), null);
    assert.deepEqual(step(seen, state, { x: 0, z: 1 }).keys, ['forward']);
    const out = wayOut(seen, state, [{ x: 0.5, z: 4 }]);
    assert.ok(Math.abs(out.yaw) <= 112.5, `yaw ${out.yaw}`);
});

test('whom it takes for a threat', () => {
    const enemy = { id: 1, living: true, enemy: true };
    assert.equal(isThreat({ ...enemy, type: 'zombie' }, 10), true);
    assert.equal(isThreat({ ...enemy, type: 'enderman' }, 2), false);
    assert.equal(isThreat({ ...enemy, type: 'enderman', angry: true }, 10), true);
    assert.equal(isThreat({ ...enemy, type: 'spider' }, 10), false);
    assert.equal(isThreat({ ...enemy, type: 'spider' }, 3), true);
    assert.equal(isThreat({ ...enemy, type: 'zombie', name_tag: 'Bob' }, 2), false);
    assert.equal(isThreat({ id: 2, type: 'player', player: 'Steve', living: true }, 2, 2), false, 'a player, also one who hit it');
    assert.equal(isThreat({ id: 3, type: 'iron_golem', living: true }, 2, 3), false);
    assert.equal(spared({ type: 'wolf', tame: true }), 'is a pet');
    assert.equal(isShooter({ type: 'skeleton', holds: 'iron_sword' }), false);
    assert.deepEqual(toSpare([{ id: 1, living: true }, { id: 2, living: true }, { id: 3, living: true }, { id: 4 }], 1, new Set([2])), [3]);
});

test('what it fights with', () => {
    const item = (slot, name, more) => ({ slot, name, count: 1, ...more });
    assert.equal(kitOf([item(0, 'wooden_sword'), item(3, 'diamond_sword'), item(4, 'iron_axe')], 0).melee.slot, 3);
    const packed = kitOf([item(0, 'stone_sword'), item(20, 'diamond_sword')], 0);
    assert.equal(packed.melee.slot, 0);
    assert.equal(packed.better, 'diamond_sword');
    assert.equal(kitOf([item(0, 'dirt', { block: true })], 0).melee.slot, 1, 'an empty hand rather than a block');
    assert.equal(kitOf([item(1, 'bow')], 0).bow, null, 'no arrows');
    assert.equal(kitOf([item(1, 'bow'), item(9, 'arrow')], 0).bow.slot, 1);
    assert.equal(kitOf([item(40, 'shield')], 0).shield, true);
});

test('only what the owner wrote names a player to attack', () => {
    const named = (lines, player) => ClientAgent.prototype.ownerNamed.call({ owner_wrote: lines }, player);
    assert.equal(named(['please hit Steve_1 for me'], 'steve_1'), true);
    assert.equal(named(['please hit Steve_12'], 'steve_1'), false);
    assert.equal(named([], 'Steve'), false);
    assert.equal(named(['hello'], '§§'), false);
});
