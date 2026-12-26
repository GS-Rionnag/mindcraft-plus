import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { Notebook } from '../../src/body/remember/notebook.js';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { SeeingBody } from './helpers/seeing_body.js';
import { SimChests } from './helpers/sim_chests.js';
import { SimWorld } from './helpers/sim_body.js';

// "Get me iron", in a made-up world with chests. The body sees only what is in view and has to walk. A day is a run of
// the bot: the next one begins with nothing but the files of the one before.

const HERE = { x: 0.5, y: 64, z: 0.5 };
const chestAt = (...at) => ({ name: 'chest', block: at });

function folder(t) {
    const dir = mkdtempSync(path.join(tmpdir(), 'mindcraft-notes-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

const PLACES = [[-6, 5], [6, 6], [-7, -5], [8, -6], [0, -9]];
const FOURTH = '8,64,-6';

/** Runs tasks in a world with chests, as on one day. The notes are read from dir, and nothing else is known at first. */
async function day(t, dir, { boxes, name = 'chest', blocks = {}, yaw = 0, start = {}, before = () => {} }, ...tasks) {
    const world = new SimWorld();
    for (const at of Object.keys(boxes)) world.set(...at.split(',').map(Number), name);
    for (const [at, text] of Object.entries(blocks)) world.set(...at.split(',').map(Number), text);
    const notes = new Notebook(dir);
    const body = new SimChests(world, { yaw, ...start }, boxes, notes);
    t.after(() => body.stop());
    await before(notes, body);
    const results = [];
    for (const [task, params] of tasks) results.push(await new TaskRunner(body, TASKS).run(task, params));
    await notes.saved();
    body.stop();
    return { body, notes, results, opened: body.opened, iron: body.count('iron_ingot'), ticks: body.trace.length };
}

const five = (iron = 20) => Object.fromEntries(PLACES.map(([x, z], i) => [`${x},64,${z}`, i === 3 && iron ? [{ slot: 4, name: 'iron_ingot', count: iron }] : [{ slot: 0, name: 'dirt', count: 9 }]]));
/** The other chests may have been filled since. */
const hourLater = (notes) => notes.near(HERE).forEach(note => { note.seen_at -= 60 * 60 * 1000; });
const GET_IRON = ['takeFromChest', { items: { iron_ingot: 5 } }];

test('it looks into some chests for iron, is started again, and goes straight to the right one', async t => {
    for (let round = 0; round < Number(process.env.REPEAT ?? 2); round++) {
        const yaw = round * 120;
        const dir = folder(t);
        const first = await day(t, dir, { boxes: five(), yaw }, GET_IRON);
        assert.equal(first.results[0].status, 'done', first.results[0].message);
        assert.equal(first.opened.at(-1), FOURTH);
        const next = await day(t, dir, { boxes: five(15), yaw }, GET_IRON);
        assert.equal(next.results[0].status, 'done', next.results[0].message);
        assert.deepEqual(next.opened, [FOURTH]);
        if (process.env.REPEAT) console.log(`round ${round + 1}: ${first.opened.length} opened in ${first.ticks / 20} s, then ${next.opened.length} in ${next.ticks / 20} s`);
        assert.equal(next.iron, 5);
        assert.equal(next.notes.chest([8, 64, -6]).items.iron_ingot, 10, 'what is left is noted');
    }
});

test('iron that is gone is said once, and the note corrected', async t => {
    const dir = folder(t);
    await day(t, dir, { boxes: five() }, GET_IRON);
    const next = await day(t, dir, { boxes: five(0) }, GET_IRON, GET_IRON);
    const [once, twice] = next.results;
    assert.equal(next.opened[0], FOURTH);
    assert.equal(once.status, 'failed');
    assert.match(once.message, /There is no iron_ingot in the chest at \(8, 64, -6\) any more\. You saw some there/);
    assert.doesNotMatch(twice.message, /any more/);
    assert.equal(next.opened.filter(at => at === FOURTH).length, 1, 'it does not look again at what it just saw');
});

test('a chest that is gone is said to be, and another is found', async t => {
    const dir = folder(t);
    await day(t, dir, { boxes: five() }, GET_IRON);
    const boxes = { '-6,64,5': [{ slot: 0, name: 'iron_ingot', count: 9 }] };
    const next = await day(t, dir, { boxes, before: hourLater }, GET_IRON);
    assert.equal(next.results[0].status, 'done', next.results[0].message);
    assert.match(next.results[0].message, /The chest at \(8, 64, -6\) is gone/);
    assert.equal(next.notes.chest([8, 64, -6]), null);
});

test('the owner\'s barrel stays shut, whoever asks, and it says why', async t => {
    const at = '4,64,5', boxes = { [at]: [{ slot: 0, name: 'iron_ingot', count: 30 }] };
    const asks = [GET_IRON, ['takeFromChest', { items: { iron_ingot: 1 }, chest: { block_loc: [4, 64, 5] } }], ['viewChest', { chest: { block_loc: [4, 64, 5] } }], ['viewChest', {}],
        ['collectBlocks', { type: 'barrel', num: 1 }]];
    const { opened, results, body } = await day(t, folder(t), { boxes, name: 'barrel', before: async (notes, body) => {
        while (!body.memory.get(4, 64, 5)) await body.nextState();
        assert.ok(notes.forbid([4, 64, 5], 'never take from my barrel').done);
    } }, ...asks);
    assert.deepEqual(opened, []);
    assert.equal(body.world.kind(4, 64, 5).seen.name, 'barrel');
    for (const { status, message } of results) {
        assert.equal(status, 'failed');
        assert.match(message, /never take from my barrel/);
    }
});

test('a chest further away is left to the model, with what it held', async t => {
    const dir = folder(t);
    const { results } = await day(t, dir, { boxes: { '4,64,5': [{ slot: 0, name: 'dirt', count: 1 }] }, before: notes => notes.noteChest(chestAt(300, 70, -44), { iron_ingot: 6 }, false) }, GET_IRON);
    assert.match(results[0].message, /further away: chest \(300, 70, -44\), 301 blocks away: a few iron_ingot/);
});

test('the owner takes over while a chest is open: what it saw is noted, and is in doubt once they were at it', async t => {
    const world = new SimWorld();
    world.set(0, 64, 3, 'chest');
    const body = new SimChests(world, {}, { '0,64,3': [{ slot: 0, name: 'iron_ingot', count: 20 }] });
    t.after(() => body.stop());
    body.stop_at = 2;
    const { status } = await new TaskRunner(body, TASKS).run(...GET_IRON);
    assert.equal(status, 'interrupted');
    const { notes } = body;
    assert.equal(notes.chest([0, 64, 3]).items.iron_ingot ?? 0, body.boxes['0,64,3'].reduce((sum, { count }) => sum + count, 0), 'as it was left');
    assert.ok(notes.isFresh(notes.chest([0, 64, 3])));
    notes.doubt([0, 64, 3]);
    assert.ok(!notes.isFresh(notes.chest([0, 64, 3])));
    assert.match(notes.recall(HERE), /The owner was at it since/);
});

/** A house with a doorway in front, and a chest at the back wall inside. */
const house = () => {
    const blocks = {};
    for (let x = 5; x <= 13; x++) for (let z = 6; z <= 12; z++) for (let y = 64; y <= 67; y++) {
        const wall = x === 5 || x === 13 || z === 6 || z === 12 || y === 67;
        if (wall && !(x === 9 && z === 6 && y < 66)) blocks[`${x},${y},${z}`] = 'oak_planks';
    }
    return blocks;
};

test('from every side of a house it gets in to the chest at the back wall', async t => {
    for (let i = 0; i < 12; i++) {
        const angle = i * Math.PI / 6;
        const start = { x: 9.5 + 15 * Math.sin(angle), z: 9.5 + 15 * Math.cos(angle) };
        const { results, opened } = await day(t, folder(t), { boxes: { '9,64,11': [{ slot: 0, name: 'iron_ingot', count: 40 }] }, blocks: house(), start,
            before: notes => notes.noteChest(chestAt(9, 64, 11), { iron_ingot: 40 }, false) }, GET_IRON);
        assert.equal(results[0].status, 'done', `start ${i}: ${results[0].message}`);
        assert.deepEqual(opened, ['9,64,11']);
    }
});

test('in a row of double chests each has one note, which is right also after it was used through the other half', async t => {
    const boxes = {}, blocks = {};
    for (const [x, items] of [[-3, []], [-1, [{ slot: 0, name: 'iron_ingot', count: 40 }]], [1, []]]) {
        boxes[`${x},64,5`] = boxes[`${x + 1},64,5`] = items;
        blocks[`${x},64,5`] = 'chest facing=north joined=east';
        blocks[`${x + 1},64,5`] = 'chest facing=north joined=west';
    }
    const take = (name, count, x) => ['takeFromChest', { items: { [name]: count }, ...(x !== undefined && { chest: { block_loc: [x, 64, 5] } }) }];
    const { notes, results, opened } = await day(t, folder(t), { boxes, blocks }, take('iron_ingot', 15, -1), take('iron_ingot', 15, 0), take('gold_ingot', 1), take('gold_ingot', 1), take('iron_ingot', 10, 0), take('iron_ingot', 5));
    assert.equal(notes.near(HERE).length, 3);
    assert.equal(notes.chest([-1, 64, 5]), notes.chest([0, 64, 5]));
    assert.equal(notes.chest([0, 64, 5]).items.iron_ingot ?? 0, 0);
    assert.equal(opened.length, 5, opened.join(' ')); // the first search for gold looks into the two others, and the second into none
    assert.doesNotMatch(results.at(-1).message, /any more/);
});

test('among chests that do not open it gives up after four and says so, and sooner where there is no way in', async t => {
    const boxes = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`${i % 6 * 3 - 7},64,${4 + 3 * Math.floor(i / 6)}`, []]));
    const { results: [market], body } = await day(t, folder(t), { boxes, before: (notes, body) => { body.stuck_lid = true; } }, GET_IRON);
    assert.equal(market.status, 'failed');
    assert.match(market.message, /You did not try any others, after 4 chests that you could not open/);
    assert.ok(body.uses <= 8, `${body.uses} clicks`);

    const shut = { ...house(), '9,64,6': 'oak_planks', '9,65,6': 'oak_planks' };
    const inside = Object.fromEntries([6, 8, 10, 12].map(x => [`${x},64,9`, [{ slot: 0, name: 'iron_ingot', count: 9 }]]));
    const { results: [room] } = await day(t, folder(t), { boxes: inside, blocks: shut,
        before: notes => { for (const x of [6, 8, 10, 12]) notes.noteChest(chestAt(x, 64, 9), { iron_ingot: 9 }, false); } }, GET_IRON);
    assert.match(room.message, /You did not try any others, after 2 chests/);
});

