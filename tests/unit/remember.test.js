import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Notebook, roughly, when } from '../../src/body/remember/notebook.js';
import { KeptFile } from '../../src/body/remember/store.js';
import { brainAgent, until, use, withOutside } from './helpers/drivers.js';

const HERE = { x: 0.5, y: 64, z: 0.5 };
const OWN = 'single:New World#1700000000000';
const SERVER = 'server:play.toms-place.net:25570#1766700000000';
const BARREL = [5, 64, 5];
const HOUR = 60 * 60 * 1000;

function folder(t) {
    const dir = mkdtempSync(path.join(tmpdir(), 'mindcraft-notes-'));
    t.after(async () => {
        await Promise.all(opened.splice(0).map(notes => notes.saved()));
        rmSync(dir, { recursive: true, force: true });
    });
    return dir;
}
const opened = [];

/** Notes in a world in which chests and barrels are where blocks says. */
function open(dir, { world = OWN, dimension = 'overworld', blocks = {} } = {}) {
    const notes = new Notebook(dir, (...at) => blocks[at.join()]);
    notes.enter(world, dimension);
    opened.push(notes);
    return notes;
}

const chestAt = (...at) => ({ name: 'chest', block: at });
const seen = (at, name) => ({ types: [{ name }], cells: [0, ...at] });
const allFiles = (dir) => readdirSync(dir, { recursive: true }).map(String).filter(name => statSync(path.join(dir, name)).isFile());

// ---- chests ----

test('what was in a chest is known the next day, for that world and dimension only', async t => {
    const dir = folder(t);
    const notes = open(dir);
    notes.noteChest(chestAt(3, 64, 4), { iron_ingot: 34 }, false);
    notes.enter(OWN, 'the_nether');
    assert.equal(notes.chest([3, 64, 4]), null);
    notes.noteChest(chestAt(1, 64, 1), { gold_ingot: 2 }, false);
    await notes.saved();
    const again = open(dir);
    assert.deepEqual(again.chest([3, 64, 4]).items, { iron_ingot: 34 });
    assert.equal(again.chest([1, 64, 1]), null);
    again.enter('single:New World#1800000000000', 'overworld'); // deleted, and made anew under its name
    assert.equal(again.chest([3, 64, 4]), null);
});

test('a double chest is one note, whichever half was opened', () => {
    const blocks = { '0,64,3': { name: 'chest', facing: 'north' }, '1,64,3': { name: 'chest', facing: 'north' }, '2,64,3': { name: 'chest', facing: 'east' } };
    const notes = open(null, { blocks });
    notes.noteChest(chestAt(0, 64, 3), { coal: 3 }, true);
    assert.equal(notes.chest([1, 64, 3]), notes.chest([0, 64, 3]));
    notes.noteChest(chestAt(1, 64, 3), { coal: 5 }, true);
    assert.equal(notes.near(HERE).length, 1);
    assert.equal(notes.chest([0, 64, 3]).items.coal, 5);
    assert.equal(notes.chest([2, 64, 3]), null);
});

test('a chest that is seen to be gone is forgotten at once and told once, and one that is still there is not', async t => {
    const dir = folder(t);
    const notes = open(dir);
    notes.noteChest(chestAt(3, 64, 4), { iron_ingot: 34 }, false);
    notes.see(seen([3, 64, 4], 'chest'));
    notes.see(seen([3, 65, 4], 'air'));
    assert.ok(notes.chest([3, 64, 4]));
    notes.see(seen([3, 64, 4], 'air'));
    notes.see(seen([3, 64, 4], 'air'));
    assert.equal(notes.chest([3, 64, 4]), null);
    assert.equal(notes.lines(HERE, '').match(/CHANGED/g).length, 1);
    await notes.saved();
    assert.equal(open(dir).chest([3, 64, 4]), null);
});

// ---- what the model is given ----

test('the lines say what is spoken of, in a person\'s words, and never more than ten', () => {
    const notes = open(null, { world: SERVER, blocks: Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`${i * 3},64,9`, { name: 'barrel' }])) });
    assert.match(notes.lines(HERE, 'hello'), /not said which server/);
    for (let i = 0; i < 30; i++) notes.noteChest(chestAt(3, 64, 4 + 2 * i), { iron_ingot: 34, raw_iron: 2, dirt: 60, oak_log: 100 }, false);
    for (let i = 0; i < 6; i++) assert.ok(notes.forbid([i * 3, 64, 9], `not number ${i}`).done);
    for (const z of [4, 6, 8]) notes.forget([3, 64, z]);
    const text = notes.lines(HERE, 'girish: get me iron!');
    assert.equal(text.split('\n').length, 10);
    assert.match(text, /- chest \(3, 64, 10\), 10 blocks away: about half a stack iron_ingot, a few raw_iron, seen just now\./);
    assert.doesNotMatch(text, /dirt|34/);
    assert.match(text, /not number/);
    assert.match(notes.recall(HERE, 'wood'), /oak_log/);
    assert.match(notes.recall(HERE, 'diamond'), /no chest with diamond in it, of 27/);
    assert.equal(open(null).lines(HERE, 'get me iron'), '', 'nothing remembered costs nothing');
});

