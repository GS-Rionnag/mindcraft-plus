import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Buffer } from 'node:buffer';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { ClientBody } from '../../src/body/client_body.js';
import { Notebook } from '../../src/body/remember/notebook.js';
import { plainPlace, saysPlace } from '../../src/body/remember/places.js';
import { KeptFile } from '../../src/body/remember/store.js';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { brainAgent, until, use, withOutside } from './helpers/drivers.js';
import { SimBody, SimWorld } from './helpers/sim_body.js';

// "This is home": places the owner gave a name, what is missed there, and where the player died.

const OWN = 'single:New World#1700000000000';
const TOMS = 'server:5d41402abc4b2a76b9719d911017c592';
const MINUTE = 60 * 1000;
const HOME = [0, 64, 0];
const DOOR = { '2,64,0': 'oak_door facing=east half=lower', '2,65,0': 'oak_door facing=east half=upper' };
const BED = { '-2,64,0': 'red_bed facing=south', '-2,64,1': 'red_bed facing=south' };
const THINGS = { ...DOOR, ...BED, '0,64,3': 'furnace facing=north', '1,64,3': 'chest facing=north joined=east', '2,64,3': 'chest facing=north joined=west' };

const opened = [];
function folder(t) {
    const dir = mkdtempSync(path.join(tmpdir(), 'mindcraft-home-'));
    t.after(async () => {
        await Promise.all(opened.splice(0).map(notes => notes.saved()));
        rmSync(dir, { recursive: true, force: true });
    });
    return dir;
}

const kindOf = (text) => {
    const [name, ...rest] = text.split(' ');
    return { name, ...Object.fromEntries(rest.map(part => part.split('='))) };
};

/** A client with a bot that knows only what is in the folder. The time is what the test says. */
function start(t, dir, { world = OWN, dimension = 'overworld' } = {}) {
    const link = new EventEmitter();
    const notes = new Notebook(dir);
    opened.push(notes);
    const body = new ClientBody(link, notes);
    const client = {
        notes,
        /** The state the mod tells. */
        be(state = {}) { link.emit('event', { event: 'state', world, dimension, x: 0.5, y: 64, z: 0.5, dead: false, bot: false, target: null, ...state }); },
        /** Some blocks come into view, all in one message. */
        see(blocks) {
            const list = Object.entries(blocks);
            link.emit('event', { event: 'seen', world, dimension, types: list.map(([, text]) => kindOf(text)), cells: list.flatMap(([at], i) => [i, ...at.split(',').map(Number)]) });
        },
        lines: (about = '') => notes.lines(body.state, about),
        recall: (about) => notes.recall(body.state, about),
        body,
    };
    client.be();
    return client;
}
const gone = (blocks) => Object.fromEntries(Object.keys(blocks).map(at => [at, 'air']));

/** A folder in which home is known, with all that is there. */
async function known(t, things = THINGS) {
    const dir = folder(t);
    const { notes, see } = start(t, dir);
    see(things);
    assert.ok(notes.namePlace('home', HOME).done);
    assert.deepEqual(notes.news, []);
    await notes.saved();
    return dir;
}

test('a door that went while it was away is told once, and what is still there is not', async t => {
    const dir = await known(t);
    const { notes, see, lines } = start(t, dir);
    see({ ...THINGS, ...gone(DOOR) });
    see(gone(DOOR));
    assert.deepEqual(notes.news, ['At "home" the oak_door at (2, 64, 0) is gone.']);
    assert.equal(lines().match(/CHANGED: At "home" the oak_door/g).length, 1);
    await notes.saved();
    const next = start(t, dir);
    next.see({ ...THINGS, ...gone(DOOR) });
    assert.deepEqual(next.notes.news, []);
});