test('it goes no further than 32 blocks from where it was asked, however the noted chests lie', async t => {
    const places = Array.from({ length: 8 }, (_, i) => [15 + 26 * i, 64, 0]);
    const boxes = Object.fromEntries(places.map(at => [at.join(), [{ slot: 0, name: 'iron_ingot', count: 1 }]]));
    const before = notes => {
        for (const at of places) notes.noteChest(chestAt(...at), { iron_ingot: 1 }, false);
        hourLater(notes);
    };
    const { results, body, opened } = await day(t, folder(t), { boxes, before }, GET_IRON);
    assert.deepEqual(opened, ['15,64,0']);
    assert.ok(body.state.x < 40, `it ended at ${body.state.x}`);
    assert.match(results[0].message, /further away: chest \(41, 64, 0\)/);
});

test('a ban on a small chest that became half of a double one keeps it shut from the other half too', async t => {
    const dir = folder(t), at = '0,64,5', items = [{ slot: 0, name: 'iron_ingot', count: 9 }];
    await day(t, dir, { boxes: { [at]: items }, blocks: { [at]: 'chest facing=north joined=false' } }, ['viewChest', { chest: { block_loc: [0, 64, 5] } }]);
    const { opened, results } = await day(t, dir, { boxes: { [at]: items, '1,64,5': items }, blocks: { [at]: 'chest facing=north joined=east', '1,64,5': 'chest facing=north joined=west' },
        before: notes => assert.ok(notes.forbid([0, 64, 5], 'never take from my chest').done) }, GET_IRON);
    assert.deepEqual(opened, []);
    assert.match(results[0].message, /never take from my chest/);
});