test('numbers and times are as a person remembers them', () => {
    assert.deepEqual([1, 5, 20, 34, 64, 200].map(roughly), ['one', 'a few', 'some', 'about half a stack', 'about a stack', 'about 3 stacks']);
    const noon = new Date(2026, 11, 25, 12).getTime();
    assert.deepEqual([0, 0.5, 3, 20, 72].map(hours => when(noon - hours * HOUR, noon)), ['just now', '30 minutes ago', '3 hours ago', 'yesterday', '3 days ago']);
    assert.equal(when(noon + HOUR, noon), 'earlier');
});

// ---- servers ----

test('a server is known by the name the owner gives it, and what was noted before that counts for it', async t => {
    const dir = folder(t);
    const blocks = { [BARREL.join()]: { name: 'barrel' } };
    const first = open(dir, { world: SERVER, blocks });
    first.noteChest(chestAt(3, 64, 4), { iron_ingot: 34 }, false);
    first.forbid(BARREL, 'never take from my barrel');
    assert.ok(first.nameServer('Tom\'s server').done);
    assert.ok(first.chest([3, 64, 4]));
    await first.saved();
    assert.ok(open(dir, { world: SERVER, blocks }).chest([3, 64, 4]), 'the same visit after a restart of the bot');

    const next = open(dir, { world: 'server:play.toms-place.net:25570#1766800000000', blocks });
    assert.equal(next.chest([3, 64, 4]), null, 'another world may be behind the address');
    assert.ok(next.banOn(BARREL, 'barrel'), 'a ban holds until it is known which server it is');
    assert.match(next.lines(HERE, ''), /You know "Tom's server"/);
    next.noteChest(chestAt(9, 64, 9), { coal: 1 }, false);
    assert.match(next.nameServer('toms server').text, /This is "Tom's server"\. You remember 2 chests/);
    assert.ok(next.chest([3, 64, 4]) && next.chest([9, 64, 9]));

    assert.ok(next.nameServer('Bob\'s server').done, 'the owner had it wrong');
    assert.deepEqual([next.chest([3, 64, 4]), next.chest([9, 64, 9])?.items], [null, { coal: 1 }]);
    assert.equal(next.banOn(BARREL, 'barrel'), null);
    await next.saved();
    const third = open(dir, { world: 'server:10.0.0.5#1766900000000', blocks });
    third.nameServer('Tom\'s server');
    assert.ok(third.chest([3, 64, 4]) && third.banOn(BARREL, 'barrel'));
    assert.equal(third.chest([9, 64, 9]), null);
});

test('without a name the notes of a visit end with it, and the address is nowhere', async t => {
    const dir = folder(t);
    const notes = open(dir, { world: SERVER });
    notes.noteChest(chestAt(3, 64, 4), { iron_ingot: 34 }, false);
    await notes.saved();
    assert.ok(open(dir, { world: SERVER }).chest([3, 64, 4]), 'a restart of the bot does not end the visit');
    for (const name of ['play.toms-place.net', 'toms-place.net:25570', '192.168.1.7', 'localhost', '  ']) assert.equal(notes.nameServer(name).done, false, name);
    const text = [notes.lines(HERE, 'iron'), notes.recall(HERE), ...allFiles(dir).map(name => name + readFileSync(path.join(dir, name), 'utf8'))].join('\n');
    assert.doesNotMatch(text, /toms-place|25570/);
    const next = open(dir, { world: 'server:play.toms-place.net:25570#1766800000000' });
    await next.saved();
    assert.equal(readdirSync(dir).filter(name => name.startsWith('visit-')).length, 0);
    assert.match(open(null).nameServer('Home').text, /needs no name/);
});

// ---- what the owner said ----