test('what came into view before the mod said which world this is counts too', async t => {
    const dir = await known(t);
    /** The game connects, and the first glance is told before the state. */
    const connect = (blocks, vision = {}) => {
        const link = Object.assign(new EventEmitter(), { giveUp() {} }), notes = new Notebook(dir);
        opened.push(notes);
        new ClientBody(link, notes);
        link.emit('connected', { player: 'Me', ...vision });
        const list = Object.entries(blocks);
        link.emit('event', { event: 'seen', world: OWN, dimension: 'overworld', types: list.map(([, text]) => kindOf(text)), cells: list.flatMap(([at], i) => [i, ...at.split(',').map(Number)]) });
        for (let i = 0; i < 2; i++) link.emit('event', { event: 'state', world: OWN, dimension: 'overworld', x: 0.5, y: 64, z: 0.5, dead: false, bot: false, target: null });
        return notes;
    };
    const day = async (...how) => {
        const notes = connect(...how);
        await notes.saved();
        return notes.news.map(text => text.replace(/ at \(.*/, ''));
    };
    assert.deepEqual(await day(gone(DOOR), { see_all: true, vision_id: 1 }), [], 'nothing of see-all');
    assert.deepEqual(await day(gone(DOOR)), ['At "home" the oak_door']);
    assert.deepEqual(await day(DOOR), [], 'somebody put in another, which it learns');
    assert.deepEqual(await day(gone(DOOR)), ['At "home" the oak_door']);
});

test('each thing is told once, whichever half is seen first, and one that is another kind now is told as that', async t => {
    const dir = await known(t);
    const { notes, see } = start(t, dir);
    see({ '-2,64,1': 'air' });
    see({ '-2,64,0': 'air', '1,64,3': 'air', '2,64,3': 'air' });
    see({ '2,64,0': 'iron_door half=lower', '2,65,0': 'iron_door half=upper' });
    assert.deepEqual(notes.news, ['At "home" the red_bed at (-2, 64, 1) is gone.', 'At "home" the chest at (1, 64, 3) is gone.', 'At "home" the oak_door at (2, 64, 0) is now iron_door.']);
});

test('what was open is shut, a furnace burns and copper goes green: none of that is a change', async t => {
    const copper = { '3,64,3': 'waxed_copper_door half=lower', '3,65,3': 'waxed_copper_door half=upper', '4,64,4': 'copper_chest facing=north' };
    const { notes, see } = start(t, await known(t, { ...THINGS, ...copper }));
    see({ '2,64,0': 'oak_door facing=east half=lower open=true', '0,64,3': 'furnace facing=north lit=true', '3,64,3': 'oxidized_copper_door half=lower', '4,64,4': 'weathered_copper_chest facing=north' });
    assert.deepEqual(notes.news, []);
});

test('it says nothing of a change that it watched, and does of one behind its back', t => {
    t.mock.timers.enable({ apis: ['Date'], now: 1766700000000 });
    const { notes, see } = start(t, null);
    notes.namePlace('home', HOME);
    see(THINGS); // the owner built all this before its eyes
    t.mock.timers.tick(8000);
    see(DOOR);
    t.mock.timers.tick(5000);
    see(gone(DOOR));
    assert.deepEqual(notes.news, []);
    see(gone(BED));
    assert.equal(notes.news.length, 1, 'that was out of view for 13 seconds');
});

test('a house that is gone as a whole is no flood of messages, and what is not near a named place is not told', async t => {
    const many = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`${i - 4},64,5`, 'barrel']));
    const dir = await known(t, { ...many, '40,64,0': 'barrel' });
    const { notes, see, recall } = start(t, dir);
    see({ '40,64,0': 'air' });
    assert.deepEqual(notes.news, []);
    for (const at of Object.keys(many)) see({ [at]: 'air' });
    assert.equal(notes.news.length, 4);
    assert.match(notes.news[3], /More than that has changed/);
    assert.match(recall('home'), /- 8 things have changed at places with a name\.\n- CHANGED, seen .*: At "home" 8 barrels are gone: \(/);
    assert.equal(recall('home').match(/CHANGED/g).length, 1);
});

test('a barrel that is to be left alone, and a chest it looked into, are told once too', async t => {
    const dir = folder(t);
    const first = start(t, dir);
    first.see({ '3,64,0': 'barrel', '4,64,0': 'chest' });
    first.notes.noteChest({ name: 'chest', block: [4, 64, 0] }, { coal: 3 }, false);
    first.notes.forbid([3, 64, 0], 'never take from my barrel');
    first.notes.namePlace('home', HOME);
    await first.notes.saved();
    const { notes, see, lines } = start(t, dir);
    see({ '3,64,0': 'air', '4,64,0': 'air' });
    assert.equal(notes.news.length, 2);
    assert.match(notes.news[0], /barrel.*never take from my barrel.*is gone/);
    assert.match(notes.news[1], /At "home" the chest/);
    assert.equal(lines().match(/CHANGED/g).length, 2);
    assert.equal(notes.chest([4, 64, 0]), null);
});

