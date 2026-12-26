import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { TASKS } from '../../src/body/skills/index.js';
import { approachOf, facts } from '../../src/body/skills/danger.js';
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

test('nobody is swept over who was never seen, and the enemy dies all the same', async () => {
    for (const seed of [1, 2, 3, 4]) {
        const { body, log, failed } = await among([at('zombie', 0.5, 9), at('villager', 1.2, 8, { hidden: true })], attack('zombie'), {
            known: true, seed, on_tick: ({ mobs }) => { const friend = mobs.find(({ type }) => type === 'villager'); if (mobs[0].type === 'zombie') Object.assign(friend, { x: mobs[0].x + 0.9, z: mobs[0].z + 0.3 }); },
        });
        assert.equal(failed, false, log);
        assert.deepEqual(types(body), ['zombie']);
        assert.doesNotMatch(log, /villager/);
    }
});

test('several enemies at a door, somebody never seen behind it: it hits all the same, and tells nothing of that', async () => {
    for (const num of [2, 3]) for (const seed of [1, 2, 3, 4]) {
        const zombies = Array.from({ length: num }, (_, i) => at('zombie', 0.5 + i * 0.9 - (num - 1) * 0.45, 5, { still: true, speed: 0, damage: 0 }));
        const hidden = [-1.2, 0, 1.2, 2.4].map(x => at('villager', x, 6, { hidden: true, still: true, speed: 0 }));
        const { body, log, failed } = await among([...zombies, ...hidden], attack('zombie', num), { known: true, seed });
        assert.equal(failed, false, `${num}: ${log}`);
        assert.deepEqual([...new Set(types(body))], ['zombie']);
        assert.doesNotMatch(log, /in the way|must not/);
    }
});

test('a friend who has walked on out of view to the enemy is not swept over', async () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
        const { body } = await among([at('zombie', 0.5, 7), at('zombie', -0.5, 7.5), at('player', 3, 6)], attack('zombie', 2), {
            known: true, seed, on_tick: ({ mobs, strikes }) => {
                const friend = mobs.find(({ type }) => type === 'player');
                friend.hidden = strikes > 0;
                if (friend.hidden && mobs[0].type === 'zombie') Object.assign(friend, { x: mobs[0].x + 0.8, z: mobs[0].z + 0.3 });
            },
        });
        assert.deepEqual([...new Set(types(body))], ['zombie']);
    }
});

test('under a ceiling too it kills the enemy and not the one beside it', async () => {
    for (const high of [2, 3]) for (const beside of ['villager', 'player']) for (const seed of [1, 2, 3]) {
        const world = new SimWorld();
        world.fill(-20, 64 + high, -20, 20, 64 + high, 20, 'stone');
        const { body, log, failed } = await among([at('zombie', 0.5, 7), at(beside, 1.2, 6)], attack('zombie'), {
            world, known: true, seed, on_tick: ({ mobs }) => { const friend = mobs.find(({ type }) => type === beside); if (mobs[0].type === 'zombie') Object.assign(friend, { x: mobs[0].x + 0.9, z: mobs[0].z + 0.3 }); },
        });
        assert.equal(failed, false, `${high} high: ${log}`);
        assert.deepEqual(types(body), ['zombie'], `${high} high`);
        assert.ok(body.ticks < 20 * 25 && body.health >= 8, `${high} high: ${body.ticks} ticks, health ${body.health}`);
    }
});

test('when no blow can spare the one beside it says whom it would hit', async () => {
    const { body, log } = await among([at('zombie', 0.5, 7, { damage: 0 }), at('villager', 1.2, 6)], attack('zombie'), {
        known: true, on_tick: (own) => { own._free = () => false; if (own.mobs[0].type === 'zombie') Object.assign(own.mobs[1], { x: own.mobs[0].x + 0.9, z: own.mobs[0].z + 0.3 }); },
    });
    assert.match(log, /cannot hit the zombie without hitting the villager/);
    assert.deepEqual(types(body), []);
});

