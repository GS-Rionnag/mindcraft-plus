import { test } from 'node:test';
import assert from 'node:assert/strict';
import { travel } from '../../src/body/skills/travel.js';
import { SimBody, SimWorld } from './helpers/sim_body.js';

// The floor below a drop or behind a gap was seen earlier, and is another one by now. It has to be seen again before the
// feet leave the ground.

// as in travel.test.js: how far it thinks in a state does not depend on how busy the machine is
let clock = 0;
performance.now = () => clock += 0.2;

const DAY = 24 * 3600 * 1000;
const STARTS = 4;
const NOW = { gone: 'air', lava: 'lava', water: 'water', slab: 'stone_slab' };

/** A platform to run from, its landing a drop lower or behind a gap, and the goal beyond that. */
function place({ drop = 0, gap = 0 }) {
    const world = new SimWorld(() => 40);
    const floor = 63 - drop, first = 9 + gap;
    world.fill(-1, 60, -3, 1, 63, 8, 'stone');
    world.fill(-1, floor, first, 1, floor, first + 9, 'stone');
    return { world, floor, first, last: first + 9, goal: [0, floor + 1, first + 7] };
}

/** Walks there with the landing changed since it was seen. Tells each state in which it is in the air and still takes the landing for what it was. */
async function walk(t, where, now, { x = 0.5, z = 0.5, pitch = 0, age = DAY, states = 1200, then } = {}) {
    const { world, floor, first, last, goal } = where;
    const body = new SimBody(world, { x, z, pitch });
    const types = [], cells = [];
    for (let cx = -3; cx <= 3; cx++) for (let y = floor - 4; y <= 67; y++) for (let cz = -4; cz <= last + 2; cz++) cells.push(types.push(world.kind(cx, y, cz).seen) - 1, cx, y, cz);
    body.memory.learn({ world: 'sim', dimension: 'overworld', types, cells });
    t.mock.timers.tick(age);
    then?.(body.memory, where);
    if (now) world.fill(-1, floor, first, 1, floor, last, now);
    let blind = 0, looks = 0, low = false, knows = 0; // looks: how often the view went down
    body.on_tick = ({ player, memory, pitch }) => {
        t.mock.timers.tick(50);
        const { y, z } = player.pos;
        if (now && !player.onGround && z > 8.5 && y < 65.5 && memory.get(0, floor, first).name !== now) blind++;
        if (pitch > 35 !== low && (low = !low)) looks++;
        if (now && player.onGround && memory.get(0, floor, first).name === now) knows++;
    };
    await body.takeControl();
    let left = states;
    const ctx = { body, check() {}, nextState: () => left-- < 0 || blind || knows > 10 ? Promise.reject(new Error(blind ? 'it left the ground' : knows ? 'saw it' : 'too long')) : body.nextState() };
    try {
        const { reason } = await travel(ctx, () => ({ x: goal[0] + 0.5, y: goal[1], z: goal[2] + 0.5, radius: 0.6 }));
        return { reason, blind, looks, trace: body.trace };
    } catch (error) {
        return { reason: error.message, blind, looks, trace: body.trace };
    } finally {
        body.stop();
    }
}

const PLACES = [{ drop: 2 }, { drop: 3 }, { gap: 1 }, { gap: 2 }, { gap: 3 }];
const nameOf = ({ drop, gap }) => drop ? `down ${drop}` : `over a gap of ${gap}`;

for (const where of PLACES) for (const [name, block] of Object.entries(NOW)) {
    test(`${nameOf(where)}: not onto a floor that is ${name} by now`, async (t) => {
        t.mock.timers.enable({ apis: ['Date'] });
        let fell = 0;
        for (let i = 0; i < STARTS; i++) if ((await walk(t, place(where), block, { x: 0.1 + 0.9 * i / STARTS, z: 3 * i / STARTS - 1 })).blind) fell++;
        assert.equal(fell, 0, `${fell} of ${STARTS} trusted what is no longer there`);
    });
}

for (const gap of [1, 2, 3]) for (const [name, block] of Object.entries(NOW)) {
    test(`over a gap of ${gap}, begun at its edge with the view up: not onto a floor that is ${name} by now`, async (t) => {
        t.mock.timers.enable({ apis: ['Date'] });
        let fell = 0;
        for (let i = 0; i < STARTS; i++) if ((await walk(t, place({ gap }), block, { x: 0.3 + 0.4 * i / STARTS, z: 8.5 - 0.3 * i / STARTS, pitch: -80 })).blind) fell++;
        assert.equal(fell, 0, `${fell} of ${STARTS} trusted what is no longer there`);
    });
}

/** The most states in a row without moving, once it has set off. */
function halt(trace) {
    let most = 0, now = 0;
    for (const { moved } of trace.slice(trace.findIndex(state => state.moved > 0.03), -3)) most = Math.max(most, now = moved > 0.03 ? 0 : now + 1);
    return most;
}

for (const drop of [2, 3]) {
    test(`down ${drop} onto a floor that is still there: one look down on the way, no lower than needed, and no halt`, async (t) => {
        t.mock.timers.enable({ apis: ['Date'] });
        const { reason, looks, trace } = await walk(t, place({ drop }));
        assert.equal(reason, null);
        assert.equal(looks, 1);
        assert.ok(halt(trace) <= 2, `halted for ${halt(trace)} states`);
        const lowest = Math.max(...trace.map(({ pitch }) => pitch));
        assert.ok(lowest < 48, `looked ${lowest.toFixed(0)} degrees down`);
        assert.equal(nods(trace), 0);
        const down = trace.filter(({ pitch }) => pitch > 35).length;
        assert.ok(down <= 15, `the horizon was out of the picture for ${down} states`);
    });
}

