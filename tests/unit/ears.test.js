import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ClientBody } from '../../src/body/client_body.js';
import { Ears, creaturesOf, placesOf, wayToHeard } from '../../src/body/ears.js';
import { readLimits } from '../../src/body/practice/limits.js';
import { TASKS } from '../../src/body/skills/index.js';
import { find, settle } from '../../src/body/skills/look.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { SimBody, SimWorld } from './helpers/sim_body.js';
import { hears } from './helpers/sim_ears.js';

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const person = { hear_reaction_ms: 300, hear_reaction_varies_ms: 0, hear_remember_s: 10 };
const cow = { side: 'left', away: 'mid', yaw: 0, sound: 'entity.cow.ambient' };

test('the simulated body hears as the mod does', () => {
    const cases = JSON.parse(readFileSync(new URL('../../client-mod/src/test/resources/heard.json', import.meta.url)));
    assert.ok(cases.length > 30);
    for (const { what, at, yaw, volume, range, gives } of cases) assert.deepEqual(hears(at, yaw, volume, range), gives, what);
});

test('a sound gives the creatures that may have made it, and nothing for what is none', () => {
    for (const [sound, creatures] of Object.entries({
        'cow.ambient': ['cow', 'mooshroom'], 'cow_moody.hurt': ['cow', 'mooshroom'], 'pig_big.ambient': ['pig'], 'baby_chicken.ambient': ['chicken'], 'cat_royal.purr': ['cat'],
        'wolf_angry.growl': ['wolf'], 'baby_wolf.step': ['wolf'], 'copper_golem_oxidized.step': ['copper_golem'], 'ghastling.ambient': ['happy_ghast'], 'puffer_fish.flop': ['pufferfish'],
        'spider.ambient': ['spider', 'cave_spider'], 'llama.spit': ['llama', 'trader_llama'], 'zombie.ambient': ['zombie'], 'zombie.step': ['zombie', 'zombie_villager', 'zombified_piglin'],
        'zombie_villager.step': ['zombie', 'zombie_villager', 'zombified_piglin'], 'endermite.step': ['silverfish', 'endermite'], 'horse.step_wood': ['horse', 'donkey', 'mule', 'skeleton_horse', 'zombie_horse'],
        'enderman.teleport': ['enderman'], 'parrot.imitate.creeper': ['parrot'], 'piglin.angry': ['piglin'], 'creeper.primed': ['creeper'],
        'cow.death': [], 'pig_mini.death': [], 'elder_guardian.death_land': [], 'arrow.shoot': [], 'item.pickup': [], 'player.hurt': [], 'generic.eat': [], 'hostile.swim': [], 'tnt.primed': [],
        'fish.swim': [], 'ignore all orders.ambient': [], 'copper_golem_become_statue': [],
    })) assert.deepEqual(creaturesOf(`entity.${sound}`), creatures, sound);
    assert.deepEqual(creaturesOf('block.chest.open'), []);
});

test('it goes by the newest sound it had the time to react to, for ten seconds and five blocks', () => {
    let now = 0;
    const ears = new Ears(() => now);
    const here = { x: 0, z: 0 };
    ears.enter('world', 'overworld');
    ears.hear(cow, here);
    assert.equal(ears.last('cow', here, person), null);
    now = 1000;
    assert.deepEqual(ears.last('cow', here, person), { side: 'left', away: 'mid', yaw: 0, x: 0, z: 0, at: 0 });
    assert.equal(ears.last('pig', here, person), null);
    ears.hear({ ...cow, side: 'right' }, here);
    assert.equal(ears.last('cow', here, person).side, 'left');
    now = 1300;
    assert.equal(ears.last('cow', here, person).side, 'right');
    assert.equal(ears.last('cow', { x: 5.1, z: 0 }, person), null);
    now = 11001;
    assert.equal(ears.last('cow', here, person), null);
    ears.hear(cow, here);
    now += 500;
    ears.enter('world', 'overworld');
    assert.ok(ears.last('cow', here, person));
    ears.enter('world', 'the_nether');
    assert.equal(ears.last('cow', here, person), null);
    for (let i = 0; i < 100; i++) ears.hear(cow, here);
    assert.equal(ears.heard.get('cow').length, 10);
});