test('a ban is kept in the owner\'s words until they lift it, and agents cannot lift it', async t => {
    const dir = folder(t);
    const blocks = { [BARREL.join()]: { name: 'barrel' }, '1,64,1': { name: 'chest' } };
    const notes = open(dir, { blocks });
    assert.match(notes.forbid([7, 64, 7], 'not that one').text, /have not seen/);
    assert.equal(notes.forbid(BARREL, null).done, false, 'nobody said it');
    assert.match(notes.forbid(BARREL, 'never take "anything"\nfrom my barrel').text, /never take "anything" from my barrel/);
    await notes.saved();
    const again = open(dir, { blocks });
    assert.equal(again.banOn(BARREL, 'barrel').words, 'never take "anything" from my barrel');
    assert.match(again.permit(BARREL, 'they said it is fine', 'Claude').text, /Only they can lift that/);
    assert.ok(again.forbid([1, 64, 1], 'leave the chest', 'Claude').done);
    assert.match(again.lines(HERE, ''), /Told by Claude: "leave the chest"/);
    assert.ok(again.permit([1, 64, 1], 'go on', 'Claude').done);
    assert.ok(again.permit(BARREL, 'you can use my barrel').done);
    await again.saved();
    const last = open(dir, { blocks });
    assert.equal(last.banOn(BARREL, 'barrel'), null);
    assert.deepEqual(last.news, []);
});

test('a ban on one half of a double chest holds for the other, and not for a chest beside it', () => {
    const blocks = { '0,64,3': { name: 'chest', facing: 'north' }, '1,64,3': { name: 'chest', facing: 'north' }, '0,64,4': { name: 'chest', facing: 'north' }, '5,64,3': { name: 'chest' }, '6,64,3': { name: 'chest' } };
    const notes = open(null, { blocks });
    notes.forbid([0, 64, 3], 'mine');
    notes.forbid([5, 64, 3], 'mine too');
    assert.ok(notes.banOn([1, 64, 3], 'chest'));
    assert.equal(notes.banOn([0, 64, 4], 'chest'), null);
    assert.ok(notes.banOn([6, 64, 3], 'chest'), 'when it is not known it stays shut');
    notes.noteChest(chestAt(6, 64, 3), {}, false);
    assert.equal(notes.banOn([6, 64, 3], 'chest'), null, 'it is a single one');
});

test('the owner may edit yours.txt: a line taken out lifts the ban and is said once, an accident lifts none', async t => {
    const dir = folder(t);
    const blocks = { [BARREL.join()]: { name: 'barrel' }, '1,64,1': { name: 'chest' } };
    const file = path.join(dir, 'yours.txt');
    const notes = open(dir, { blocks });
    notes.forbid(BARREL, 'not my barrel');
    notes.forbid([1, 64, 1], 'nor the chest');
    await notes.saved();
    const whole = readFileSync(file, 'utf8');

    writeFileSync(file, whole.split('\n').filter(line => !line.includes('nor the chest')).join('\r\n') + 'never open my door');
    assert.equal(notes.banOn([1, 64, 1], 'chest'), null, 'also while the bot runs');
    assert.ok(notes.banOn(BARREL, 'barrel'));
    assert.equal(notes.news.length, 2);
    assert.match(notes.news[0], /chest at \(1, 64, 1\) is gone from yours\.txt.*nor the chest/);
    assert.match(notes.news[1], /cannot read this line.*never open my door/);
    notes.forbid([1, 64, 1], 'nor the chest'); // the last line had no end
    assert.ok(notes.banOn([1, 64, 1], 'chest'));
    await notes.saved();

    for (const damage of ['', '\0'.repeat(300), null]) {
        if (damage === null) rmSync(file);
        else writeFileSync(file, damage);
        const later = open(dir, { blocks });
        assert.ok(later.banOn(BARREL, 'barrel') && later.banOn([1, 64, 1], 'chest'), JSON.stringify(damage));
        assert.match(later.news.join(), /put back/);
        assert.match(readFileSync(file, 'utf8'), /not my barrel/);
        await later.saved();
        assert.deepEqual(open(dir, { blocks }).news, []);
    }
});

// ---- files ----

test('a damaged file is read from its copy, and does not damage that', async t => {
    const dir = folder(t);
    const file = path.join(dir, 'a', 'seen.txt');
    const kept = new KeptFile(file);
    for (const text of ['one', 'two', 'three']) {
        kept.save(text);
        await kept.saved();
    }
    assert.equal(new KeptFile(file).read(), 'three');
    writeFileSync(file, '\0'.repeat(40));
    const after = new KeptFile(file);
    assert.equal(after.read(), 'two');
    after.save('four');
    await after.saved();
    assert.equal(new KeptFile(file).read(), 'four');
    appendFileSync(file, 'x');
    assert.equal(new KeptFile(file).read(), 'two');
    rmSync(file);
    rmSync(`${file}.old`);
    assert.equal(new KeptFile(file).read(), null);
});

