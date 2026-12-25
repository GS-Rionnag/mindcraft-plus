import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TASKS } from '../../src/body/skills/index.js';
import { facts } from '../../src/body/skills/danger.js';
import { kitOf } from '../../src/body/skills/foes.js';
import { entitiesText } from '../../src/body/skills/look.js';
import { SimWorld } from './helpers/sim_body.js';
import { BOW, SWORD, among, at, attack, mockTime, task } from './helpers/among.js';

// What went wrong in fights once: whom it hit that it should not have, where it died without need, and what it told that was not so.

mockTime();
const zombie = { target: { entity_type: 'zombie' } };
const wild = { tame: false, angry: true, damage: 4, speed: 0.15 }; // a wolf that bites
const types = ({ hits }) => [...new Set(hits.map(({ type }) => type))];
const RIVER = () => {
    const world = new SimWorld();
    world.fill(-40, 63, -4, 40, 63, 4, 'water'); // one deep, nine wide
    return world;
};
const LAKE = () => {
    const world = RIVER();
    world.fill(-40, 61, -4, 40, 62, 4, 'water');
    return world;
};
const ROOM = (x, z) => {
    const world = new SimWorld();
    for (const [x1, z1, x2, z2] of [[-1, -1, x, -1], [-1, z, x, z], [-1, -1, -1, z], [x, -1, x, z]]) world.fill(x1, 64, z1, x2, 67, z2, 'stone');
    return world;
};

// the simulated body has its place under this name, and the real one who is played
const asClient = (body) => new Proxy(body, { get: (own, key) => key === 'player' ? 'Me' : typeof own[key] === 'function' ? own[key].bind(own) : own[key] });

// ---- whom it hits ----

test('a drawn bow is not let go of when one comes too near, with a friend before it', async () => {
    for (const type of ['player', 'wolf']) for (const z of [8, 10, 12]) {
        const { body, log } = await among([at(type, 0.5, 3, { speed: 0 }), at('zombie', 0.5, z)], task('shoot', zombie), { items: BOW });
        assert.match(log, /came too near to shoot/);
        assert.deepEqual(body.loose, [], `${type}, zombie from ${z}`);
        assert.deepEqual(types(body), []);
    }
});

test('nor when what it aims at falls, or whoever drives it ends it', async () => {
    const { body, log } = await among([at('skeleton', 0.5, 20), at('wolf', 0.5, 19, { speed: 0 })], task('shoot', { target: { entity_type: 'skeleton' } }), {
        items: BOW, on_tick: (own) => { if (own.drawn === 30) own.mobs[0].dying = 1; },
    });
    assert.match(log, /died, but not by your hand/);
    assert.deepEqual(body.loose, []);
    const cut = await among([at('zombie', 0.5, 24)], task('shoot', zombie), { items: BOW, cut: 40 });
    assert.deepEqual(cut.body.loose, []);
    const killed = await among([at('zombie', 0.5, 24)], task('shoot', zombie), { items: BOW });
    assert.match(killed.log, /You killed 1 zombie/);
    assert.deepEqual(killed.body.loose, []);
});

test('once a fight has ended no more blows fall', async () => {
    const once = await among([at('zombie', 1, 10)], task('hitOnce', zombie), { after: 200, health: 100 });
    assert.equal(once.body.strikes, 1);
    const wolf = await among([at('wolf', 1, 6)], task('hitOnce', { target: { entity_id: 100 } }), { after: 200 });
    assert.equal(wolf.body.strikes, 1);
    const cut = await among([at('player', 1, 4, { speed: 0.1, health: 100 })], (ctx) => task('attackPlayer', { player_name: 'Steve' })({ ...ctx, body: asClient(ctx.body) }), { cut: 60, after: 200 });
    assert.ok(cut.strikes > 0);
    assert.equal(cut.body.strikes, cut.strikes);
});

test('the sweep does not reach a friend who went out of view beside it', async () => {
    let swept = 0;
    for (let seed = 1; seed <= 8; seed++) {
        const { body, log } = await among([at('zombie', 1, 9), at('zombie', -2, 10), at('zombie', 3, 9), at('player', 1.8, 2, { speed: 0.2, still: false })], attack('zombie', 3), { seed, known: true });
        swept += body.hits.filter(({ type }) => type === 'player').length;
        assert.match(log, /You killed 3 zombie/);
    }
    assert.equal(swept, 0);
});