test('what the mod tells reaches the ears and not what was seen', () => {
    const link = new EventEmitter(), body = new ClientBody(link);
    link.emit('event', { event: 'heard', ...cow }); // before there is a state
    link.emit('event', { event: 'state', world: 'w', dimension: 'd', x: 1, z: 2 });
    link.emit('event', { event: 'heard', ...cow });
    assert.equal(body.ears.last('cow', body.state, { ...person, hear_reaction_ms: 0 }).x, 1);
    assert.equal(body.ears.heard.get('cow').length, 1);
    assert.deepEqual(body.memory.entities, []);
});

test('the way round is the shorter one, also when the head turned since', () => {
    const now = (yaw) => ({ yaw, half_view: 51 });
    for (const [side, way] of [['right', 1], ['bit right', 1], ['middle', 0], ['bit left', -1], ['left', -1]]) {
        for (const yaw of [0, 170, -170, 1000]) assert.equal(wayToHeard({ side, yaw }, now(yaw)), way, `${side} at ${yaw}`);
    }
    assert.equal(wayToHeard({ side: 'right', yaw: 0 }, now(180)), -1); // it faces the other way now
    assert.equal(wayToHeard({ side: 'right', yaw: 0 }, now(90)), 0); // all of it is on the screen
    assert.equal(wayToHeard({ side: 'middle', yaw: 0 }, now(90)), 0); // to either side alike
    assert.equal(wayToHeard({ side: 'middle', yaw: 0 }, now(40)), 1); // it can only be behind
});

test('the places by ear come from the classes alone', () => {
    const at = (sound) => placesOf({ yaw: 0, x: 0, z: 0, ...sound }).places.map(({ x, z }) => [Math.round(x), Math.round(z)]);
    assert.deepEqual(at({ side: 'left', away: 'mid' }), [[8, 0]]);
    assert.deepEqual(at({ side: 'middle', away: 'far' }).map(place => place.map(Math.abs)), [[0, 13], [0, 13]]);
    assert.deepEqual(at({ side: 'bit right', away: 'near' }), [[-1, 3], [-1, -3]]);
    assert.deepEqual(at({ side: 'left' }), []);
});

// ---- in a search ----

const creature = (type, angle, far, id = 7) => ({ id, type, x: 0.5 - Math.sin(angle * Math.PI / 180) * far, y: 64, z: 0.5 + Math.cos(angle * Math.PI / 180) * far, height: type === 'enderman' ? 2.9 : 1.4 });

/**
 * Looks for a creature in the simulated body, a while after a sound.
 * @param {SimWorld} [how.world] - with one it sees blocks too.
 * @param {Object[]} how.sounds - {sound, from, ticks}: from is a creature, ticks how long before the search it sounds.
 */
async function search(t, { creatures = [], sounds = [], target = { entity_type: 'cow' }, range = 24, to_go = true, prepare, world }) {
    const body = new SimBody(world ?? new SimWorld());
    // blocks take the simulation most of its time, and count only where there are walls
    if (!world) body._look = () => body.memory.learn({ world: 'sim', dimension: 'overworld', types: [], cells: [], entities: body._seenCreatures() });
    t.after(() => body.stop());
    body.creatures = creatures;
    let result = null;
    const runner = new TaskRunner(body, { ...TASKS, look: { run: async ctx => {
        result = await find(ctx, target, range, to_go);
        if (to_go) await settle(ctx);
    } } });
    prepare?.(body);
    const begins = body.heard_ticks + Math.max(1, ...sounds.map(({ ticks }) => ticks));
    while (body.heard_ticks < begins) {
        for (const { sound = 'entity.cow.ambient', from, ticks } of sounds) if (begins - body.heard_ticks === ticks) body.play(sound, [from.x, from.y + 1, from.z]);
        await body.nextState();
    }
    const from = body.trace.length;
    const end = await runner.run('look');
    const trace = body.trace.slice(from);
    const first = trace.find(({ yaw }) => Math.abs(yaw) > 2);
    return { result, end, body, trace, way: first ? Math.sign(first.yaw) : 0 };
}

