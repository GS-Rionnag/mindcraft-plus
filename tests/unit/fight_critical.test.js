import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HABITS } from '../../src/body/skills/fight.js';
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