test('one that is spared and never leaves the enemy does not make it helpless', async () => {
    let friend;
    const { body, log, failed } = await among([at('zombie', 0.5, 9), at('player', 1.2, 8)], attack('zombie'), {
        known: true, on_tick: ({ mobs }) => { friend = mobs.find(({ type }) => type === 'player'); if (mobs[0].type === 'zombie') Object.assign(friend, { x: mobs[0].x + 0.9, z: mobs[0].z + 0.3 }); },
    });
    assert.equal(failed, false, log);
    assert.deepEqual(types(body), ['zombie']);
});

// ---- dying without need ----

test('in a river it does not stay with a creeper until it blows up', async () => {
    for (const seed of [1, 2, 3]) {
        const { body, log } = await among([at('creeper', 1, 10)], attack('creeper'), { world: RIVER(), start: { y: 63 }, known: true, seed });
        assert.ok(body.health >= 14, `health ${body.health}: ${log}`);
        const unseen = await among([at('creeper', seed - 1, 8)], attack('creeper'), { world: RIVER(), start: { y: 63 }, seed });
        assert.ok(unseen.body.health >= 11, `on a river it knows nothing of, health ${unseen.body.health}: ${unseen.log}`);
        assert.doesNotMatch(unseen.log, /got away/);
        const both = await among([at('zombie', -2, 10), at('creeper', 4, 11)], attack('zombie'), { world: RIVER(), start: { y: 63 }, known: true, seed });
        assert.ok(both.body.health >= 10, `with a zombie, health ${both.body.health}: ${both.log}`);
    }
});

test('it fights and gets away in water too, shallow and deep', async () => {
    for (const [name, world, y] of [['river', RIVER, 63], ['lake', LAKE, 62.6]]) {
        const start = { y };
        const fled = await among([at('zombie', 1, 6), at('zombie', -2, 6)], task('flee', {}), { world: world(), start, known: true });
        assert.match(fled.log, /You ran \d+ blocks and got away/, name);
        const kept = await among([at('zombie', 1, 6)], task('keepAway', { seconds: 6 }), { world: world(), start, known: true });
        assert.match(kept.log, /You kept away/, name);
        const backed = await among([at('zombie', 1, 6), at('zombie', -2, 7), at('zombie', 3, 7)], attack('zombie', 3, { min_health: 12 }), { world: world(), start, items: [], known: true });
        // from the bank it does not jump into deep water after them, and says so
        assert.match(backed.log, name === 'lake' ? /You backed off|You killed 3|You cannot get to the zombie/ : /You backed off|You killed 3/, `${name}: ${backed.log}`);
        assert.ok(backed.body.health >= 6, `${name}: health ${backed.body.health}`);
        const won = await among([at('zombie', 1, 9)], attack('zombie'), { world: world(), start, known: true });
        assert.match(won.log, /You killed 1 zombie/, name);
    }
});

test('one that bites from behind is not ignored for the one in front', async () => {
    for (const seed of [1, 2, 3, 4]) {
        const { body, log } = await among([at('zombie', 0.5, 6), at('spider', 0.5, -4.5)], attack('zombie'), { items: [], known: true, seed });
        assert.ok(!body.dead && body.health >= 5, `health ${body.health}: ${log}`);
        assert.ok(body.hits.some(({ type }) => type === 'spider'), 'it turned to it');
    }
    for (const [x, z] of [[4.5, 1.5], [4, 0], [4.5, -1]]) { // not seen yet, and it has to look for it first
        const { body, log } = await among([at('spider', x, z)], attack('spider'), { known: true });
        assert.match(log, /You killed 1 spider/);
        assert.ok(body.health >= 14, `health ${body.health}`);
    }
    const shot = await among([at('skeleton', 0.5, 14, { damage: 0 }), at('zombie', 0.5, -4)], task('shoot', { target: { entity_type: 'skeleton' }, when_near: 'fight' }), { items: BOW, known: true });
    assert.ok(shot.body.health >= 14, `health ${shot.body.health}: ${shot.log}`);
});