test('a name moves with the owner\'s word, is known the next day, and can be forgotten', async t => {
    const dir = await known(t);
    const { notes, see, be, lines, recall } = start(t, dir);
    assert.match(lines(), /"home" \(0, 64, 0\), 1 blocks away/);
    be({ x: 100.5 });
    assert.doesNotMatch(lines('hello'), /- "home"/);
    assert.match(lines('hello'), /Places with a name here: "home"/);
    assert.match(lines('owner: go home!'), /- "home" \(0, 64, 0\), 100 blocks away\. Last here just now/);
    assert.match(recall('home'), /100 blocks away/);
    assert.match(notes.namePlace('My Home', [100, 64, 0]).text, /Before, that was \(0, 64, 0\)/);
    see(gone(DOOR));
    assert.deepEqual(notes.news, [], 'nobody lives there now');
    assert.ok(notes.forgetPlace('home').done);
    assert.doesNotMatch(lines('home'), /home/);
    assert.equal(notes.forgetPlace('home').done, false);
    for (const name of ['', '!?', '"', 'play.example.com']) assert.equal(notes.namePlace(name, HOME).done, false, name);
    for (let i = 0; i < 40; i++) notes.namePlace(`farm ${i}`, [i * 40, 64, 0]);
    assert.match(notes.namePlace('one more', HOME).text, /as many places/);
});

test('the places are in a file of their own, since a version that knows only chests reads the other', async t => {
    const dir = await known(t);
    const { notes, body } = start(t, dir);
    body.memory.learn({ world: OWN, dimension: 'overworld', types: [{ name: 'barrel' }], cells: [0, 7, 64, 7] });
    notes.noteChest({ name: 'barrel', block: [7, 64, 7] }, { iron_ingot: 9 }, false);
    notes.noteDeath([1, 64, 1]);
    await notes.saved();
    const [world] = readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory());
    const linesOf = (name) => new KeptFile(path.join(dir, world.name, 'overworld', name)).read().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(linesOf('seen.txt').map(({ kind, items }) => [kind, items]), [[undefined, { iron_ingot: 9 }]]);
    assert.deepEqual(new Set(linesOf('places.txt').map(({ kind }) => kind)), new Set(['thing', 'spot', 'death']));
    const next = start(t, dir);
    assert.ok(next.notes.chest([7, 64, 7]));
    assert.match(next.recall('home'), /"home"/);
    assert.match(next.recall('died'), /You died at \(1, 64, 1\)/);
});

test('it knows when the player was last there', t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 24, 12).getTime() });
    const { notes, be, lines } = start(t, null);
    notes.namePlace('home', HOME);
    be();
    assert.doesNotMatch(lines(), /Last here/);
    t.mock.timers.tick(24 * 60 * MINUTE);
    be();
    assert.match(lines(), /Last here yesterday/);
    for (let i = 0; i < 30; i++) {
        t.mock.timers.tick(MINUTE);
        be();
    }
    assert.match(lines(), /Last here yesterday/, 'not when this visit began');
});

/** The next visit to the server, after the one before is on disk. */
async function visit(t, dir, number, { name = true, ...options } = {}) {
    await Promise.all(opened.map(notes => notes.saved()));
    const client = start(t, dir, { world: `${TOMS}#${number}`, ...options });
    if (name && number === 1) client.notes.nameServer('Tom\'s server');
    return client;
}

test('on a server one thing at home shows which one it is, and what is missing there does not speak against it', async t => {
    const dir = folder(t);
    const first = await visit(t, dir, 1, { name: false });
    first.see(THINGS);
    assert.match(first.notes.namePlace('home', HOME).text, /forgotten when you leave, unless/);
    first.notes.nameServer('Tom\'s server');

    const other = await visit(t, dir, 2);
    other.see(gone(DOOR));
    other.see(gone(BED));
    other.see({ '0,64,3': 'air' });
    assert.deepEqual(other.notes.news, ['I take this to be "Tom\'s server".']);
    assert.match(other.lines('home'), /- "home"/);

    const again = await visit(t, dir, 3);
    again.see(gone(DOOR));
    again.see(BED);
    assert.deepEqual(again.notes.news.slice(1), ['At "home" the oak_door at (2, 64, 0) is gone.'], 'told once it is certain');
    const last = await visit(t, dir, 4);
    last.see({ ...BED, ...gone(DOOR) });
    assert.equal(last.notes.news.length, 1);
});