const glass = (x1, x2, y, z) => Object.fromEntries(Array.from({ length: x2 - x1 + 1 }, (_, i) => [`${x1 + i},${y},${z}`, 'glass']));
const IRON = [{ slot: 0, name: 'iron_ingot', count: 40 }];

test('a chest under a window at the back wall is reached from every side', async t => {
    const blocks = { ...house(), ...glass(8, 10, 65, 12) };
    for (let i = 0; i < 12; i++) {
        const angle = i * Math.PI / 6;
        const start = { x: 9.5 + 15 * Math.sin(angle), z: 9.5 + 15 * Math.cos(angle) };
        const { results, opened } = await day(t, folder(t), { boxes: { '9,64,11': IRON }, blocks, start, before: notes => notes.noteChest(chestAt(9, 64, 11), { iron_ingot: 40 }, false) }, GET_IRON);
        assert.equal(results[0].status, 'done', `start ${i}: ${results[0].message}`);
        assert.deepEqual(opened, ['9,64,11']);
    }
});

test('a double chest it cannot get to counts once, and its own chest further on is tried', async t => {
    const inside = [], boxes = { '9,64,10': inside, '10,64,10': inside, '-4,64,7': IRON };
    const blocks = { ...house(), ...glass(7, 12, 64, 6), ...glass(7, 12, 65, 6), '9,64,10': 'chest facing=north joined=east', '10,64,10': 'chest facing=north joined=west' };
    const { results: [{ status, message }], opened } = await day(t, folder(t), { boxes, blocks, start: { x: 9.5, z: -0.5 } }, GET_IRON);
    assert.equal(status, 'done', message);
    assert.deepEqual(opened, ['-4,64,7']);
});