test('where there is no room to keep away it says so when it is hit, and does not stand there', async () => {
    for (const [x, z] of [[8, 12], [12, 16], [4, 16]]) {
        const { body, log, failed } = await among([at('zombie', x / 2, z - 2)], task('keepAway', { seconds: 10 }), { world: ROOM(x, z), start: { x: x / 2, z: z / 2 }, known: true });
        assert.ok(body.health >= 14, `${x}x${z}: health ${body.health}`);
        if (body.health < 20) assert.equal(failed, true), assert.match(log, /could not keep away.*hit.*zombie \(entity 100\)/);
        const fled = await among([at('zombie', x / 2, z - 2)], task('flee', {}), { world: ROOM(x, z), start: { x: x / 2, z: z / 2 }, known: true });
        assert.ok(fled.body.health >= 11, `flee in ${x}x${z}: health ${fled.body.health}`);
        assert.equal(fled.failed, true);
    }
    const open = await among([at('zombie', 0.5, 5)], task('keepAway', { seconds: 10 }), { known: true });
    assert.ok(open.body.ticks > 190 && open.body.ticks < 230, `${open.body.ticks} ticks`);
});

// ---- what it tells ----

test('whoever hits it is named and got away from, and a player is not hit back', async () => {
    for (const [name, mob] of [['player Steve', at('player', 0.5, 3, { damage: 3, speed: 0.12 })], ['wolf', at('wolf', 0.5, 3, { ...wild, speed: 0.12 })], ['iron_golem', at('iron_golem', 0.5, 3)]]) {
        const hit = async (ctx, name, params) => {
            while (!ctx.body.hurt.count) await ctx.nextState();
            await TASKS[name].run(ctx, params);
        };
        const fled = await among([mob], ctx => hit(ctx, 'flee', {}), { known: true });
        assert.ok(!/got away/.test(fled.log) || Math.hypot(fled.body.mobs[0].x - fled.body.player.pos.x, fled.body.mobs[0].z - fled.body.player.pos.z) > 4, `${name}: ${fled.log}`);
        const kept = await among([mob], ctx => hit(ctx, 'keepAway', {}), { known: true });
        assert.doesNotMatch(kept.log, /not seen anything/, name);
        const told = await among([mob], async (ctx) => {
            await hit(ctx, 'raiseShield', { seconds: 1, min_health: 0 });
        }, { items: [...SWORD, { slot: 40, name: 'shield', count: 1 }] });
        assert.match(told.log, new RegExp(`Enemies in view: ${name} \\(entity 100\\)`));
        assert.equal(told.body.strikes + kept.body.strikes + fled.body.strikes, 0);
    }
    const { log, body } = await among([at('zombie', 1, 9), at('player', -1, 4, { damage: 4, speed: 0.12 })], attack('zombie', 1, { min_health: 10 }), { known: true });
    assert.match(log, /player Steve \(entity 101\)|You killed 1 zombie/);
    assert.ok(!types(body).includes('player'));
});

test('who hit it long ago is no enemy any more', () => {
    const body = { on() {}, memory: { entity: () => undefined, entities: [{ id: 5, type: 'player', player: 'Steve', living: true, seen_at: Date.now(), x: 0, y: 64, z: 5 }] } };
    const state = { x: 0, y: 64, z: 0, health: 14, food: 20 };
    const told = (ago) => facts(body, { ...state, hurt: { count: 1, by: 5, ago } }, { items: [], selected: 0 });
    assert.match(told(20), /player Steve \(entity 5\) 5 blocks away/);
    assert.match(told(2000), /Enemies in view: none/);
});

test('others of the kind that was asked for do not hold the blow back', async () => {
    const pack = await among([at('wolf', 0.5, 6, wild), at('wolf', -0.5, 7, wild), at('wolf', 1.5, 7, wild)], attack('wolf', 3), { known: true });
    assert.match(pack.log, /You killed 3 wolf/);
    const cows = [[0, 0], [1, 0.4], [0.3, 1], [1.3, 1.2], [2, 0.3], [2.2, 1.4], [0.8, 2], [1.8, 2.2]].map(([x, z]) => at('cow', x, z + 6));
    const pen = await among(cows, attack('cow'), { known: true, states: 200 });
    assert.match(pen.log, /You killed 1 cow/);
    const by_hand = await among(cows, attack('cow'), { known: true, items: [], states: 400 });
    assert.match(by_hand.log, /You killed 1 cow/);
});

test('a chase that leads nowhere ends', async () => {
    // a zombie on a pillar, which stands there and looks
    const world = new SimWorld();
    world.fill(0, 64, 8, 1, 68, 9, 'stone');
    const { body, log, failed } = await among([at('zombie', 1, 9, { y: 69, speed: 0 })], attack('zombie'), { world, states: 1600 });
    assert.equal(failed, true);
    assert.match(log, /cannot get to the zombie|out of view/);
    assert.ok(Math.hypot(body.player.pos.x, body.player.pos.z) < 60);
});

