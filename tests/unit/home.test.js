import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { ClientBody } from '../../src/body/client_body.js';
import { Notebook } from '../../src/body/remember/notebook.js';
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
    assert.equal(recall('home').match(/CHANGED/g).length, 8);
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

test('on a server the things at home show which one it is, and a guess changes nothing', async t => {
    const dir = folder(t);
    const first = start(t, dir, { world: `${TOMS}#1` });
    first.see(THINGS);
    assert.match(first.notes.namePlace('home', HOME).text, /forgotten when you leave, unless/);
    first.notes.nameServer('Tom\'s server');
    await first.notes.saved();

    const other = start(t, dir, { world: `${TOMS}#2` }); // another world behind the same address
    other.see(gone(DOOR));
    assert.deepEqual(other.notes.news, ['I take this to be "Tom\'s server".'], 'one thing says little');
    other.see(gone(BED));
    assert.match(other.notes.news[1], /does not look like "Tom's server"/);
    assert.doesNotMatch(other.lines('home'), /"home"/);
    await other.notes.saved();

    const again = start(t, dir, { world: `${TOMS}#3` });
    assert.match(again.lines('home'), /- "home"/);
    again.see(gone(DOOR));
    again.see(BED);
    assert.deepEqual(again.notes.news.slice(1), ['At "home" the oak_door at (2, 64, 0) is gone.'], 'told once it is certain');
    await again.notes.saved();
    const last = start(t, dir, { world: `${TOMS}#4` });
    last.see({ ...BED, ...gone(DOOR) });
    assert.equal(last.notes.news.length, 1);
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
    assert.match(first.lines('hello'), /- You died at \(40, 31, -5\), \d+ blocks away, just now\. What you dropped there lasts 5 minutes/);
    await first.notes.saved();
    const next = start(t, dir);
    assert.match(next.lines('hello'), /You died at \(40, 31, -5\), in the_nether/);
    assert.equal(next.recall('where did I die?').match(/You died/g).length, 3, 'the last three');
    assert.equal(start(t, dir, { world: 'single:Other#5' }).lines('died'), '');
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
    const { notes: first } = await comeHome(t, base, houseWorld(), FROM[0]);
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