test('it says that it remembers iron in a chest that did not open, when another one had none', async t => {
    const { results: [{ status, message }] } = await day(t, folder(t), { boxes: { '0,64,5': IRON, '5,64,5': [{ slot: 0, name: 'dirt', count: 1 }] }, before: (notes, body) => {
        notes.noteChest(chestAt(0, 64, 5), { iron_ingot: 9 }, false);
        const open = body.containerOpens.bind(body);
        body.containerOpens = () => {
            const at = body.state.target?.block?.join();
            body.stuck_lid = at === '0,64,5';
            return open();
        };
    } }, GET_IRON);
    assert.equal(status, 'failed');
    assert.match(message, /You remember iron_ingot in one that you did not get open\. The chest at \(0, 64, 5\) did not open/);
});

test('a barrel right under the ceiling is reached from the floor above', async t => {
    const blocks = house(); // its roof is the floor above, with stairs outside
    for (let i = 0; i < 4; i++) for (let y = 64; y <= 64 + i; y++) blocks[`${13 - i},${y},5`] = 'oak_planks';
    const { results: [{ status, message }] } = await day(t, folder(t), { boxes: { '9,66,11': IRON }, name: 'barrel', blocks, start: { x: 9.5, y: 68, z: 9.5 },
        before: notes => notes.noteChest({ name: 'barrel', block: [9, 66, 11] }, { iron_ingot: 40 }, false) }, GET_IRON);
    assert.equal(status, 'done', message);
});

const around = (i, n = 12, [x, z] = [9.5, 9.5]) => ({ x: x + 15 * Math.sin(i * 2 * Math.PI / n), z: z + 15 * Math.cos(i * 2 * Math.PI / n) });

test('a chest let into the floor at the back wall, and one in the fourth row, are reached from every side', async t => {
    const row = Object.fromEntries([64, 65, 66].map(y => [`9,${y},11`, 'oak_planks']));
    const high = Object.fromEntries(Object.entries(house()).map(([at, name]) => [at.replace(',67,', ',69,'), name]));
    for (let x = 5; x <= 13; x++) for (let z = 6; z <= 12; z++) for (const y of [67, 68]) if (x === 5 || x === 13 || z === 6 || z === 12) high[`${x},${y},${z}`] = 'oak_planks';
    for (const [y, blocks] of [[63, house()], [67, { ...high, ...row }], [67, row]]) await Promise.all(Array.from({ length: 6 }, async (_, i) => {
        const { results: [{ status, message }], body } = await day(t, folder(t), { boxes: { [`9,${y},11`]: IRON }, blocks, start: around(i, 6),
            before: notes => notes.noteChest(chestAt(9, y, 11), { iron_ingot: 40 }, false) }, GET_IRON);
        assert.equal(status, 'done', `at ${y}, start ${i}: ${message}`);
        assert.ok(body.trace.length < 20 * 20, `at ${y}, start ${i}: ${body.trace.length / 20} s`);
    }));
});