test('a double door is stolen on a server: home stays known, the theft is told, and so is what is in the chests', async t => {
    const doors = { ...DOOR, '2,64,1': 'oak_door facing=east half=lower', '2,65,1': 'oak_door facing=east half=upper' };
    for (const now of ['air', 'iron_door facing=east half=lower']) {
        const dir = folder(t);
        const first = await visit(t, dir, 1);
        first.see({ ...THINGS, ...doors, '3,64,0': 'chest', '-3,64,-3': 'barrel' });
        first.notes.namePlace('home', HOME);
        first.notes.noteChest({ name: 'chest', block: [3, 64, 0] }, { iron_ingot: 20 }, false);
        first.notes.noteChest({ name: 'barrel', block: [-3, 64, -3] }, { coal: 20 }, false);
        const next = await visit(t, dir, 2);
        next.see(Object.fromEntries(Object.keys(doors).map(at => [at, now])));
        next.see(gone(BED));
        assert.equal(next.notes.news.length, 1);
        assert.match(next.lines('home'), /- "home"/);
        assert.ok(next.notes.chest([3, 64, 0]));
        next.see({ '3,64,0': 'chest' });
        assert.equal(next.notes.news.filter(text => /the oak_door at .* is (gone|now iron_door)/.test(text)).length, 2, next.notes.news.join('\n'));
        assert.match(next.lines('home'), /- "home"/);
        assert.deepEqual(next.notes.chest([3, 64, 0]).items, { iron_ingot: 20 });
    }
});

test('chests that are gone set the name aside, and one thing that is where it was brings it back', async t => {
    const dir = folder(t);
    const first = await visit(t, dir, 1);
    first.see({ ...THINGS, '40,64,0': 'chest', '50,64,0': 'chest' });
    first.notes.namePlace('home', HOME);
    for (const x of [40, 50]) first.notes.noteChest({ name: 'chest', block: [x, 64, 0] }, { coal: 1 }, false);
    const next = await visit(t, dir, 2);
    next.see({ '40,64,0': 'air' });
    next.see({ '50,64,0': 'air' });
    assert.match(next.notes.news[1], /does not look like/);
    next.see(gone(DOOR));
    next.see(BED);
    assert.match(next.notes.news[2], /This is "Tom's server" after all/);
    assert.equal(next.notes.news[3], 'At "home" the oak_door at (2, 64, 0) is gone.');
    assert.match(next.lines('home'), /- "home"/);
});

test('a home that the owner moved on a server stays moved, and what an agent named does not win over the owner', async t => {
    for (const again of [false, true]) {
        const dir = folder(t);
        const first = await visit(t, dir, 1);
        first.see(THINGS);
        first.notes.namePlace('home', HOME);
        first.notes.namePlace('farm', [300, 64, 0], 'Claude');
        first.notes.namePlace('mine', [600, 64, 0]);
        const second = await visit(t, dir, 2);
        if (again) second.notes.nameServer('Tom\'s server');
        assert.ok(second.notes.namePlace('home', [5000, 64, 5000]).done);
        assert.ok(second.notes.namePlace('farm', [900, 64, 0]).done);
        assert.equal(second.notes.namePlace('mine', [700, 64, 0], 'Claude').done, false);
        const { lines } = await visit(t, dir, 3);
        assert.match(lines('home'), /- "home" \(5000, 64, 5000\)/);
        assert.match(lines('farm'), /- "farm" \(900, 64, 0\)/);
        assert.match(lines('mine'), /- "mine" \(600, 64, 0\)/);
    }
});

test('the owner can forget a place on a server before anything there was seen', async t => {
    for (const anew of [false, true]) for (const seen of [false, true]) {
        const dir = folder(t);
        const first = await visit(t, dir, 1);
        first.see(THINGS);
        first.notes.namePlace('home', HOME);
        const second = await visit(t, dir, 2);
        if (anew) second.notes.namePlace('home', [5000, 64, 5000]);
        assert.equal(second.notes.forgetPlace('home', 'Claude').done, false);
        assert.ok(second.notes.forgetPlace('home').done);
        assert.doesNotMatch(second.lines('home'), /"home"/);
        if (seen) second.see(BED);
        assert.doesNotMatch(second.lines('home'), /"home"/);
        const third = await visit(t, dir, 3);
        assert.doesNotMatch(third.lines('home'), /"home"/);
        assert.ok(third.notes.namePlace('home', HOME).done);
        assert.match((await visit(t, dir, 4)).lines('home'), /- "home"/);
    }
});

test('a home that was forgotten or moved stays so when the owner stands in the empty old house', async t => {
    for (const change of [notes => notes.forgetPlace('home'), notes => notes.namePlace('home', [40, 64, 0]), notes => notes.namePlace('home', [5000, 64, 5000])]) {
        const dir = folder(t), barrels = { '3,64,0': 'barrel', '3,64,2': 'barrel' };
        const first = await visit(t, dir, 1);
        first.see(barrels);
        first.notes.namePlace('home', HOME);
        for (const z of [0, 2]) first.notes.noteChest({ name: 'barrel', block: [3, 64, z] }, { coal: 1 }, false);
        const second = await visit(t, dir, 2);
        second.see(gone(barrels));
        assert.ok(change(second.notes).done);
        second.see(gone(barrels));
        assert.deepEqual(second.notes.news, ['I take this to be "Tom\'s server".']);
        const expected = second.lines('home').includes('- "home"');
        const third = await visit(t, dir, 3);
        assert.doesNotMatch(third.lines('home'), /"home" \(0, 64, 0\)/);
        assert.equal(third.lines('home').includes('- "home"'), expected);
    }
});

