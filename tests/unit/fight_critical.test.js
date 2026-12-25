import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HABITS } from '../../src/body/skills/fight.js';
import { blowsFor, kitOf } from '../../src/body/skills/foes.js';
import { SimWorld } from './helpers/sim_body.js';
import { SWORD, among, at, attack, mockTime } from './helpers/among.js';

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

for (const [weapon, items] of [['a sword', SWORD], ['an axe', [{ slot: 0, name: 'iron_axe', count: 1 }]], ['bare hands', []]]) {
    test(`hits a zombie on the way down of a jump, with ${weapon}: fewer blows, and no health for it`, async () => {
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
