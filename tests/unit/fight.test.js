import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { TASKS } from '../../src/body/skills/index.js';
import { Approach, facts } from '../../src/body/skills/danger.js';
import { getAway } from '../../src/body/skills/evade.js';
import { Fight } from '../../src/body/skills/fight.js';
import { isLit, isShooter, isThreat, kitOf, spared, toSpare } from '../../src/body/skills/foes.js';
import { KEY_TICKS } from '../../src/body/human.js';
import { step, wayOut } from '../../src/body/skills/footwork.js';
import { ClientAgent } from '../../src/body/client_agent.js';
import { SimWorld } from './helpers/sim_body.js';
import { BOW, SWORD, among, at, attack, mockTime, task } from './helpers/among.js';

mockTime();
const zombie = { target: { entity_type: 'zombie' } };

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
    const { body, log, failed } = await among([at('zombie', 1, 10), at('zombie', -3, 11), at('zombie', 4, 9)], attack('zombie', 3, { min_health: 10 }), { items: [] });
    assert.equal(failed, true);
    assert.match(log, /because your health was down to \d, and your limit is 10\. You backed off\./);
    assert.match(log, /Enemies in view: .*zombie \(entity \d+\) \d+ blocks away.* You have \d+ of 20 health, .*bare hands/);
    assert.ok(body.health > 0);
});

test('at what health a fight ends is for the model to say', async () => {
    const early = await among([at('zombie', 1, 10), at('zombie', -3, 11), at('zombie', 4, 9)], attack('zombie', 3, { min_health: 17 }), { items: [] });
    assert.match(early.log, /your limit is 17/);
    assert.ok(early.body.health >= 11, `health ${early.body.health}`);
    const last = await among([at('zombie', 1, 10)], attack('zombie', 1, { min_health: 0 }), { health: 5 });
    assert.match(last.log, /You killed 1 zombie/, 'to the last, when that was asked');
    const none = await among([at('zombie', 1, 10)], attack('zombie'), { health: 5 });
    assert.equal(none.body.strikes, 0, 'below the limit it does not begin');
});

test('hit once and be done', async () => {
    const { body, log, failed } = await among([at('zombie', 1, 10)], task('hitOnce', zombie));
    assert.equal(failed, false, log);
    assert.equal(body.strikes, 1);
    assert.match(log, /You hit the zombie once\. Enemies in view: zombie/);
    assert.deepEqual(body.keys, []);
});

test('it shoots when told to, and only then', async () => {
    const shot = await among([at('zombie', 1, 24)], task('shoot', zombie), { items: BOW });
    assert.equal(shot.failed, false, shot.log);
    assert.equal(shot.body.shots, 3);
    assert.equal(shot.body.strikes, 0);
    const hit = await among([at('zombie', 1, 14)], attack('zombie'), { items: BOW });
    assert.equal(hit.body.shots, 0);
    assert.equal(hit.failed, false, hit.log);
});

test('a crossbow never goes off before it is known who stands in the way', async () => {
    const items = [{ slot: 0, name: 'iron_sword', count: 1 }, { slot: 1, name: 'crossbow', count: 1 }, { slot: 9, name: 'arrow', count: 20 }];
    const { body, log, failed } = await among([at('zombie', 1, 26)], (ctx) => {
        ctx.body.late = true;
        return task('shoot', { ...zombie, when_near: 'fight' })(ctx);
    }, { items });
    assert.equal(body.unasked, 0, 'bolts that left unasked');
    assert.ok(body.shots >= 2, `${body.shots} shots`);
    assert.equal(failed, false, log);
    assert.match(log, /You killed 1 zombie/);
});

test('one that comes too near to shoot: the model has said what then', async () => {
    const left = await among([at('zombie', 1, 7)], task('shoot', zombie), { items: BOW });
    assert.match(left.log, /came too near to shoot\. You/);
    assert.equal(left.body.strikes, 0);
    const fought = await among([at('zombie', 1, 7)], task('shoot', { ...zombie, when_near: 'fight' }), { items: BOW });
    assert.match(fought.log, /You killed 1 zombie/);
    assert.ok(fought.body.strikes > 0);
    assert.match((await among([at('zombie', 1, 12)], task('shoot', zombie))).log, /no bow or crossbow in your hotbar, or no arrows/);
});

test('behind the shield no arrow hurts', async () => {
    const items = [...SWORD, { slot: 40, name: 'shield', count: 1 }];
    const { body, log } = await among([at('skeleton', 1, 12)], task('raiseShield', { seconds: 10 }), { items });
    assert.match(log, /You held your shield up and were not hurt/);
    assert.equal(body.health, 20);
    assert.deepEqual(body.keys, []);
    assert.match((await among([at('skeleton', 1, 12)], task('raiseShield', {}))).log, /You have no shield/);
});