test('a door that was put back while the bot was away is no longer said to be gone, whatever it sees first', async t => {
    for (const order of [[DOOR, BED], [BED, DOOR]]) {
        const dir = folder(t);
        const first = await visit(t, dir, 1);
        first.see(THINGS);
        first.notes.namePlace('home', HOME);
        const second = await visit(t, dir, 2);
        second.see({ ...BED, ...gone(DOOR) });
        assert.match(second.recall('changed'), /oak_door .* is gone/);
        const third = await visit(t, dir, 3);
        for (const blocks of order) third.see(blocks);
        assert.doesNotMatch(third.recall('changed'), /is gone/);
        const fourth = await visit(t, dir, 4);
        fourth.see({ ...BED, ...gone(DOOR) });
        assert.equal(fourth.notes.news.at(-1), 'At "home" the oak_door at (2, 64, 0) is gone.', 'it is known again');
    }
});

test('what the owner forgot stays forgotten when an agent takes the name for another place', async t => {
    for (const seen of [false, true]) for (const twice of [false, true]) {
        const dir = folder(t);
        const first = await visit(t, dir, 1);
        first.see(THINGS);
        first.notes.namePlace('home', HOME);
        const second = await visit(t, dir, 2);
        assert.ok(second.notes.forgetPlace('home').done);
        if (twice) second.notes.namePlace('home', [800, 64, 0], 'Claude');
        assert.ok(second.notes.namePlace('home', [900, 64, 0], 'Claude').done);
        if (seen) second.see(BED);
        assert.match((await visit(t, dir, 3)).lines('home'), /- "home" \(900, 64, 0\).* as Claude told you/);
    }
});

test('what changed at home can be asked for after a portal and on the next day, and for a week', async t => {
    const barrels = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`${i % 10 - 5},64,${5 + Math.floor(i / 10)}`, 'barrel']));
    const dir = await known(t, { ...THINGS, ...barrels });
    const { notes, see, be, recall } = start(t, dir);
    see(gone({ ...barrels, ...DOOR }));
    const says = /21 things have changed[^]*At "home" 20 barrels are gone/;
    assert.match(recall('what changed'), says);
    be({ dimension: 'the_nether' });
    assert.match(recall('what is gone'), /At "home" in overworld 20 barrels are gone/);
    be();
    assert.match(recall('home'), says);
    await notes.saved();
    const next = start(t, dir);
    assert.match(next.recall('home'), says);
    assert.match(next.lines(), /Things that changed at such places: 21\./);
    next.see(DOOR);
    assert.match(next.recall('home'), /20 things have changed/, 'the door is back');
    await next.notes.saved();
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 8 * 24 * 60 * MINUTE });
    assert.doesNotMatch(start(t, dir).recall('home'), /changed|CHANGED/);
});

test('only messages that were sent count against a flood', async t => {
    const barrels = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`${i - 5},64,5`, 'barrel']));
    const dir = await known(t, barrels);
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const { notes, see } = start(t, dir);
    see(barrels);
    notes.forbid([-2, 64, 5], 'leave it alone');
    t.mock.timers.tick(MINUTE);
    for (const at of Object.keys(barrels)) see({ [at]: 'air' });
    assert.equal(notes.news.filter(text => /More than that/.test(text)).length, 1);
    assert.equal(notes.news.filter(text => /^At "home"/.test(text)).length, 3);

    const other = start(t, await known(t, { '3,64,0': 'barrel' }));
    for (let i = 0; i < 40; i++) {
        other.see({ '3,64,0': 'barrel' });
        t.mock.timers.tick(75000);
        other.see({ '3,64,0': 'air' });
        t.mock.timers.tick(75000);
    }
    assert.ok(other.notes.news.length <= 11, `${other.notes.news.length} times in 100 minutes`);
});