test('a view that is low already is not kept low', async (t) => {
    t.mock.timers.enable({ apis: ['Date'] });
    const { reason, trace } = await walk(t, place({ drop: 3 }), null, { pitch: 75, z: -2.5 });
    assert.equal(reason, null);
    const down = trace.filter(({ pitch }) => pitch > 35).length;
    assert.ok(down <= 25, `the horizon was out of the picture for ${down} states`);
});

const MINUTES = 60 * 1000;
const learn = (memory, x, y, z, name) => memory.learn({ world: 'sim', dimension: 'overworld', types: [{ name, solid: name !== 'air' }], cells: [0, x, y, z] });
const seenAgo = {
    'seen 4 minutes ago': [false, { age: 4 * MINUTES }],
    'seen 6 minutes ago': [true, { age: 6 * MINUTES }],
    'seen a minute ago, and away in another world since': [true, { age: MINUTES, then(memory) {
        memory.enter('sim', 'the_nether');
        memory.enter('sim', 'overworld');
    } }],
    'seen a minute ago, and a block beside it changed since': [true, { age: MINUTES, then: (memory, { floor, first }) => learn(memory, 2, floor + 1, first, 'dirt') }],
    'seen a minute ago, and a block far from it changed since': [false, { age: MINUTES, then: (memory, { floor, first }) => learn(memory, 3, floor + 1, first + 8, 'dirt') }],
};
for (const [name, [look, start]] of Object.entries(seenAgo)) test(`down 3 onto a floor ${name}: ${look ? 'one look' : 'no look'}`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'] });
    const { reason, looks } = await walk(t, place({ drop: 3 }), null, start);
    assert.equal(reason, null);
    assert.equal(looks, look ? 1 : 0);
});

/** How often the view goes 8 degrees or more down and up again, or up and down, within 3 seconds. */
function nods(trace) {
    let count = 0, from = 0;
    for (let i = 0; i < trace.length; i++) {
        const pitches = trace.slice(Math.max(from, i - 60), i + 1).map(({ pitch }) => pitch);
        const now = pitches.at(-1);
        if (!pitches.some((there, at) => [1, -1].some(way => (there - now) * way >= 8 && pitches.slice(0, at).some(before => (there - before) * way >= 8)))) continue;
        count++;
        from = i;
    }
    return count;
}

/** Stairs of drops, known since a day ago, with the last tread long enough to look up again. */
function flight(drop, tread) {
    const world = new SimWorld(() => 20);
    for (let step = 0; step <= 6; step++) world.fill(-1, 30, step * tread + (step && 6), 1, 63 - step * drop, step === 6 ? 6 * tread + 34 : (step + 1) * tread + 5, 'stone');
    return { world, floor: 63 - 6 * drop, first: 6 * tread + 6, last: 6 * tread + 34, goal: [0, 64 - 6 * drop, 6 * tread + 31] };
}

for (const drop of [2, 3]) for (const tread of [2, 3, 5]) {
    test(`six drops of ${drop} on treads of ${tread}: the head does not go up between them`, async (t) => {
        t.mock.timers.enable({ apis: ['Date'] });
        const { reason, trace } = await walk(t, flight(drop, tread));
        assert.equal(reason, null);
        assert.equal(nods(trace), 0);
        assert.ok(trace.at(-1).pitch < 12, 'the view is back up some blocks after the last');
    });
}

test('onto a floor under a layer of snow it goes as quickly as onto a bare one', async (t) => {
    t.mock.timers.enable({ apis: ['Date'] });
    for (const drop of [2, 3]) {
        const bare = await walk(t, place({ drop }));
        const where = place({ drop });
        where.world.fill(-1, where.floor + 1, where.first, 1, where.floor + 1, where.last, 'snow');
        const { reason, trace } = await walk(t, where);
        assert.equal(reason, null);
        assert.ok(trace.length <= bare.trace.length + 5, `${trace.length} states, and ${bare.trace.length} without snow`);
    }
});

test('no look down where the floor is on the screen anyway, was seen minutes ago, or is one block lower', async (t) => {
    t.mock.timers.enable({ apis: ['Date'] });
    for (const [where, start] of [[{ gap: 1 }], [{ gap: 2 }], [{ gap: 3 }], [{ drop: 1 }], [{ drop: 3 }, { z: 6.5, age: 240000 }]]) {
        const { reason, trace } = await walk(t, place(where), null, start);
        assert.equal(reason, null);
        const lowest = Math.max(...trace.map(({ pitch }) => pitch));
        assert.ok(lowest < 25, `${nameOf(where)}: looked ${lowest.toFixed(0)} degrees down`);
    }
});

test('over a gap, begun at its edge with the view at the feet: the head comes up to see the other side, without a wait', async (t) => {
    t.mock.timers.enable({ apis: ['Date'] });
    for (const gap of [1, 2]) {
        const { reason, trace } = await walk(t, place({ gap }), null, { z: 8.5, pitch: 85 });
        assert.equal(reason, null);
        assert.ok(trace.findIndex(({ y }) => y > 64.1) < 20, `gap of ${gap}: jumped after ${trace.findIndex(({ y }) => y > 64.1)} states`);
    }
});