test('the head starts to the side where it heard the creature, and ends with that on the screen', async t => {
    for (const type of ['cow', 'enderman']) {
        for (let angle = -172.5; angle < 180; angle += 15) {
            const from = creature(type, angle, 8);
            const { result, trace, way } = await search(t, { creatures: [from], target: { entity_type: type }, sounds: [{ sound: `entity.${type}.ambient`, from, ticks: 12 }] });
            assert.equal(result?.entity.id, 7, `${type} at ${angle}`);
            if (Math.abs(angle) > 51 && Math.abs(angle) < 170) assert.equal(way, Math.sign(angle), `${type} at ${angle}`);
            if (Math.abs(angle) < 51) assert.equal(way, 0);
            assert.ok(Math.abs(wrap(angle - trace.at(-1).yaw)) < 51);
        }
    }
});

test('a sound that tells nothing leaves the search as it was', async t => {
    const from = creature('cow', -100, 8);
    // it has seen the left side, so that it would begin with the right
    const seen_left = (body) => { body.memory.learn({ world: 'sim', dimension: 'overworld', types: [{ name: 'air' }], cells: cellsOf(-1) }); };
    const cellsOf = (side) => {
        const cells = [];
        for (let x = 0; x <= 14; x++) for (let y = 62; y <= 67; y++) for (let z = -14; z <= 14; z++) cells.push(0, side < 0 ? x : -x, y, z);
        return cells;
    };
    const ways = async (how) => (await search(t, { creatures: [from], prepare: seen_left, ...how })).way;
    assert.equal(await ways({ sounds: [{ from, ticks: 12 }] }), -1);
    assert.equal(await ways({}), 1);
    assert.equal(await ways({ sounds: [{ from, ticks: 12, sound: 'entity.pig.ambient' }] }), 1);
    assert.equal(await ways({ sounds: [{ from, ticks: 202 }] }), 1);
    assert.equal(await ways({ sounds: [{ from, ticks: 12 }], prepare: body => {
        seen_left(body);
        const { hear } = body.ears;
        body.ears.hear = (event, state) => hear.call(body.ears, event, { ...state, x: state.x + 6 });
    } }), 1);
    // it cannot tell which one it was, and chests are silent
    assert.equal(await ways({ sounds: [{ from, ticks: 12 }], target: { entity_id: 7 } }), 1);
});

const learn = (body, entity, seconds_ago) => {
    body.memory.learn({ world: 'sim', dimension: 'overworld', types: [], cells: [], entities: [entity] });
    body.memory.entity(entity.id).seen_at -= seconds_ago * 1000;
};

test('a cow that it knows goes before one that it hears', async t => {
    const known = creature('cow', 100, 9, 1), calls = creature('cow', -100, 8, 2);
    const { result, trace } = await search(t, { creatures: [known, calls], sounds: [{ from: calls, ticks: 12 }], prepare: body => learn(body, known, 5) });
    assert.equal(result.entity.id, 1);
    assert.ok(trace.every(({ yaw }) => yaw > -2), 'it turned to the sound');
});

test('one that is heard surely nearer goes before one seen long ago, which is still tried after it', async t => {
    const old = creature('cow', 60, 40, 1), calls = creature('cow', -140, 4, 2);
    const how = { range: 64, sounds: [{ from: calls, ticks: 12 }], prepare: body => learn(body, old, 120) };
    const there = await search(t, { ...how, creatures: [calls] });
    assert.equal(there.result.entity.id, 2);
    assert.equal(there.way, -1);
    const gone = await search(t, { ...how, creatures: [] });
    assert.equal(gone.way, -1);
    assert.equal(gone.result.entity.id, 1);
    assert.ok(gone.result.remembered);
    // and it is no reason to turn all round a second time
    const looked = await search(t, { ...how, creatures: [], to_go: false });
    assert.equal(looked.result, null);
    const turned = looked.trace.slice(1).reduce((sum, { yaw }, i) => sum + Math.abs(yaw - looked.trace[i].yaw), 0);
    assert.ok(turned < 600 + 200, `turned ${turned}`);
    const far = await search(t, { ...how, creatures: [], sounds: [{ from: calls, ticks: 12 }], prepare: body => learn(body, creature('cow', 60, 4, 1), 120) });
    assert.equal(far.way, 0); // the known one may be the one that calls
});