test('a damaged file of places costs no home, brings none back, and the owner reads of it', async t => {
    t.mock.method(console, 'error', () => {});
    const damages = [raw => raw.subarray(0, raw.length / 2), () => '', raw => Buffer.alloc(raw.length)];
    const changes = [
        [() => {}, /- "home" \(0, 64, 0\)/],
        [notes => notes.namePlace('home', [500, 64, 0]), /- "home" \(500, 64, 0\)/],
        [notes => notes.forgetPlace('home'), /^((?!- "home")[^])*$/],
    ];
    for (const damage of damages) for (const [change, expected] of changes) {
        const dir = await known(t);
        const { notes } = start(t, dir);
        change(notes);
        await notes.saved();
        const [world] = readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory());
        const file = path.join(dir, world.name, 'overworld', 'places.txt');
        writeFileSync(file, damage(readFileSync(file)));
        const next = start(t, dir);
        assert.match(next.lines('home'), expected);
        assert.equal(next.notes.news.filter(text => /places\.txt\) were damaged, so I took the copy/.test(text)).length, 1);
        await next.notes.saved();
        assert.deepEqual(start(t, dir).notes.news, [], 'said once');
        for (const end of ['', '.old']) writeFileSync(file + end, 'nothing');
        assert.match(start(t, dir).notes.news.join(), /no good copy/);
    }
});

test('a line of a kind it does not know is left as it is', async t => {
    const dir = await known(t);
    const [world] = readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory());
    const file = new KeptFile(path.join(dir, world.name, 'overworld', 'places.txt'));
    const remark = '{"kind":"remark","text":"from  a later version"}';
    file.save(`${remark}\n${file.read()}`);
    await file.saved();
    const { notes, lines } = start(t, dir);
    assert.match(lines('home'), /- "home"/);
    notes.namePlace('mine', [100, 64, 0]);
    await notes.saved();
    assert.ok(file.read().split('\n').includes(remark));
    assert.match(file.read(), /"mine"/);
});

test('the place that was spoken of comes first, and the longest name before the shorter ones', t => {
    const { notes, lines } = start(t, null);
    notes.namePlace('mine', HOME);
    notes.namePlace('home', [50, 64, 0]);
    notes.namePlace('old home', [200, 64, 0]);
    assert.match(lines('go to old home').split('\n')[1], /^- "old home"/);
    assert.match(lines('go home').split('\n')[1], /^- "home"/);
    assert.match(lines('hello').split('\n')[1], /^- "mine"/);
});

test('a name is found by whole words, in every script', t => {
    for (const words of ['who messed with this door?', 'who met you there?', 'homeless']) assert.equal(saysPlace(words, 'home'), false, words);
    for (const [words, name] of [['this is home!', 'My Home'], ['go to the iron-farm now', 'iron farm'], ['go to the ironfarm', 'iron farm'], ['ここは家です', '家'], ['cafe\u0301 is here', 'caf\u00e9']]) assert.ok(saysPlace(words, name), words);
    assert.notEqual(plainPlace('\u0e1b\u0e48\u0e32'), plainPlace('\u0e1b\u0e49\u0e32'), 'forest and aunt');
    const said = 'this is the big house beside the river on the hill north';
    assert.ok(saysPlace(said, said.slice(8)), 'cut off at the end of a word');
    assert.ok(saysPlace('家'.repeat(60), '家'.repeat(50)));
    const { notes } = start(t, null);
    const long = 'the place behind the two hills where the river bends';
    assert.ok(notes.namePlace(long, HOME).done);
    assert.ok(notes.forgetPlace(long).done);
});

test('a door that breaks in view just after home got its name is not told', t => {
    t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
    const { notes, see } = start(t, null);
    see(DOOR);
    notes.namePlace('home', HOME);
    t.mock.timers.tick(3000);
    see(gone(DOOR));
    assert.deepEqual(notes.news, []);
});

test('where it died comes from its own death, and is known in the next dimension and the next day', async t => {
    const dir = folder(t);
    const first = start(t, dir, { dimension: 'the_nether' });
    for (const x of [10, 20, 30, 40]) {
        first.be({ x: x + 0.7, y: 31.2, z: -4.5 });
        first.be({ x: x + 0.7, y: 31.2, z: -4.5, dead: true });
        first.be({ x: x + 0.7, y: 31.2, z: -4.5, dead: true });
        await new Promise(resolve => { setTimeout(resolve, 2); });
    }
    assert.match(first.lines('hello'), /- You died at \(40, 31, -5\), \d+ blocks away, just now\. If you dropped things there, they last 5 minutes/, 'they may have kept them');
    await first.notes.saved();
    const next = start(t, dir);
    assert.match(next.lines('hello'), /You died at \(40, 31, -5\), in the_nether/);
    assert.equal(next.recall('where did I die?').match(/You died/g).length, 3, 'the last three');
    assert.equal(start(t, dir, { world: 'single:Other#5' }).lines('died'), '');
});