test('when the chest it knows in a house is no use, it finds the one near where it was asked', async t => {
    const DIRT = [{ slot: 0, name: 'dirt', count: 9 }], FULL = Array.from({ length: 27 }, (_, slot) => ({ slot, name: 'dirt', count: 64 }));
    const PUT = ['putInChest', { items: { stick: 5 } }];
    const cases = {
        empty: [{ '9,64,11': DIRT }, GET_IRON],
        gone: [{}, GET_IRON],
        'too little': [{ '9,64,11': [{ slot: 0, name: 'iron_ingot', count: 3 }] }, GET_IRON],
        full: [{ '9,64,11': FULL }, PUT],
        'gone, to put into': [{}, PUT],
    };
    await Promise.all(Object.entries(cases).flatMap(([name, [inside, task]]) => [0, 90, 180, 270].map(async yaw => {
        const { results: [{ status, message }], opened } = await day(t, folder(t), { boxes: { ...inside, '0,64,-6': name.startsWith('full') || name.includes('put') ? [] : [...IRON] }, blocks: house(), yaw,
            before: (notes, body) => {
                notes.noteChest(chestAt(9, 64, 11), { iron_ingot: 40 }, false);
                body.items = [{ slot: 0, name: 'stick', count: 5 }];
            } }, task);
        assert.equal(status, 'done', `${name}, looking to ${yaw}: ${message}`);
        assert.equal(opened.at(-1), '0,64,-6');
    })));
});

test('chests that are gone do not count as such that did not open, and are said to be gone', async t => {
    const blocks = { ...house(), ...Object.fromEntries(Object.entries(house()).map(([at, name]) => [at.replace(/^\d+/, x => 0 - x), name])) };
    const said = [];
    await Promise.all(Array.from({ length: 8 }, async (_, i) => {
        const { results: [{ status, message }] } = await day(t, folder(t), { boxes: { '0,64,-6': [...IRON] }, blocks, start: { x: 0.5 + i % 2, z: 1.5 + i }, yaw: i * 45,
            before: notes => { for (const x of [9, -9]) notes.noteChest(chestAt(x, 64, 11), { iron_ingot: 40 }, false); } }, GET_IRON);
        assert.equal(status, 'done', `start ${i}: ${message}`);
        assert.doesNotMatch(message, /cannot click|did not try/);
        said.push(message);
    }));
    assert.ok(said.some(message => /The chest at \(-?9, 64, 11\) is gone/.test(message)));

    const { results: [{ status, message }] } = await day(t, folder(t), { boxes: {}, blocks, before: notes => notes.noteChest(chestAt(9, 64, 11), { iron_ingot: 40 }, false) }, GET_IRON);
    assert.equal(status, 'failed');
    assert.match(message, /is gone/);
});

/** Switches see-all on for a body that is about to begin. */
const seeAll = (body) => {
    for (const name of ['_look', '_learn', 'learnRegion', 'view']) body[name] = SeeingBody.prototype[name];
    Object.assign(body, { sees_all: true, entities: [], parts: 0, has: new Set() });
};

test('with see-all a chest behind other blocks ends nothing, and banned barrels do not use up the tries', async t => {
    const shut = { ...house(), '9,64,6': 'oak_planks', '9,65,6': 'oak_planks' };
    const walled = await day(t, folder(t), { boxes: { '9,64,9': [], '-8,64,2': IRON }, blocks: shut, start: { x: 9.5, z: 3.5 }, before: (notes, body) => seeAll(body) }, GET_IRON);
    assert.equal(walled.results[0].status, 'done', walled.results[0].message);
    assert.deepEqual(walled.opened, ['-8,64,2']);
    assert.equal(walled.notes.near(HERE).length, 0, 'nothing of see-all is noted');

    const own = '0,64,9', banned = [[-3, 64, 3], [-1, 64, 3], [1, 64, 3], [3, 64, 3]];
    const boxes = { ...Object.fromEntries(banned.map(at => [at.join(), IRON])), [own]: IRON };
    const { results, opened } = await day(t, folder(t), { boxes, name: 'barrel', before: async (notes, body) => {
        while (banned.some(at => !body.memory.get(...at))) await body.nextState();
        for (const at of banned) assert.ok(notes.forbid(at, 'not mine').done);
        seeAll(body);
    } }, GET_IRON);
    assert.equal(results[0].status, 'done', results[0].message);
    assert.deepEqual(opened, [own]);
});