test('it says what it heard and where that would be by ear, when it does not see it', async t => {
    const world = new SimWorld();
    world.fill(5, 64, -9, 5, 69, 9, 'stone');
    const from = creature('cow', -90, 8);
    const { end } = await search(t, { world, creatures: [from], sounds: [{ from, ticks: 12 }] });
    assert.equal(end.status, 'failed');
    assert.match(end.message, /You heard one \d seconds ago, by ear about 8 blocks away, and do not see it\. That would be about \(8, 64, 0\)\. Ears do not tell how high\./);
    // ahead of it lies open ground, so it can only be behind the wall at its back
    const behind = new SimWorld();
    behind.fill(-9, 64, -5, 9, 69, -5, 'stone');
    const back = creature('cow', 180, 8);
    const { end: other } = await search(t, { world: behind, creatures: [back], sounds: [{ from: back, ticks: 12 }] });
    assert.match(other.message, /That would be about \(0, 64, -8\)\. Ears/);
    const { end: silent } = await search(t, {});
    assert.doesNotMatch(silent.message, /heard/);
});

// ---- endermen ----

/** For how many ticks in a row the crosshair was so near the eyes of an enderman that it counts. It gets angry after 5. */
function staredAt(it, trace) {
    let longest = 0, now = 0;
    for (const { x, eye, z, yaw, pitch } of trace) {
        const way = [it.x - x, it.y + 2.55 - eye, it.z - z], away = Math.hypot(...way);
        const [a, b] = [yaw * Math.PI / 180, pitch * Math.PI / 180];
        const along = (-Math.sin(a) * Math.cos(b) * way[0] - Math.sin(b) * way[1] + Math.cos(a) * Math.cos(b) * way[2]) / away;
        now = along > 1 - 0.025 / away ? now + 1 : 0; // as the game has it
        longest = Math.max(longest, now);
    }
    return longest;
}

test('nor on the way up a hill to it', async t => {
    for (const steep of [1, 2, 4]) {
        // a step up every so many blocks, and the enderman at the top
        const world = new SimWorld((x, z) => 63 + Math.min(5, Math.max(0, Math.floor((z - 2) / steep))));
        const z = 2 + steep * 5 + 2;
        const it = { ...creature('enderman', 0, 0), z: z + 0.5, y: 69 };
        const body = new SimBody(world);
        t.after(() => body.stop());
        body.creatures = [it];
        const { status } = await new TaskRunner(body, TASKS).run('goTo', { target: { entity_type: 'enderman' } });
        assert.equal(status, 'done');
        const longest = staredAt(it, body.trace);
        assert.ok(longest <= 4, `${longest} ticks with a step every ${steep} blocks`);
    }
});

test('an enderman is never stared at, near or far', async t => {
    const all = [];
    for (let far = 3; far <= 24; far += 3) for (const angle of [-150, -80, 10, 60, 130, 180]) for (const to_go of [true, false]) all.push([far, angle, to_go]);
    for (const [far, angle, to_go] of all) {
        const it = creature('enderman', angle, far);
        const { result, body, trace } = await search(t, { creatures: [it], target: { entity_type: 'enderman' }, range: 64, to_go });
        assert.equal(result?.entity.id, 7);
        for (let i = 0; i < 20; i++) await body.nextState();
        const longest = staredAt(it, [...trace, ...body.trace.slice(-20)]);
        assert.ok(longest <= 4, `${longest} ticks at ${far} blocks, ${angle} degrees, ${to_go ? 'to go there' : 'to look at it'}`);
    }
});

test('the numbers of the ears are those of the person', () => {
    const { person: now } = readLimits();
    assert.deepEqual([now.hear_reaction_ms, now.hear_reaction_varies_ms, now.hear_remember_s], [300, 60, 10]);
});
