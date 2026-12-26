import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { HABITS } from '../../src/body/skills/fight.js';
import { facts } from '../../src/body/skills/danger.js';
import { TASKS } from '../../src/body/skills/index.js';
import { blowsFor, kitOf } from '../../src/body/skills/foes.js';
import { SimWorld } from './helpers/sim_body.js';
import { SWORD, among, at, attack, mockTime, task } from './helpers/among.js';

mockTime();

/** A fight, and how often it jumped. */
async function fight(kind, options = {}, mobs = [at(kind, 1, 10)]) {
    let jumps = 0, was = false;
    const { body, log, failed } = await among(mobs, attack(kind), { known: true, ...options, on_tick: sim => {
        const jumps_now = sim.keys.includes('jump');
        if (jumps_now && !was) jumps++;
        was = jumps_now;
    } });
    return { body, log, failed, jumps, criticals: body.criticals ?? 0 };
}

for (const [weapon, items] of [['a sword', SWORD], ['an axe', [{ slot: 0, name: 'iron_axe', count: 1 }]]]) {
    test(`hits a zombie on the way down of a jump, with ${weapon}: sooner, and no health for it`, async () => {
        const with_them = await fight('zombie', { items });
        HABITS.criticals = false;
        const without = await fight('zombie', { items }).finally(() => { HABITS.criticals = true; });
        assert.equal(with_them.failed, false, with_them.log);
        assert.ok(with_them.criticals >= 1);
        assert.equal(without.criticals, 0);
        assert.ok(with_them.body.strikes < without.body.strikes, `${with_them.body.strikes} blows and ${without.body.strikes}`);
        assert.ok(with_them.body.ticks < without.body.ticks);
        assert.equal(with_them.body.health, 20);
    });
}

test('with bare hands it does not jump, and walks: they hit again before the enemy is down', async () => {
    let ran = 0;
    const { body, log, failed, jumps } = await fight('zombie', { items: [] }, [at('zombie', 0.5, 4)]);
    assert.equal(failed, false, log);
    assert.equal(jumps, 0);
    assert.equal(body.health, 20);
    await among([at('zombie', 0.5, 4)], attack('zombie'), { items: [], known: true, on_tick: own => { if (own.strikes && own.keys.includes('sprint')) ran++; } });
    assert.ok(ran < 10, `ran for ${ran} ticks`);
});

test('does not jump under a low ceiling, beside a drop, for a creeper or a spider', async () => {
    const low = new SimWorld();
    low.fill(-15, 66, -15, 15, 66, 15, 'stone');
    const ledge = new SimWorld((x) => x < 0 || x > 2 ? 40 : 63); // three blocks wide
    for (const [name, result] of [['ceiling', await fight('zombie', { world: low })], ['drop', await fight('zombie', { world: ledge })], ['creeper', await fight('creeper')], ['spider', await fight('spider')]]) {
        assert.equal(result.failed, false, `${name}: ${result.log}`);
        assert.equal(result.jumps, 0, name);
    }
});

test('does not jump with another enemy at hand', async () => {
    const { criticals, body } = await fight('zombie', {}, [at('zombie', 1, 10), at('zombie', 1.8, 10.2)]);
    assert.ok(body.health > 14, `health ${body.health}`);
    assert.ok(criticals <= 2);
});

test('how many blows an enemy takes: with its armour, the enchantments, and critical ones', () => {
    const sword = { name: 'iron_sword' };
    assert.deepEqual(blowsFor(sword, { type: 'zombie' }), { plain: 4, critical: 3 });
    assert.deepEqual(blowsFor(sword, { type: 'creeper' }), { plain: 4, critical: 3 });
    assert.deepEqual(blowsFor(undefined, { type: 'spider' }), { plain: 16, critical: 11 });
    assert.deepEqual(blowsFor(sword, { type: 'zombie', wears: ['iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots'] }), { plain: 8, critical: 5 });
    assert.deepEqual(blowsFor({ ...sword, enchants: { smite: 5 } }, { type: 'zombie' }), { plain: 2, critical: 1 });
    assert.deepEqual(blowsFor({ ...sword, enchants: { smite: 5 } }, { type: 'creeper' }), { plain: 4, critical: 3 });
    assert.equal(blowsFor(sword, { type: 'something_new' }), null);
});

test('the best weapon is another with enchantments, for whom they are', () => {
    const items = [{ slot: 0, name: 'diamond_sword' }, { slot: 1, name: 'iron_sword', enchants: { smite: 4 } }];
    assert.equal(kitOf(items, 0).melee.slot, 0);
    assert.equal(kitOf(items, 0, { type: 'zombie' }).melee.slot, 1);
    assert.equal(kitOf(items, 0, { type: 'spider' }).melee.slot, 0);
});

test('a crossbow is loaded on a slow server too', async () => {
    const items = [...SWORD, { slot: 1, name: 'crossbow', count: 1 }, { slot: 9, name: 'arrow', count: 20 }];
    for (const loads of [25, 29, 40]) {
        const { body, log, failed } = await among([at('cow', 1, 14)], task('shoot', { target: { entity_type: 'cow' } }), { items, known: true, on_tick: sim => { sim.loads = loads; } });
        assert.equal(failed, false, `${loads}: ${log}`);
        assert.equal(body.unasked, 0);
    }
});

test('asked to keep away after a blow from behind, it does not stand until the next', async () => {
    const act = async (ctx) => {
        while (!ctx.body.hurt.count) await ctx.nextState();
        await TASKS.keepAway.run(ctx, { seconds: 8 });
    };
    const { body } = await among([at('zombie', 0.5, -3)], act, { known: true });
    assert.equal(body.hurt.count, 1);
});

test('backs off from a creeper that hisses also when a fence blocks the line to it', async () => {
    for (const [x, z] of [[-2, 7], [0, 6], [2, 8], [1, 9], [-1, 6.5], [3, 7]]) {
        const world = new SimWorld();
        world.fill(-30, 64, 5, 30, 64, 5, 'oak_fence');
        let sim;
        await among([at('creeper', x, z)], attack('creeper'), { world, known: true, states: 400, on_tick: body => {
            sim = body;
            if (body.mobs?.[0]) body.mobs[0].z = Math.max(body.mobs[0].z, 5.9); // it does not get over the fence either
        } }).catch(error => { if (!/still at it/.test(error.message)) throw error; });
        assert.equal(sim.health, 20, `a creeper from ${x} ${z}`);
    }
});

test('of one who hit some time ago it is told how long', () => {
    const body = new EventEmitter();
    const steve = (z) => ({ id: 1, type: 'player', player: 'Steve', living: true, seen_at: Date.now(), x: 0, y: 64, z });
    body.memory = { entity: () => steve(5), entities: [steve(5)] };
    const state = { x: 0, y: 64, z: 0, health: 14, food: 20, hurt: { count: 1, by: 1, kind: 'player', ago: 160 } };
    assert.match(facts(body, state, { items: [], selected: 0 }), /player Steve .*hit you 8 seconds ago/);
});