test('with its back to a drop, and somebody to spare beside the enemy, it is not thrown down there', async () => {
    for (const x of [0.4, 1.5]) for (const seed of [1, 2, 3, 4, 5]) {
        let low = 64;
        const { body, log, failed } = await among([at('zombie', 5, seed * 0.4 - 1), at('villager', 6, 1)], attack('zombie'), {
            known: true, seed, world: new SimWorld((x) => x < 0 ? 50 : 63), start: { x, z: 0.5, yaw: -90 }, on_tick: ({ mobs, player }) => {
                low = Math.min(low, player.pos.y);
                if (mobs[0].type === 'zombie') Object.assign(mobs[1], { x: mobs[0].x + 0.5, z: mobs[0].z + 0.9 });
            },
        });
        assert.equal(failed, false, log);
        assert.ok(low >= 63.9, `down to ${low}`);
        assert.deepEqual(types(body), ['zombie']);
    }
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
        const { body, log } = await among([at('zombie', 0.5, 6), at('spider', 0.5, -4.5)], attack('zombie'), { known: true, seed }); // with bare hands it dies here, and won 12 of 12 in the game
        assert.ok(!body.dead && body.health >= 12, `health ${body.health}: ${log}`);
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
    const by_hand = await among(cows, attack('cow'), { known: true, items: [], states: 500 });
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

// ---- what the second review found ----

test('it does not run about for long when it cannot get to any of them', async () => {
    const world = new SimWorld();
    world.fill(-2, 64, 4, 4, 64, 10, 'oak_fence');
    const cows = Array.from({ length: 6 }, (_, i) => at('cow', -0.5 + i % 3 * 1.5, 6 + 2 * Math.floor(i / 3)));
    const { body, log, failed } = await among(cows, attack('cow'), { world, known: true });
    assert.equal(failed, true, log);
    assert.match(log, /cannot (get to|hit) the cow/);
    assert.ok(body.ticks < 20 * 20, `${body.ticks / 20} s`);
    const far = Math.max(...body.trace.map(({ x, z }) => Math.hypot(x - 1, z - 7)));
    assert.ok(far < 15, `${far.toFixed(0)} blocks off`);
});

test('one up on a cliff that it cannot get to does not end the hunt for the others', async () => {
    const r = (i) => { let seed = 1000 + i * 7919; const next = () => (seed = seed * 16807 % 2147483647) / 2147483647; next(); next(); return next; };
    // placements in which it was out of view when the bot gave up on it, and the hunt ended with that
    for (const i of [11, 12]) {
        const next = r(i);
        const h = 4 + Math.floor(next() * 2), z = 4 + Math.floor(next() * 3), side = (16 + Math.floor(next() * 4)) * (next() < 0.5 ? 1 : -1);
        const world = new SimWorld();
        world.fill(-24, 64, z, 24, 64 + h, z + 14, 'stone');
        for (let k = 0; k <= h; k++) world.fill(side, 64 + k, z + k, side, 70, z + k, 'air'); // the way up, far to the side
        const cows = [at('cow', next() * 4 - 1.5, z + 0.6, { y: 65 + h, still: true }), ...[1, 2].map(() => at('cow', next() * 16 - 8, -9 - next() * 6, { still: true }))];
        const { log } = await among(cows, attack('cow', 2), { world, seed: i + 1 });
        assert.match(log, /You killed 2 cow/, `placement ${i}`);
    }
});

test('after a long chase without a blow it still goes to one near the place where it set out', async () => {
    const world = new SimWorld();
    world.fill(-2, 64, 3, 3, 66, 3, 'stone'); // it has to go round this, and so sets out here
    let chased = false;
    const { log } = await among([at('cow', 0.5, 6), at('cow', 0.5, 1, { hidden: true })], attack('cow'), {
        world, on_tick: ({ mobs: [first, second], player: { pos }, memory }) => {
            if (chased) return;
            if (pos.z > 4 && first.z < pos.z + 6) first.z = pos.z + 6; // always a little quicker
            if (pos.z < 40) return;
            chased = first.hidden = true;
            second.hidden = false;
            world.fill(-14, 64, 20, 14, 67, 20, 'stone');
            memory.place.sections.clear(); // and what lies between is ground it does not know
            for (const { id } of [...memory.entities]) memory.forgetEntity(id);
        },
    });
    assert.ok(chased);
    assert.match(log, /You killed 1 cow/);
});

test('with a bow it does not give up on one on a roof close by', async () => {
    const skeleton = { target: { entity_type: 'skeleton' }, when_near: 'fight' };
    const told = [];
    for (const [h, z, x] of [[4, 4, 0.5], [4, 5, 0.5], [5, 4, 0.5], [5, 5, 0.5], [4, 4, -0.8], [5, 4, 1.8]]) {
        const world = new SimWorld();
        world.fill(-3, 64, z, 3, 63 + h, z + 6, 'stone');
        const { log } = await among([at('skeleton', x, z + 0.5, { y: 64 + h, speed: 0, damage: 1 })], task('shoot', skeleton), { world, items: BOW });
        told.push(log);
    }
    assert.ok(!told.some(log => /no way leads there/.test(log)), told.join('\n')); // it need not get there
    // now and then it finds no place to shoot from
    assert.ok(told.filter(log => /You killed 1 skeleton/.test(log)).length >= 4, told.join('\n'));
});

test('an enemy behind a trunk is not struck off because others come up', async () => {
    const world = new SimWorld();
    world.fill(0, 64, 3, 0, 67, 3, 'oak_log');
    for (const seed of [1, 2, 3, 4]) {
        const { body, log } = await among([at('creeper', 0.5, 7), at('zombie', 4, 9), at('zombie', 5.2, 11)], attack('zombie', 2), { world, known: true, seed });
        assert.ok(body.health >= 8, `health ${body.health}: ${log}`); // the zombies hit it while it keeps off the creeper
        assert.doesNotMatch(log, /cannot get to/);
    }
});

/** The first blow, from behind, and then a task. */
const struck = (name, params = {}) => async (ctx) => {
    while (!ctx.body.hurt.count) await ctx.nextState();
    await TASKS[name].run(ctx, params);
};
const apart = ({ mobs: [mob], player: { pos } }) => Math.hypot(mob.x - pos.x, mob.z - pos.z);

test('after a blow from behind it looks who is there, gets away from that one and says that it did not see who hit', async () => {
    const kinds = [['player Steve', 'player', { damage: 2, speed: 0.13 }], ['player Steve', 'player', { damage: 2, speed: 0.2 }], ['iron_golem', 'iron_golem', { damage: 2 }], ['wolf', 'wolf', { damage: 2, speed: 0.13 }]];
    let guesses = 0;
    for (const [name, type, more] of kinds) for (const x of [-1.5, 0.5, 2.5]) {
        for (const task_name of ['flee', 'keepAway']) {
            const { body, log } = await among([at(type, x, -2.5, more)], struck(task_name), { known: true, health: 60 });
            const what = `${task_name} from ${name} at ${x}, ${apart(body).toFixed(1)} blocks: ${log}`;
            if (apart(body) > 12) continue; // it did get away
            // seen at the next blow it is no guess any more
            if (!/entity 100\)[^;.]*hit you/.test(log)) {
                assert.match(log, /You did not see who hit you.*stood where the blow came from/, what);
                guesses++;
            }
            assert.ok(log.includes(`${name} (entity 100)`), what);
        }
    }
    assert.ok(guesses > 0);
});

test('a guess about one that is gone is not kept for the next that hits from behind', async () => {
    for (const x of [-1.5, 0.5, 2.5]) {
        const { body, log } = await among([at('wolf', 0.5, -1, { damage: 2, speed: 0 }), at('wolf', x, -2.5, { damage: 2, speed: 0.13, hidden: true })], async (ctx) => {
            const [one, two] = ctx.body.mobs;
            const from_behind = (mob) => { ctx.body.yaw = 0; ctx.body.hurt_at = undefined; ctx.body._hurt(2, mob); };
            two.damage = 0;
            from_behind(one);
            await TASKS.keepAway.run(ctx, { seconds: 1 });
            approachOf(ctx.body).guess(one.id);
            one.gone = true;
            for (let i = 0; i < 80; i++) await ctx.nextState();
            [two.hidden, two.damage] = [false, 2];
            [two.x, two.z] = [ctx.body.player.pos.x + x - 0.5, ctx.body.player.pos.z - 1.5];
            from_behind(two);
            await TASKS.flee.run(ctx, {});
        }, { known: true, health: 60 });
        const last = log.slice(log.lastIndexOf('You ran'));
        assert.ok(apart(body) > 12 || last.includes('wolf (entity 101)'), `${apart(body).toFixed(1)} blocks: ${last}`);
    }
});

test('who is only guessed to have hit is told as a guess for as long as it is told of', () => {
    const it = { id: 5, type: 'iron_golem', living: true, x: 0, y: 64, z: 14 };
    const memory = { get entities() { return [{ ...it, seen_at: Date.now() }]; }, entity: () => it };
    const body = { listeners: [], on(_, listener) { this.listeners.push(listener); }, memory };
    const state = { x: 0, y: 64, z: 0, health: 14, food: 20, hurt: { count: 1, kind: 'mob', from: 0, ago: 0 } };
    const told = () => facts(body, state, { items: [], selected: 0 });
    told();
    approachOf(body).guess(5);
    for (let i = 0; i < 30; i++) { // it comes on for 15 seconds
        mock.timers.tick(500);
        it.z -= 0.35;
        for (const listener of body.listeners) listener(state);
    }
    assert.match(told(), /^You did not see who hit you\..*iron_golem \(entity 5\).*stood where the blow came from/);
});

test('it does not run towards the one that hit from behind', async () => {
    for (const x of [-1.5, 0.5, 2.5]) {
        let nearest = Infinity;
        await among([at('player', x, -2.5, { damage: 2, speed: 0 })], async (ctx) => {
            ctx.body._hurt(2, ctx.body.mobs[0]);
            await ctx.nextState();
            const before = apart(ctx.body);
            ctx.body.on_tick = (own) => { nearest = Math.min(nearest, apart(own) - before); };
            await TASKS.flee.run(ctx, {});
        }, { known: true });
        assert.ok(nearest > -0.6, `${x}: came ${-nearest} nearer`);
    }
});

test('nobody is hit because of a guess who hit from behind', async () => {
    for (const seed of [1, 2, 3]) {
        const { body } = await among([at('zombie', 0.5, 8), at('player', 0.5, -2, { damage: 2, speed: 0.13 }), at('iron_golem', 2, -2, { damage: 2 })], attack('zombie'), { known: true, health: 100, seed });
        assert.ok(!types(body).some(type => type !== 'zombie'), types(body).join());
    }
    // a friend beside the zombie that bit is not the one who did it
    const { log } = await among([at('zombie', 0.5, -2), at('player', 1.6, -1.5)], struck('keepAway'), { known: true });
    assert.doesNotMatch(log, /player Steve/);
});

test('one that hit and still comes is an enemy for longer than ten seconds', async () => {
    for (const [name, type, more] of [['player Steve', 'player', { damage: 2, speed: 0.13 }], ['iron_golem', 'iron_golem', { damage: 2 }], ['wolf', 'wolf', { damage: 2, speed: 0.13 }]]) for (const seconds of [10, 20]) {
        const { body, log } = await among([at(type, 0.5, 3, more)], struck('keepAway', { seconds }), { known: true });
        assert.ok(log.includes(`${name} (entity 100)`), log);
        if (/You kept away/.test(log)) assert.ok(body.ticks > seconds * 20 && !/out of view/.test(log), log);
    }
});

test('with a bow in deep water it stays up, breathes and hits', async () => {
    const lake = LAKE();
    lake.fill(-40, 60, -4, 40, 60, 4, 'water');
    for (const world of [LAKE(), lake]) for (const items of [BOW, [...SWORD, { slot: 1, name: 'crossbow', count: 1 }, { slot: 9, name: 'arrow', count: 20 }]]) {
        for (const mob of [at('skeleton', 0.5, 16), at('zombie', 0.5, 16, { speed: 0 })]) {
            const { body, log } = await among([mob], task('shoot', { target: { entity_type: mob.type } }), { world, items, start: { y: 62 }, known: true });
            assert.equal(body.drowned, 0);
            assert.match(log, new RegExp(`You killed 1 ${mob.type}`));
        }
    }
});

test('behind the shield in deep water it stays up', async () => {
    const lake = LAKE();
    lake.fill(-40, 58, -4, 40, 60, 4, 'water');
    const heights = [];
    await among([at('skeleton', 0.5, 16)], task('raiseShield', { seconds: 10 }), {
        world: lake, items: [...SWORD, { slot: 40, name: 'shield', count: 1 }], start: { y: 62 }, known: true, on_tick: ({ player }) => { heights.push(player.pos.y); },
    });
    assert.ok(Math.min(...heights.slice(-60)) > 61.5, `down to ${Math.min(...heights)}`);
});

test('hit while it keeps away it backs off first where there is room', async () => {
    let hit = 0;
    for (let seed = 1; seed <= 8; seed++) {
        const { body, log } = await among([at('zombie', 0.5, 2), at('zombie', -2 - seed / 4, -2), at('zombie', 3, -2)], task('keepAway', { seconds: 10 }), { known: true, seed });
        if (!/could not keep away: you were hit/.test(log)) continue;
        hit++;
        assert.match(log, /backed off|back off|You ran/);
        if (/You backed off/.test(log)) assert.ok(body.mobs.every(mob => Math.hypot(mob.x - body.player.pos.x, mob.z - body.player.pos.z) > 4), log);
    }
    assert.ok(hit > 0);
});

test('poison, hunger and fire are no blows to one that keeps away or flees', async () => {
    for (const kind of ['magic', 'starve', 'onFire']) {
        const on_tick = (own) => { if (own.ticks % 25 === 0) own.harm(0.1, kind); };
        const kept = await among([at('zombie', 0.5, 9, { speed: 0.02 })], task('keepAway', { seconds: 10 }), { known: true, on_tick });
        assert.match(kept.log, /You kept away/, kind);
        assert.ok(kept.body.ticks > 190, `${kind}: ${kept.body.ticks}`);
        const fled = await among([at('zombie', 0.5, 5, { speed: 0.02 })], task('flee', {}), { known: true, on_tick });
        assert.match(fled.log, /got away/, kind);
        assert.ok(fled.body.ticks < 400, `${kind}: ${fled.body.ticks}`);
    }
});

test('on a ridge no key stays down when the enemy is out of its way and it has to think of another', async () => {
    for (const seed of [1, 15, 35, 79]) {
        let random = (seed + 50) * 7919 + 13;
        const next = () => (random = random * 16807 % 2147483647) / 2147483647;
        const wide = seed % 2; // blocks more than one
        const world = new SimWorld((x, z) => x >= 0 && x <= wide || z >= 14 || z < -3 ? 63 : 55);
        for (let i = 0; i < 3; i++) {
            const z = 2 + Math.floor(next() * 10);
            world.fill(0, 64, z, wide, 64, z, 'stone');
        }
        let lowest = Infinity;
        await among([at('zombie', 0.5 + next(), 15.5 + next() * 3)], attack('zombie'), { world, seed, on_tick: ({ player }) => { lowest = Math.min(lowest, player.pos.y); } });
        assert.ok(lowest > 63, `seed ${seed}: down to ${lowest}`); // it ran on over the edge with the keys of the fight
    }
});

test('it does not stand for good before an enemy that stopped out of reach', async () => {
    // on both slopes the ground beside its own feet does not show while it looks at the zombie
    const slopes = [(x, z) => 63 + Math.max(-2, Math.min(3, Math.floor((z - x) / 2))), (x, z) => 63 + Math.max(-3, Math.min(3, z - 1 - x))];
    for (const height of slopes) {
        const { log } = await among([at('zombie', 1.7, 8.1, { y: height(1, 8) + 1 })], attack('zombie'), { world: new SimWorld(height), start: { x: 0.57, y: height(0, 0) + 1, z: 0.45 }, states: 500, on_tick: ({ mobs, player }) => {
            if (mobs[0] && Math.hypot(mobs[0].x - player.pos.x, mobs[0].z - player.pos.z) < 3.6) mobs[0].speed = 0;
        } });
        assert.match(log, /You killed 1 zombie/);
    }
});

test('a creeper that lights beside it, with nothing known of the ground behind, does not get it', async () => {
    for (const degrees of [-150, -100, -60, 60, 100]) {
        const x = 0.5 + Math.sin(degrees * Math.PI / 180) * 9, z = 0.5 + Math.cos(degrees * Math.PI / 180) * 9;
        for (const seed of [1, 2]) {
            const { body } = await among([at('creeper', x, z)], attack('creeper'), { seed });
            assert.ok(body.health >= 18, `from ${degrees} degrees: health ${body.health}`); // it stood where it was, and lost 7
        }
    }
});

test('it runs from a creeper in a narrow place without turning to and fro', async () => {
    let swings = 0, ticks = 0;
    for (let seed = 1; seed <= 8; seed++) {
        const { body } = await among([at('creeper', 2.5 + (seed % 3 - 1) * 0.6, 7)], attack('creeper'), { world: ROOM(5, 9), start: { x: 2.5 + (seed % 4 - 1.5) * 0.3, z: 2 }, seed, known: true });
        const yaws = body.trace.map(({ yaw }) => yaw);
        const turns = []; // {at, by} of each swing one way
        let from = yaws[0], way = 0;
        for (let i = 1; i < yaws.length; i++) {
            const by = Math.sign(yaws[i] - yaws[i - 1]);
            if (!by || by === way) continue;
            if (Math.abs(yaws[i - 1] - from) >= 30) turns.push(i);
            [from, way] = [yaws[i - 1], by];
        }
        for (let i = 1; i < turns.length; i++) if (turns[i] - turns[i - 1] < 14) swings++;
        ticks += body.ticks;
    }
    assert.ok(swings / ticks * 1200 < 8, `${(swings / ticks * 1200).toFixed(1)} a minute`);
});

test('no order to hit outlives a fight that ended on the way', async () => {
    for (let cut = 30; cut <= 40; cut++) {
        const world = LAKE();
        world.fill(-40, 60, -4, 40, 60, 4, 'water');
        const { body, strikes } = await among([at('zombie', 1, 8)], attack('zombie'), { world, start: { y: 62 }, after: 60, health: 100, cut });
        assert.equal(body.strikes, strikes, `cut at ${cut}`);
    }
});

test('a baby is told of as one', () => {
    const memory = [{ id: 5, type: 'zombie', enemy: true, baby: true, living: true, seen_at: Date.now(), x: 0, y: 64, z: 8 }];
    const body = { on() {}, memory: { entities: memory, entity: () => memory[0] } };
    assert.match(facts(body, { x: 0, y: 64, z: 0, health: 20, food: 20 }, { items: [], selected: 0 }), /zombie \(entity 5\) 8 blocks away, baby/);
});

test('it does not hop or stand before one whose view is blocked', async () => {
    for (const items of [SWORD, []]) {
        const { body, log } = await among([at('cow', 0.5, 5, { still: true }), at('villager', 0.5, 4, { still: true })], attack('cow'), { items, known: true });
        assert.ok(body.ticks < 600, `${body.ticks} ticks: ${log}`);
        assert.ok(!types(body).includes('villager'));
        const hops = body.trace.filter(({ keys }, i, all) => /jump/.test(keys) && !/jump/.test(all[i - 1]?.keys ?? '')).length;
        assert.ok(hops < 10, `${hops} hops`);
    }
    for (let seed = 1; seed <= 6; seed++) {
        const cows = [];
        for (let i = 0; i < 8; i++) cows.push(at('cow', -1.3 + (i % 3) * 1.4 + (seed * i * 7 % 5) / 20, 3 + Math.floor(i / 3) * 1.4, { still: true }));
        const { body, log } = await among(cows, attack('cow', 3), { known: true, seed });
        assert.match(log, /You killed 3 cow/);
        assert.ok(body.ticks < 600, `${body.ticks} ticks`);
    }
});