test('killed at any moment while it writes, the notes and bans are whole', async t => {
    const dir = folder(t);
    const times = Number(process.env.KILLS ?? 20);
    const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'helpers', 'writes_notes.js');
    let last = 0;
    for (let round = 0; round < times; round++) {
        const child = spawn(process.execPath, [script, dir, String(last)], { stdio: ['ignore', 'pipe', 'inherit'] });
        let said = '';
        child.stdout.on('data', data => { said += data; });
        const closed = new Promise(resolve => { child.on('close', resolve); });
        await new Promise(resolve => { child.stdout.once('data', resolve); });
        await new Promise(resolve => { setTimeout(resolve, round * 7 % 40); });
        child.kill('SIGKILL');
        await closed;
        const kept = Number(said.trim().split('\n').at(-1)); // what it said was on disk
        const notes = open(dir, { blocks: { [BARREL.join()]: { name: 'barrel' } } });
        const { coal } = notes.chest([1, 64, 1]).items;
        assert.ok(coal >= kept, `round ${round}: ${coal} of ${kept}`);
        assert.equal(notes.near(HERE).length, 40);
        assert.match(notes.banOn(BARREL, 'barrel').words, /^not my barrel \d+$/);
        assert.deepEqual(notes.news, []);
        last = coal;
        await notes.saved();
    }
    assert.ok(last >= times);
});

// ---- who may say what ----

test('a prompt says what is remembered of what the owner speaks of, and takes nothing in it for a placeholder', async () => {
    await withOutside(async t => {
        const agent = brainAgent(t);
        t.body.notes.forbid(BARREL, 'not for $STATS or $&');
        agent.prompter.replaceStrings = prompt => Promise.resolve(prompt.replaceAll('$STATS', 'the stats'));
        agent._tellRemembered();
        const prompt = await agent.prompter.replaceStrings('$STATS\n<REMEMBERED>\nend', [{ role: 'user', content: 'owner: get me iron' }]);
        assert.match(prompt, /^the stats\nWHAT YOU REMEMBER[^]*"not for \$STATS or \$&"[^]*\nend$/);
    }, {}, { [BARREL.join()]: 'barrel' });
});

test('the brain writes down the owner\'s own words, and only in a turn that they began', async () => {
    await withOutside(async t => {
        const agent = brainAgent(t);
        agent.hear('owner', 'never take from my barrel');
        await until(t.body, () => agent.asked.length === 1);
        agent.asked[0].answer(use('leaveAlone', { block: { block_loc: BARREL } }));
        await until(t.body, () => agent.asked.length === 2);
        agent.asked[1].answer('Fine.');
        assert.equal(t.body.notes.banOn(BARREL, 'barrel').words, 'never take from my barrel');
        assert.ok(agent.said.some(text => /barrel at \(5, 64, 5\) stays shut.*"never take from my barrel"/.test(text)), 'read back by the program');

        await until(t.body, () => agent.asked.length === 2 && !agent.period.turns);
        agent.handleMessage('system', 'A timer went off.');
        await until(t.body, () => agent.asked.length === 3);
        agent.asked[2].answer(use('mayOpenAgain', { block: { block_loc: BARREL } }));
        await until(t.body, () => agent.asked.length === 4);
        assert.match(agent.told.join('\n'), /Only the owner decides that/);
        assert.ok(t.body.notes.banOn(BARREL, 'barrel'));
        agent.asked[3].answer('Fine.');
    }, {}, { [BARREL.join()]: 'barrel' });
});

test('an outside agent can ask and add, marked as told by it, and the owner reads that', async () => {
    await withOutside(async ({ outside, claude, body }) => {
        const said = [];
        body.say = text => Promise.resolve(said.push(text));
        body.notes.noteChest(chestAt(3, 64, 4), { iron_ingot: 34 }, false);
        assert.match((await outside.call(claude, 'recall', { about: 'iron' })).text, /<game_data[^]*about half a stack iron_ingot/);
        assert.equal((await outside.call(claude, 'leaveAlone', { block_loc: BARREL, words: 'not the barrel' })).error, false);
        assert.match(said[0], /^\[Claude\] The barrel at \(5, 64, 5\) stays shut/);
        assert.equal(body.notes.banOn(BARREL, 'barrel').by, 'Claude');
        assert.equal((await outside.call(claude, 'leaveAlone', { block_loc: BARREL })).error, true);
        assert.equal(body.has_control, false);
    }, {}, { [BARREL.join()]: 'barrel', '3,64,4': 'chest' });
});