test('of a death in the void it does not say that things lie there', t => {
    for (const [dimension, y, in_void] of [['overworld', -70, true], ['overworld', -60, false], ['the_nether', -5, true], ['the_end', -5, true], ['the_end', 5, false]]) {
        const { be, lines, recall } = start(t, null, { dimension });
        be({ y });
        be({ y, dead: true });
        for (const text of [lines(), recall('died')]) {
            assert.equal(/in the void, where nothing can be fetched/.test(text), in_void, `${dimension} ${y}: ${text}`);
            assert.equal(/they last 5 minutes/.test(text), !in_void);
        }
    }
});

test('asked for home in the Nether it says in which dimension that is', async t => {
    const dir = folder(t);
    const first = await visit(t, dir, 1);
    first.notes.namePlace('home', HOME);
    first.notes.namePlace('farm', [50, 64, 0], 'Claude');
    first.be({ dimension: 'the_nether' });
    const told = /- "home" \(0, 64, 0\) is in overworld, another dimension than this\./;
    assert.match(first.lines('owner: go home'), told);
    assert.match(first.recall('home'), told);
    assert.match(first.recall('farm'), /in overworld, another dimension than this, as Claude told you/);
    assert.doesNotMatch(first.lines('hello'), /"home"/);
    const next = await visit(t, dir, 2, { dimension: 'the_nether' }); // when the server is a guess
    assert.match(next.lines('go home'), told);
    assert.match(next.notes.namePlace('home', [7, 64, 7]).text, /The one in overworld stays too/);
    assert.match(next.lines('go home'), /- "home" \(7, 64, 7\), [^]*- "home" \(0, 64, 0\) is in overworld/);
    next.be({ dimension: 'overworld' });
    assert.match(next.lines('go home'), /- "home" \(0, 64, 0\), 1 blocks away/);
    assert.ok(next.notes.forgetPlace('home').done);
    next.be({ dimension: 'the_nether' });
    assert.doesNotMatch(next.lines('go home'), told, 'it was forgotten there');
});

test('a bot that is started while the player is dead does not know when or where that was', t => {
    const { be, notes, lines } = start(t, null);
    notes.namePlace('home', HOME);
    notes.enter(OWN, 'the_end');
    be({ dead: true, world: 'single:Other#5' });
    assert.doesNotMatch(lines('died'), /You died/);
});

// ---- who may give a name ----

test('the owner\'s own word names a place, where they were when they said it, and nothing else does', async () => {
    await withOutside(async t => {
        const agent = brainAgent(t);
        const { notes } = t.body;
        const turn = async (begin, ...answers) => {
            const count = agent.asked.length;
            begin();
            for (const [i, answer] of [...answers, 'Fine.'].entries()) {
                await until(t.body, () => agent.asked.length > count + i);
                agent.asked[count + i].answer(answer);
            }
            await until(t.body, () => !agent.period.turns);
        };
        const name = (word) => use('rememberPlace', { name: word });
        await turn(() => agent.handleMessage('system', 'Tom wrote: this is home'), name('home'));
        assert.equal(notes._spots().length, 0);
        assert.match(agent.told.join('\n'), /Only the owner gives places a name/);
        await turn(() => agent.hear('owner', 'what does that sign say?'), name('Tom\'s house'));
        assert.equal(notes._spots().length, 0);
        assert.match(agent.told.join('\n'), /did not say "Tom's house"/);
        await turn(() => {
            agent.hear('owner', 'This is HOME!');
            t.body.state = { ...t.body.state, x: t.body.state.x + 30 }; // they walk on while the model thinks
        }, name('home'));
        assert.deepEqual(notes._spots().map(({ at, by }) => ({ at, by })), [{ at: [0, 64, 0], by: null }]);
        assert.ok(agent.said.some(text => /"home" is here from now on, at \(0, 64, 0\)/.test(text)), 'read back by the program');
        await turn(() => agent.hear('owner', 'forget home'), use('forgetPlace', { name: 'home' }));
        assert.equal(notes._spots().length, 0);
    });
});

test('an outside agent can name a place, marked as told by it, and not change one of the owner\'s', async () => {
    await withOutside(async ({ outside, claude, body }) => {
        const said = [];
        body.say = text => Promise.resolve(said.push(text));
        body.notes.namePlace('home', [50, 64, 0]);
        for (const tool of ['rememberPlace', 'forgetPlace']) assert.match((await outside.call(claude, tool, { name: 'Home' })).text, /Only they can change that/);
        assert.equal((await outside.call(claude, 'rememberPlace', { name: 'farm' })).error, false);
        assert.match(said[0], /^\[Claude\] "farm" is here/);
        assert.match((await outside.call(claude, 'recall', { about: 'farm' })).text, /<game_data[^]*"farm" \(0, 64, 0\).*as Claude told you/);
        assert.equal(body.has_control, false);
    });
});