test('it keeps away from a zombie, and flees from several', async () => {
    const kept = await among([at('zombie', 1, 7)], task('keepAway', { ...zombie, distance: 5, seconds: 8 }));
    assert.equal(kept.failed, false, kept.log);
    assert.equal(kept.body.health, 20);
    assert.equal(kept.body.strikes, 0);
    const fled = await among([at('zombie', 1, 6), at('zombie', -2, 6)], task('flee', {}));
    assert.equal(fled.failed, false, fled.log);
    assert.match(fled.log, /You ran \d+ blocks and got away/);
    assert.ok(fled.body.health >= 17, `health ${fled.body.health}`);
    assert.match((await among([], task('flee', {}))).log, /not seen anything to flee from/);
});

test('the facts have what one sees: fire, armour, and how worn the sword is', () => {
    const body = new EventEmitter();
    body.memory = { entity: () => undefined, entities: [{ id: 1, type: 'zombie', living: true, enemy: true, seen_at: Date.now(), x: 0, y: 64, z: 5, burning: true, holds: 'iron_shovel', wears: ['iron_helmet', 'iron_boots'] }] };
    const text = facts(body, { x: 0, y: 64, z: 0, health: 14, food: 20 }, { items: [{ slot: 0, name: 'stone_sword', count: 1, uses: 131, uses_left: 90 }], selected: 0 });
    assert.equal(text, 'Enemies in view: zombie (entity 1) 5 blocks away, burning, holds iron_shovel, wears iron_helmet and iron_boots, takes 5 blows when unhurt, 3 if all are critical. You have 14 of 20 health, 20 of 20 hunger, stone_sword (90 of 131 uses left).');
});

test('who comes nearer by itself is told from who is walked up to', () => {
    const body = new EventEmitter();
    const zombie_at = (z, seen_at) => ({ id: 1, living: true, seen_at, x: 0, z });
    body.memory = { entities: [zombie_at(10, 1000)] };
    const approach = new Approach(body);
    body.emit('state', { x: 0, z: 0 });
    assert.equal(approach.comes(1), undefined);
    body.memory.entities = [zombie_at(10, 1500)];
    body.emit('state', { x: 0, z: 3 });
    assert.equal(approach.comes(1), false);
    body.memory.entities = [zombie_at(9, 2000)];
    body.emit('state', { x: 0, z: 3 });
    assert.equal(approach.comes(1), true);
});

test('the hands are no faster than a person\'s', async () => {
    const { body } = await among([at('zombie', 1, 10), at('zombie', -3, 11), at('creeper', 4, 9)], async (ctx) => {
        ctx.body.changes = [];
        const { hold } = ctx.body;
        ctx.body.hold = function(keys, ...more) {
            this.changes.push({ tick: this.ticks, pressed: keys.filter(key => !this.keys.includes(key)) });
            return hold.call(this, keys, ...more);
        };
        await attack('zombie', 2)(ctx);
    });
    const presses = body.changes.filter(({ pressed }) => pressed.length);
    assert.ok(presses.length > 10);
    const gaps = presses.slice(1).map(({ tick }, i) => tick - presses[i].tick);
    assert.ok(Math.min(...gaps) >= KEY_TICKS, `${Math.min(...gaps)}`);
    assert.equal(isLit({ swelling: 0.1 }), false, 'nobody sees that at once');
    assert.equal(isLit({ swelling: 0.2 }), true);
    assert.equal(isLit({}), false);
});

test('nothing but what attacks is hit, also right beside it', async () => {
    const { body } = await among([at('zombie', 0.5, 9), at('wolf', 1.5, 5), at('villager', -0.6, 5), at('player', 2.5, 6)], attack('zombie'));
    assert.deepEqual([...new Set(body.hits.map(({ type }) => type))], ['zombie']);
});

test('those with a name, a master or a lead are not attacked by their kind', async () => {
    const { body, log, failed } = await among([at('zombie', 0.5, 9, { name_tag: 'Bob', speed: 0, damage: 0 })], attack('zombie'));
    assert.equal(failed, true);
    assert.equal(body.strikes, 0);
    assert.match(log, /left alone: entity 100 is one to leave alone/);
});

test('one with a name that hits it in a fight is told of and not hit back, unless it was asked for', async () => {
    const both = () => [at('zombie', 0.5, 9), at('zombie', 1.5, 5, { name_tag: 'Bob' })];
    for (const seed of [1, 2, 3]) {
        const { body, log } = await among(both(), attack('zombie'), { seed });
        assert.ok(body.health < 20, 'Bob did hit it');
        assert.deepEqual([...new Set(body.hits.map(({ id }) => id))], [100], log);
        assert.match(log, /entity 101\).*hit you/);
        const asked = await among(both(), task('attack', { target: { entity_id: 101 } }), { seed });
        assert.ok(asked.body.hits.some(({ id }) => id === 101), asked.log);
    }
});

test('one that is spared does not hide another of its kind that shows a moment later', async () => {
    const bob = at('zombie', 1.5, 5, { name_tag: 'Bob', speed: 0, damage: 0 });
    const { body, log, failed } = await among([bob, at('zombie', 0, -30, { speed: 0 })], attack('zombie'), {
        on_tick: (own) => { if (own.ticks === 9) Object.assign(own.mobs[1], { x: -1, z: 8, speed: 0.1165 }); },
    });
    assert.equal(failed, false, log);
    assert.deepEqual([...new Set(body.hits.map(({ id }) => id))], [101]);
});

