import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { Notebook } from '../../src/body/remember/notebook.js';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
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
async function day(t, dir, { boxes, name = 'chest', blocks = {}, yaw = 0, before = () => {} }, ...tasks) {
    const world = new SimWorld();
    for (const at of Object.keys(boxes)) world.set(...at.split(',').map(Number), name);
    for (const [at, text] of Object.entries(blocks)) world.set(...at.split(',').map(Number), text);
    const notes = new Notebook(dir);
    const body = new SimChests(world, { yaw }, boxes, notes);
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