// ---- the proof: it walks home in a made-up world and sees only what is in view ----

const HOUSE = [0, 64, 30];
const IN_HOUSE = { bed: [[2, 64, 32], [2, 64, 33]], chest: [[-2, 64, 33]], furnace: [[-3, 64, 32]], barrel: [[3, 64, 28]], door: [[0, 64, 26], [0, 65, 26]] };
const CHANGES = [['door'], ['bed'], ['chest'], ['furnace'], ['barrel'], ['door', 'spruce_door facing=south'], ['chest', 'barrel'], ['bed', 'blue_bed facing=south'], ['furnace', 'dirt'], ['door', 'stone']];
const FROM = [[0, -8], [30, 10], [-30, 14], [20, 0], [-18, -4]];

function houseWorld() {
    const world = new SimWorld();
    world.fill(-5, 64, 26, 5, 65, 35, 'stone');
    world.fill(-4, 64, 27, 4, 65, 34, 'air');
    for (const [y, half] of [[64, 'lower'], [65, 'upper']]) world.set(0, y, 26, `oak_door facing=south half=${half} open=false`);
    for (const at of IN_HOUSE.bed) world.set(...at, 'red_bed facing=south');
    world.set(...IN_HOUSE.chest[0], 'chest facing=north');
    world.set(...IN_HOUSE.furnace[0], 'furnace facing=north');
    world.set(...IN_HOUSE.barrel[0], 'barrel');
    return world;
}

/** A day on which it comes home from somewhere. Returns {news, saw}: what it told the owner, and whether a block came into view. */
async function comeHome(t, dir, world, [x, z], expected = 'done') {
    const notes = new Notebook(dir);
    const body = new SimBody(world, { x: x + 0.5, y: 64, z: z + 0.5, yaw: Math.atan2(x, 30 - z) * 180 / Math.PI }, notes);
    t.after(() => body.stop());
    const { status, message } = await new TaskRunner(body, TASKS).run('goTo', { target: { block_loc: HOUSE }, closeness: 1 });
    assert.equal(status, expected, message);
    await notes.saved();
    body.stop();
    return { notes, news: notes.news, saw: at => !!body.memory.get(...at) };
}

test('10 of 10 changes are told, once, and 20 visits with none are silent', { timeout: 1200000 }, async t => {
    const base = folder(t);
    // from the first place the barrel next to the door stays just off the screen
    const { notes: first } = await comeHome(t, base, houseWorld(), FROM[1]);
    assert.match(first.namePlace('home', HOUSE).text, /I know 5/);
    await first.saved();

    const told = await Promise.all(CHANGES.map(async ([thing, now], i) => {
        const dir = folder(t);
        cpSync(base, dir, { recursive: true });
        const world = houseWorld();
        for (const [at, half] of IN_HOUSE[thing].map((at, j) => [at, j ? 'upper' : 'lower'])) world.set(...at, now ? `${now}${now.includes('door') ? ` half=${half} open=false` : ''}` : 'air');
        const expected = now === 'stone' ? 'failed' : 'done'; // nobody gets in where the door was walled up, but it is seen from outside
        // it does not look for changes: one that no way home shows is told on the first day that shows it
        for (let visit = 0; visit < FROM.length; visit++) {
            const { news, saw } = await comeHome(t, dir, world, FROM[(i + visit) % FROM.length], expected);
            if (!IN_HOUSE[thing].some(saw)) {
                assert.deepEqual(news, [], `${thing}: told and not seen`);
                continue;
            }
            const again = await comeHome(t, dir, world, FROM[(i + visit + 1) % FROM.length], expected);
            return { news, visit, again: again.news };
        }
        return { news: [], again: [] };
    }));
    if (process.env.REPEAT) console.log(told.map(({ news, visit }) => `visit ${visit + 1}: ${news}`).join('\n'));
    for (const [i, { news, again }] of told.entries()) {
        assert.equal(news.length, 1, `${CHANGES[i]}: ${news}`);
        assert.match(news[0], new RegExp(`^At "home" the \\w*${CHANGES[i][0]} `));
        assert.deepEqual(again, [], 'only once');
    }

    const world = houseWorld();
    for (let visit = 0; visit < 20; visit++) assert.deepEqual((await comeHome(t, base, world, FROM[visit % FROM.length])).news, [], `visit ${visit + 1}`);
});