test('asked for more than there are, it looks for them and makes up no death', async () => {
    for (const [mobs, num, name, params] of [[[at('zombie', 1, 10)], 3, 'attack', {}], [[at('zombie', 1, 10), at('zombie', -2, 11)], 5, 'attack', {}], [[at('zombie', 1, 24)], 2, 'shoot', {}]]) {
        const { log } = await among(mobs, task(name, { ...zombie, num, ...params }), { items: BOW });
        assert.doesNotMatch(log, /not by your hand|got away/);
        assert.match(log, /looked all around/);
        assert.match(log, new RegExp(`You killed ${mobs.length} zombie`));
    }
});

test('a creeper that blew up behind its back did not get away', async () => {
    const { log } = await among([at('creeper', 1, 4)], attack('creeper'));
    assert.doesNotMatch(log, /creeper got away/);
});

test('a name that is not shown is not told, and still spares', async () => {
    const view = { entities: [{ id: 1, type: 'wolf', named: true, x: 0, y: 64, z: 5 }] };
    assert.doesNotMatch(entitiesText(view, { x: 0, y: 64, z: 0 }), /name/);
    const { body, log } = await among([at('zombie', 0.5, 9, { name_tag: 'Bob', speed: 0, damage: 0 })], attack('zombie'));
    assert.equal(body.strikes, 0);
    assert.doesNotMatch(log, /name|Bob/);
    assert.match(log, /entity 100/);
});

// ---- smaller ----

test('one that was hidden for a moment is hit again', async () => {
    for (const ticks of [12, 16, 20]) {
        let since = 0;
        const { body, log } = await among([at('zombie', 0.5, 7)], attack('zombie'), {
            known: true, on_tick: (own) => {
                const [foe] = own.mobs;
                if (!since && foe && Math.hypot(foe.x - own.player.pos.x, foe.z - own.player.pos.z) < 3.6) since = own.ticks;
                if (foe) foe.hidden = since > 0 && own.ticks - since < ticks;
            },
        });
        assert.match(log, /You killed 1 zombie/);
        assert.ok(body.health >= 14, `hidden for ${ticks}: health ${body.health}`);
    }
});

test('behind a shield there is no trident in the hand, which would be thrown', () => {
    const item = (slot, name) => ({ slot, name, count: 1 });
    assert.equal(kitOf([item(0, 'iron_sword'), item(1, 'trident')], 0).melee.name, 'trident');
    assert.equal(kitOf([item(0, 'iron_sword'), item(1, 'trident'), item(40, 'shield')], 0).melee.name, 'iron_sword');
    const only = kitOf([item(0, 'trident'), item(40, 'shield')], 0);
    assert.notEqual(only.melee.name, 'trident');
});

test('one it cannot hit from where it stands it hits from beside, or leaves for another', async () => {
    const cow = (x, z, fenced) => at('cow', x, z, { still: true, fenced });
    // from straight before it something is in the way, and not from the side
    const beside = await among([cow(0.5, 6, ({ x }) => Math.abs(x - 0.5) < 0.8)], attack('cow'));
    assert.match(beside.log, /You killed 1 cow/);
    const other = await among([cow(0.5, 6, () => true), cow(3.5, 10)], attack('cow'));
    assert.match(other.log, /You killed 1 cow/);
    const alone = await among([cow(0.5, 6, () => true)], attack('cow'));
    assert.match(alone.log, /You cannot hit the cow/);
    assert.ok(alone.body.ticks < 20 * 30, `${alone.body.ticks} ticks`);
});

test('one it gave up on is fought when it hits', async () => {
    const { log } = await among([at('zombie', 0.5, 4, { fenced: ({ ticks }) => ticks }), at('zombie', 9, 30, { speed: 0 })], attack('zombie', 1), {
        on_tick: (own) => { own.player.pos.ticks = own.ticks < 200; },
        health: 60,
    });
    assert.match(log, /You killed 1 zombie/);
});

test('one that lies dying is no enemy that comes too near', async () => {
    const { log } = await among([at('zombie', 0.5, 5, { dying: 1, health: 0 }), at('zombie', 0.5, 20, { speed: 0 })], task('shoot', zombie), { items: BOW });
    assert.match(log, /^You killed 1 zombie/);
});