test('with a creeper that follows it does not walk backwards for ever', async () => {
    let furthest = 0;
    const { log, failed } = await among([at('zombie', 4, 11), at('creeper', 5, 8)], attack('zombie'), {
        on_tick: ({ player: { pos } }) => { furthest = Math.max(furthest, Math.hypot(pos.x - 0.5, pos.z - 0.5)); },
    });
    assert.equal(failed, false, log);
    assert.ok(furthest < 16, `${furthest} blocks`);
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
    assert.deepEqual(toSpare([{ id: 1, living: true }, { id: 2, living: true }, { id: 3, living: true }, { id: 4 }], 1, [{ id: 2 }]), [3]);
});

test('it does not stand and wait for a zombie while a skeleton shoots, also one that it is to leave alone', () => {
    const zombie = { id: 1, type: 'zombie', living: true, enemy: true, fresh: true, away: 9 }, skeleton = { ...zombie, id: 2, type: 'skeleton', holds: 'bow' };
    const waits = (...others) => Fight.prototype._comes.call({ all: [zombie, ...others], threats: [zombie], came: { id: 1, at: 0 }, states: 1, body: Object.assign(new EventEmitter(), { memory: { entities: [] } }) }, zombie);
    assert.equal(waits(), true);
    assert.equal(waits({ ...skeleton, id: 3, type: 'cow', enemy: false }), true);
    assert.equal(waits(skeleton), false);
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
    assert.equal(named(['attack Steve.'], 'Steve'), true);
    assert.equal(named(['attack Steve'], '.Steve'), false);
    assert.equal(named(['attack Ste-ve'], 'Ste-ve'), true);
    assert.equal(named(['attack \u0412\u0430\u0441\u044f'], '\u0412\u0430\u0441\u044f'), true);
    assert.equal(named(['hello'], '§§'), false);
    // a no in it, or in a line since
    for (const line of ["don't hit Steve", 'dont attack Steve', 'never touch Steve', 'Steve is no enemy', 'do not fight Steve', 'leave Steve alone', 'Steve nicht angreifen', 'stop hitting Steve', 'he isn’t bad, Steve']) assert.equal(named([line], 'Steve'), false, line);
    assert.equal(named(['attack Steve', "don't hit him"], 'Steve'), false);
    assert.equal(named(['attack Steve', '!stop'], 'Steve'), false);
    assert.equal(named(["don't hit Steve", 'now attack Steve'], 'Steve'), true);
    assert.equal(named(["don't worry, attack Steve, I want him gone"], 'Steve'), true);
});

test('to name somebody is not to ask for an attack on them', () => {
    const asks = (line, who = 'Steve') => ClientAgent.prototype.ownerNamed.call({ owner_wrote: [line] }, who);
    for (const [line, who] of [
        ['could you go hit steve for me'], ['steve is attacking me help'], ['ok now fight steve'], ['kill steve with the sword and take his stuff'], ['steve killed me go get him'],
        ['please get rid of that steve guy'], ['take steve down'], ['take out steve'], ['steve is annoying can you take him out'], ['finish steve off'], ['go finish off steve'],
        ['1v1 steve'], ['go 1 v 1 with steve'], ['pvp steve'], ['have a duel with steve'], ['box with steve for a bit'], ['go spar with steve'], ['steve shot me with a bow shoot back'],
        ['punch steve once'], ['beat steve up'], ['go hunting steve'], ['stab steve'], ['smack steve in the face'], ['murder steve lol'], ['slay steve'], ['strike steve when he comes'], ['destroy steve'],
        ['attack the villager with the hat', 'villager'], ['hit my pets once so they sit', 'pets'], ['kill bob he is stuck in the wall', 'Bob'], ['attack Hunt', 'Hunt'],
        ['val steve aan, sla hem'], ['greif Steve an'], ['töte Steve'], ['attaque Steve'], ['убей Steve'],
    ]) assert.equal(asks(line, who), true, line);
    for (const [line, who] of [
        ['go to steve'], ['follow steve and stay close'], ['give steve ten bread'], ['bring the box to steve'], ['put it in the box next to steve'], ['steve is my friend'], ['where is steve'],
        ['take the wood out of the chest and give it to steve'], ['take steve out to the village'], ['get rid of the dirt and go to steve'], ['finish the wall then go to steve'],
        ['say hi to steve'], ['steve has a white shirt'], ['wait for steve at the beach'],
        ['trade with the villager then come back', 'villager'], ['buy bread from the villagers', 'villagers'], ['look after my pets', 'pets'], ['feed the pet', 'pet'], ['go and see bob', 'Bob'],
        ['go to Hunt', 'Hunt'], ['go to Kill_er', 'Kill_er'], ['attack him'],
    ]) assert.equal(asks(line, who), false, line);
});
