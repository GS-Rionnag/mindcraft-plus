import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildCommand } from '../../src/agent/commands/index.js'; // from the list the client has put in place
import { ClientBody } from '../../src/body/client_body.js';
import { clientActions } from '../../src/body/client_commands.js';
import { Notebook, roughly, when } from '../../src/body/remember/notebook.js';
import { KeptFile } from '../../src/body/remember/store.js';
import { brainAgent, until, use, withOutside } from './helpers/drivers.js';

const HERE = { x: 0.5, y: 64, z: 0.5 };
const OWN = 'single:New World#1700000000000';
const TOMS = 'server:5d41402abc4b2a76b9719d911017c592'; // as the mod marks its address
const OTHER = 'server:7d793037a0760186574b0282f2f435e7';
const SERVER = `${TOMS}#1766700000000`;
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
function open(dir, { world = OWN, dimension = 'overworld', blocks = {}, all } = {}) {
    const notes = new Notebook(dir, (...at) => blocks[at.join()], all);
    notes.enter(world, dimension);
    opened.push(notes);
    return notes;
}

const chestAt = (...at) => ({ name: 'chest', block: at });
const seen = (at, name) => ({ types: [{ name }], cells: [0, ...at] });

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

const IRON = [3, 64, 4], COAL = [9, 64, 9], GOLD = [20, 64, 1];

/** An earlier visit: three chests noted at Tom's server, which the owner named, and a ban. */
async function toms(dir) {
    const notes = open(dir, { world: SERVER, blocks: { [BARREL.join()]: { name: 'barrel' } } });
    notes.noteChest(chestAt(...IRON), { iron_ingot: 34 }, false);
    notes.forbid(BARREL, 'never take from my barrel');
    assert.ok(notes.nameServer('Tom\'s server').done);
    notes.noteChest(chestAt(...COAL), { coal: 5 }, false);
    notes.noteChest(chestAt(...GOLD), { gold_ingot: 2 }, false);
    await notes.saved();
}
const noted = (notes) => [IRON, COAL, GOLD].map(at => notes.chest(at) !== null);
let visits = 0;
const visit = (address = TOMS) => `${address}#${1766800000000 + ++visits}`;

test('a server is named once: at the same address the bot takes that name by itself, and does not ask', async t => {
    const dir = folder(t);
    await toms(dir);
    const again = open(dir, { world: SERVER });
    assert.deepEqual(noted(again), [true, true, true], 'the same visit after a restart of the bot');
    assert.deepEqual(again.news, []);
    for (let i = 0; i < 2; i++) {
        const next = open(dir, { world: visit() });
        assert.deepEqual(next.news, ['I take this to be "Tom\'s server".']);
        assert.deepEqual(noted(next), [true, true, true]);
        assert.match(next.lines(HERE, 'iron'), /You take this to be "Tom's server"[^]*half a stack iron_ingot/);
        assert.doesNotMatch(next.lines(HERE, ''), /has not said/);
        next.noteChest(chestAt(30 + i, 64, 1), { dirt: 1 }, false);
        await next.saved();
    }
    const last = open(dir, { world: visit() });
    assert.equal(last.near(HERE).length, 5, 'also what was noted on visits on which nothing old was seen');
    await last.saved();
    assert.equal(readdirSync(dir).filter(name => name.startsWith('visit-')).length, 0);
    const other = open(dir, { world: visit(OTHER) });
    assert.deepEqual([other.server, other.near(HERE), other.news], [null, [], []]);
    await other.saved();
    const unmarked = open(dir, { world: visit('server:') });
    assert.equal(unmarked.server, null);
});

test('while the name is a guess nothing is dropped, and from the first chest that is where it was the notes are corrected', async t => {
    const dir = folder(t);
    await toms(dir);
    let next = open(dir, { world: visit() });
    next.see(seen(IRON, 'air'));
    next.see(seen(IRON, 'air'));
    next.forget(IRON);
    assert.deepEqual(noted(next), [false, true, true], 'it does not go there again');
    assert.equal(next.server, 'Tom\'s server', 'one place is one place, however often it is seen');
    await next.saved();

    next = open(dir, { world: visit() });
    assert.deepEqual(noted(next), [true, true, true]);
    next.noteChest(chestAt(30, 64, 1), { dirt: 1 }, false);
    next.see(seen(IRON, 'air'));
    next.see({ types: [{ name: 'air' }, { name: 'chest' }], cells: [0, ...GOLD, 1, ...COAL] }); // one that is right counts more
    assert.deepEqual(noted(next), [false, true, false]);
    assert.match(next.lines(HERE, ''), /the owner calls "Tom's server"/);
    assert.equal(next.lines(HERE, '').match(/CHANGED/g).length, 2);
    assert.ok(next.chest([30, 64, 1]));
    await next.saved();
    const last = open(dir, { world: visit() });
    assert.deepEqual(noted(last), [false, true, false]);
    assert.ok(last.chest([30, 64, 1]));
});

test('when two noted chests are not there and none was, the name is set aside, said once, until one is where it was', async t => {
    const dir = folder(t);
    await toms(dir);
    const world = visit();
    const next = open(dir, { world });
    next.news.length = 0;
    next.noteChest(chestAt(40, 64, 1), { dirt: 1 }, false);
    next.see(seen(IRON, 'air'));
    next.see(seen(COAL, 'stone'));
    assert.equal(next.news.length, 1);
    assert.match(next.news[0], /does not look like "Tom's server"/);
    assert.deepEqual([next.server, ...noted(next)], [null, false, false, false]);
    assert.ok(next.chest([40, 64, 1]), 'what was noted on this visit stays');
    assert.match(next.lines(HERE, ''), /CHANGED: This does not look like/);
    await next.saved();
    const restarted = open(dir, { world });
    assert.deepEqual([restarted.server, restarted.news, noted(restarted)], [null, [], [false, false, false]]);
    await restarted.saved();
    const blocks = {}; // what it saw on this visit
    const last = open(dir, { world: visit(), blocks });
    assert.deepEqual([...noted(last), last.chest([40, 64, 1])], [true, true, true, null]);
    Object.assign(blocks, { [IRON.join()]: { name: 'air' }, [COAL.join()]: { name: 'stone' } });
    last.see(seen(IRON, 'air'));
    last.see(seen(COAL, 'stone'));
    assert.equal(last.server, null);
    last.news.length = 0;
    last.see(seen(GOLD, 'chest'));
    assert.match(last.news[0], /This is "Tom's server" after all/);
    assert.equal(last.server, 'Tom\'s server');
    assert.deepEqual(noted(last), [false, false, true], 'only the one that is there');
    await last.saved();
});

test('the owner may name the wrong server: it is set aside, and naming the right one brings everything back', async t => {
    const dir = folder(t);
    await toms(dir);
    const blocks = { [IRON.join()]: { name: 'air' }, [COAL.join()]: { name: 'air' }, [BARREL.join()]: { name: 'barrel' } };
    const other = open(dir, { world: visit(OTHER), blocks });
    other.noteChest(chestAt(40, 64, 1), { dirt: 1 }, false);
    assert.match(other.nameServer('toms server').text, /does not look like "Tom's server".*say it again/, 'by what was seen before it was named');
    assert.deepEqual(other.news, [], 'the owner reads it in the answer');
    assert.equal(other.server, null);
    assert.ok(other.nameServer('Bob\'s server').done);
    assert.equal(other.banOn(BARREL, 'barrel'), null);
    assert.ok(other.chest([40, 64, 1]));
    await other.saved();
    const right = open(dir, { world: visit() });
    assert.deepEqual([right.server, ...noted(right)], ['Tom\'s server', true, true, true]);
    await right.saved();
    assert.equal(open(dir, { world: visit(OTHER) }).server, 'Bob\'s server');
});

test('a name can be wrong although a chest was where it was noted, and what was noted meanwhile goes to the right one', async t => {
    const dir = folder(t);
    await toms(dir);
    const next = open(dir, { world: visit(), blocks: { [IRON.join()]: { name: 'chest' }, '1,64,1': { name: 'barrel' } } });
    next.noteChest(chestAt(40, 64, 1), { dirt: 1 }, false);
    next.forbid([1, 64, 1], 'nor this one');
    assert.match(next.nameServer('Bob\'s server').text, /You call this server "Bob's server"/);
    assert.deepEqual([...noted(next), next.chest([40, 64, 1])?.items], [false, false, false, { dirt: 1 }]);
    assert.ok(next.banOn([1, 64, 1], 'barrel'));
    await next.saved();
    const last = open(dir, { world: visit(OTHER) });
    last.nameServer('Tom\'s server');
    assert.deepEqual([...noted(last), last.chest([40, 64, 1])], [true, true, true, null]);
});

test('said again, the name holds although chests are gone, and only those are dropped', async t => {
    const dir = folder(t);
    await toms(dir);
    const next = open(dir, { world: visit(), blocks: { [IRON.join()]: { name: 'air' }, [COAL.join()]: { name: 'air' } } });
    assert.equal(next.server, null);
    next.nameServer('Tom\'s server');
    assert.deepEqual([next.server, ...noted(next)], ['Tom\'s server', false, false, true]);
});

test('until it is certain which server it is, the bans of all hold, and those of the visit go with it', async t => {
    const dir = folder(t);
    await toms(dir);
    const blocks = { [BARREL.join()]: { name: 'barrel' }, '1,64,1': { name: 'barrel' } };
    const bobs = open(dir, { world: visit(OTHER), blocks });
    assert.ok(bobs.banOn(BARREL, 'barrel'));
    bobs.nameServer('Bob\'s server');
    assert.equal(bobs.banOn(BARREL, 'barrel'), null);
    bobs.forbid([1, 64, 1], 'mine');
    await bobs.saved();
    const next = open(dir, { world: visit(), blocks });
    assert.ok(next.banOn(BARREL, 'barrel') && next.banOn([1, 64, 1], 'barrel'), 'a guess');
    next.see(seen(IRON, 'chest'));
    assert.ok(next.banOn(BARREL, 'barrel'));
    assert.equal(next.banOn([1, 64, 1], 'barrel'), null);
    assert.ok(next.permit(BARREL, 'take from it').done);
    await next.saved();
    const last = open(dir, { world: visit(), blocks });
    assert.equal(last.banOn(BARREL, 'barrel'), null, 'no line about an earlier visit still holds');
    assert.match(last.banOn([1, 64, 1], 'barrel').world, /^server-bob/);
});

test('a ban of a visit without a name holds when the server gets one, and until the owner lifts it', async t => {
    const dir = folder(t);
    const blocks = { [BARREL.join()]: { name: 'barrel' } };
    const first = open(dir, { world: visit(), blocks });
    first.forbid(BARREL, 'never take from my barrel');
    await first.saved();
    const named = open(dir, { world: visit(), blocks });
    named.nameServer('Tom\'s server');
    assert.ok(named.is_certain && named.banOn(BARREL, 'barrel'));
    named.noteChest(chestAt(...IRON), { iron_ingot: 34 }, false);
    await named.saved();
    const proven = open(dir, { world: visit(), blocks });
    proven.see(seen(IRON, 'chest'));
    assert.ok(proven.is_certain && proven.banOn(BARREL, 'barrel'));
    assert.doesNotMatch(proven.lines(HERE, ''), /another server/);
    assert.ok(proven.permit(BARREL, 'you can use it').done);
    await proven.saved();
    assert.equal(open(dir, { world: visit(), blocks }).banOn(BARREL, 'barrel'), null);
});

test('no name ends a ban at the same address, and at another one only a name that the owner said themselves', async t => {
    const dir = folder(t);
    await toms(dir);
    const blocks = { [BARREL.join()]: { name: 'barrel' } };
    const again = open(dir, { world: visit(), blocks });
    again.see(seen(IRON, 'chest'));
    again.nameServer('Tom\'s SMP');
    assert.equal(again.server, 'Tom\'s SMP');
    assert.ok(again.banOn(BARREL, 'barrel'), 'the owner calls it something else');
    assert.equal(again.lines(HERE, '').match(/never take from my barrel/g).length, 1);
    await again.saved();

    const other = open(dir, { world: visit(OTHER), blocks });
    other.nameServer('Survival', false);
    other.noteChest(chestAt(30, 64, 1), { dirt: 1 }, false);
    assert.ok(other.banOn(BARREL, 'barrel'), 'an agent gave the name');
    assert.match(other.recall(HERE), /This is "Survival", as you were told\. The owner has not said so/);
    await other.saved();
    const later = open(dir, { world: visit(OTHER), blocks });
    later.see(seen([30, 64, 1], 'chest'));
    assert.ok(later.chest([30, 64, 1]) && later.banOn(BARREL, 'barrel'), 'nor when a chest confirms that name');
    later.nameServer('Survival');
    assert.equal(later.banOn(BARREL, 'barrel'), null, 'the owner says it too');
});

test('a ban holds for a small chest that becomes half of a double one, whichever half it was on', () => {
    const north = { name: 'chest', facing: 'north' };
    for (const [banned, looked] of [[[0, 64, 5], [0, 64, 5]], [[1, 64, 5], [0, 64, 5]]]) for (const joined of [true, false]) {
        const blocks = { '0,64,5': { ...north, ...(joined && { joined: false }) } };
        const notes = open(null, { blocks });
        const look = () => notes.noteChest(chestAt(...looked), { iron_ingot: 5 }, false);
        const put = () => Object.assign(blocks, { '0,64,5': { ...north, ...(joined && { joined: 'east' }) }, '1,64,5': { ...north, ...(joined && { joined: 'west' }) } });
        look();
        if (banned[0]) put();
        notes.forbid(banned, 'not my chest');
        put();
        assert.ok(notes.banOn([0, 64, 5], 'chest') && notes.banOn([1, 64, 5], 'chest'), JSON.stringify({ banned, joined }));
    }
});

test('it says which others of the kind are not left alone', () => {
    const blocks = Object.fromEntries([-2, 0, 2].map(x => [`${x},64,5`, { name: 'barrel' }]));
    const notes = open(null, { blocks });
    notes.nearest = (name, from, range, allowed) => [[-2, 64, 5], [0, 64, 5], [2, 64, 5]].filter(at => name === 'barrel' && allowed(at)).map(([x, y, z]) => ({ x, y, z }))[0];
    assert.match(notes.forbid([0, 64, 5], 'never take from my barrels').text, /Not left alone: barrel \(-2, 64, 5\), \(2, 64, 5\)\. If more than one was meant/);
    assert.match(notes.forbid([-2, 64, 5], 'never take from my barrels').text, /Not left alone: barrel \(2, 64, 5\)\./);
    assert.doesNotMatch(notes.forbid([2, 64, 5], 'never take from my barrels').text, /Not left alone/);
});

test('it names every kind of box near there that is not left alone, also from an earlier day', () => {
    const blocks = { '0,64,5': 'chest', '0,64,-5': 'barrel', '3,64,-5': 'barrel', '1,64,8': 'trapped_chest', '2,64,8': 'furnace' };
    const notes = open(null, { blocks: Object.fromEntries(Object.entries(blocks).map(([at, name]) => [at, { name }])) });
    notes.nearest = (name, from, range, allowed) => Object.entries(blocks).map(([at, kind]) => ({ kind, at: at.split(',').map(Number) }))
        .filter(({ kind, at }) => kind === name && allowed(at)).map(({ at: [x, y, z] }) => ({ x, y, z }))[0];
    notes.noteChest(chestAt(-6, 64, 5), { iron_ingot: 2 }, false);
    const { text } = notes.forbid([0, 64, 5], 'everything here is Tom\'s, leave it alone');
    for (const other of ['trapped_chest (1, 64, 8)', 'furnace (2, 64, 8)', 'chest (-6, 64, 5)', 'barrel (0, 64, -5), (3, 64, -5)']) assert.ok(text.includes(other), `${other}: ${text}`);
});

test('what the owner told one bot to leave alone holds for all, and is lifted for all', async t => {
    const all = folder(t), blocks = { [BARREL.join()]: { name: 'barrel' } };
    const bot = (name, world = OWN) => open(path.join(all, name), { all, blocks, world });
    const andy = bot('andy');
    andy.forbid(BARREL, 'never take from my barrel');
    andy.noteChest(chestAt(...IRON), { iron_ingot: 3 }, false);
    await andy.saved();
    const claude = bot('claude');
    assert.equal(claude.banOn(BARREL, 'barrel').words, 'never take from my barrel');
    assert.match(claude.lines(HERE, ''), /never take from my barrel/);
    assert.equal(claude.chest(IRON), null, 'the other notes stay with the bot');
    assert.equal(bot('claude', 'single:Other#5').banOn(BARREL, 'barrel'), null);
    assert.equal(claude.permit(BARREL, 'go on', 'Codex').done, false);
    assert.ok(claude.permit(BARREL, 'you can use it').done);
    for (const notes of [claude, andy, bot('andy'), bot('third')]) assert.equal(notes.banOn(BARREL, 'barrel'), null);
    assert.deepEqual([...andy.news, ...claude.news], []);

    const visiting = bot('andy', `${TOMS}#5`);
    visiting.forbid(BARREL, 'that is Tom\'s');
    await visiting.saved();
    const same = bot('claude', `${TOMS}#6`);
    assert.ok(same.banOn(BARREL, 'barrel'), 'of a visit without a name');
    same.permit(BARREL, 'it is mine now');
    assert.equal(bot('andy', `${TOMS}#7`).banOn(BARREL, 'barrel'), null);
});

test('the notes of another bot are never put right or written over', async t => {
    const all = folder(t), blocks = { [BARREL.join()]: { name: 'barrel' } }, file = path.join(all, 'andy', 'yours.txt');
    const andy = open(path.join(all, 'andy'), { all, blocks });
    andy.forbid(BARREL, 'never take from my barrel');
    await andy.saved();
    writeFileSync(file, '');
    const claude = open(path.join(all, 'claude'), { all, blocks });
    assert.ok(claude.banOn(BARREL, 'barrel'), 'by the copy');
    assert.equal(readFileSync(file, 'utf8'), '');
    assert.deepEqual(claude.news, []);
});

test('that a banned barrel is gone is not said again on the next day, unless it was back', async t => {
    const dir = folder(t), blocks = { [BARREL.join()]: { name: 'barrel' } };
    const first = open(dir, { blocks });
    first.forbid(BARREL, 'not my barrel');
    const day = async (name) => {
        const now = { [BARREL.join()]: undefined };
        const notes = open(dir, { blocks: now });
        notes.see(seen([1, 64, 1], 'air')); // before it comes into view
        now[BARREL.join()] = { name };
        notes.see(seen(BARREL, name));
        await notes.saved();
        return notes.news.length;
    };
    const told = [];
    for (const name of ['air', 'air', 'air', 'barrel', 'air', 'air']) told.push(await day(name));
    assert.deepEqual(told, [1, 0, 0, 0, 1, 0]);
});

test('an address that an old mod sends in place of the mark is not kept', async t => {
    const dir = folder(t);
    const notes = open(dir, { world: 'server:play.example.test:25566#3' });
    notes.nameServer('Tom');
    notes.noteChest(chestAt(...IRON), { coal: 1 }, false);
    await notes.saved();
    assert.doesNotMatch(readFileSync(path.join(dir, 'servers.txt'), 'utf8'), /example/);
});

test('a banned barrel that is gone from its place is said once, and shulker boxes can be banned too', () => {
    const blocks = { [BARREL.join()]: { name: 'barrel' }, '1,64,1': { name: 'red_shulker_box' } };
    const notes = open(null, { blocks });
    notes.forbid(BARREL, 'not my barrel');
    assert.ok(notes.forbid([1, 64, 1], 'nor this').done);
    notes.see(seen(BARREL, 'barrel'));
    assert.deepEqual(notes.news, []);
    blocks[BARREL.join()] = { name: 'air' };
    for (let i = 0; i < 2; i++) notes.see(seen(BARREL, 'air'));
    assert.equal(notes.news.length, 1);
    assert.match(notes.news[0], /barrel at \(5, 64, 5\), of which you said "not my barrel", is gone/);
});

test('what changed is still told in a dimension with a dash in its name', () => {
    const notes = open(null, { dimension: 'resource-world' });
    notes.noteChest(chestAt(...IRON), { iron_ingot: 34 }, false);
    notes.see(seen(IRON, 'air'));
    notes.enter(OWN, 'resource-world');
    assert.match(notes.lines(HERE, ''), /CHANGED/);
});

test('a copied world says once that the bans of the first do not hold there', async t => {
    const dir = folder(t);
    const blocks = { [BARREL.join()]: { name: 'barrel' } };
    const first = open(dir, { blocks });
    first.forbid(BARREL, 'not my barrel');
    await first.saved();
    const world = 'single:New World#1800000000000';
    const copy = open(dir, { world, blocks });
    assert.equal(copy.news.length, 1);
    assert.match(copy.news[0], /another world called "New World".*"not my barrel" \(barrel \(5, 64, 5\)\)\. Say it again/);
    await copy.saved();
    assert.deepEqual(open(dir, { world, blocks }).news, []);
    assert.deepEqual(open(dir, { world: 'single:Other#1', blocks }).news, []);
});

test('without a name the notes of a visit end with it, and an address is no name', async t => {
    const dir = folder(t);
    const notes = open(dir, { world: SERVER });
    notes.noteChest(chestAt(3, 64, 4), { iron_ingot: 34 }, false);
    await notes.saved();
    assert.ok(open(dir, { world: SERVER }).chest([3, 64, 4]), 'a restart of the bot does not end the visit');
    for (const name of ['play.toms-place.net', 'toms-place.net:25570', '192.168.1.7', 'localhost', '  ']) assert.equal(notes.nameServer(name).done, false, name);
    const next = open(dir, { world: visit() });
    assert.equal(next.chest([3, 64, 4]), null);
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

test('a line added to a yours.txt that was lost ends none of the bans in it', async t => {
    const places = [[1, 64, 1], [2, 64, 2], [3, 64, 3], BARREL];
    const blocks = Object.fromEntries(places.map(at => [at.join(), { name: 'barrel' }]));
    for (const damage of ['', '\0'.repeat(300), null]) for (const own of [true, false]) {
        const all = folder(t), file = path.join(all, 'andy', 'yours.txt'), what = JSON.stringify([damage, own]);
        const andy = open(path.join(all, 'andy'), { all, blocks });
        for (const at of places.slice(0, 3)) andy.forbid(at, `not ${at}`);
        await andy.saved();
        if (damage === null) rmSync(file);
        else writeFileSync(file, damage);
        // andy goes on and gets one more, or another bot lifts one of andy's
        const claude = own ? andy : open(path.join(all, 'claude'), { all, blocks });
        if (own) assert.ok(claude.forbid(BARREL, 'nor this').done);
        else assert.ok(claude.permit(places[0], 'it is mine now').done);
        const held = own ? places : places.slice(1, 3);
        await claude.saved();
        for (const notes of [claude, open(path.join(all, 'andy'), { all, blocks })]) assert.deepEqual(places.filter(at => notes.banOn(at, 'barrel')), held, what);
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

test('the model cannot lift a ban by itself: the program asks the owner, and only their next message can lift it', async () => {
    await withOutside(async t => {
        const agent = brainAgent(t);
        const { notes } = t.body;
        notes.forbid(BARREL, 'never take from my barrel');
        const lift = use('mayOpenAgain', { block: { block_loc: BARREL } });
        const next = async (answer) => {
            const nth = agent.asked.findIndex(({ answered }) => !answered);
            const count = agent.asked.length;
            agent.asked[nth].answer(answer);
            if (answer !== 'Fine.') await until(t.body, () => agent.asked.length > count);
            else await until(t.body, () => !agent.period.turns);
        };
        const hear = async (text) => {
            const count = agent.asked.length;
            agent.hear('owner', text);
            await until(t.body, () => agent.asked.length > count);
        };
        const questions = () => agent.said.filter(text => /You told me: "never take from my barrel"\. May I open the barrel at \(5, 64, 5\) from now on\?/.test(text)).length;
        await hear('get me 5 iron');
        await next(lift);
        await next(lift);
        assert.equal(questions(), 1);
        assert.ok(notes.banOn(BARREL, 'barrel'));
        await next('Fine.');
        await hear('what are you doing?'); // no answer to that
        await next('Fine.');
        await hear('get me 5 iron');
        await next(lift);
        assert.equal(questions(), 2, 'it is asked anew');
        assert.ok(notes.banOn(BARREL, 'barrel'));
        await next('Fine.');
        await hear('yes');
        await next(lift);
        assert.equal(notes.banOn(BARREL, 'barrel'), null);
        await next('Fine.');
    }, {}, { [BARREL.join()]: 'barrel' });
});

test('a no and the same request once more lift nothing, and one yes is for all that was asked, also with a goal', { timeout: 20000 }, async () => {
    const barrels = [BARREL, [6, 64, 5], [7, 64, 5]];
    await withOutside(async t => {
        const agent = brainAgent(t);
        const { notes } = t.body;
        for (const at of barrels) notes.forbid(at, 'never take from my barrels');
        const shut = () => barrels.filter(at => notes.banOn(at, 'barrel')).length;
        const lift = (at) => use('mayOpenAgain', { block: { block_loc: at } });
        const turn = async (text, ...answers) => {
            for (const answer of [...answers, 'Fine.']) {
                const count = agent.asked.length;
                if (text) agent.hear('owner', text);
                text = null;
                await until(t.body, () => agent.asked.length > count || agent.asked.some(({ answered }) => !answered));
                agent.asked.find(({ answered }) => !answered).answer(answer);
            }
            await until(t.body, () => !agent.period.turns);
        };
        await turn('get me 5 iron', lift(BARREL));
        for (const text of ['no, leave it shut!', 'get me 5 iron', 'Get me 5 iron', 'don\u2019t']) {
            await turn(text, lift(BARREL));
            assert.equal(shut(), 3, text);
        }
        await turn('what are you doing?');
        await turn('you can use my barrels again', ...barrels.map(lift));
        assert.equal(shut(), 3);
        await turn('yes', ...barrels.map(lift));
        assert.equal(shut(), 0);
        assert.equal(agent.said.filter(text => /told me/.test(text)).length, 6);
        assert.equal(agent.said.filter(text => /^It stays shut\. Say "yes"/.test(text)).length, 3, 'once for each question');

        // a goal's turn asks about the ones that the owner's own turn had no room for
        notes.forbid(BARREL, 'never take from my barrels');
        agent.for_goal.run({ goal: agent.self_prompter }, () => { agent.last_words = 'you can use my barrels again'; });
        await agent.for_goal.run({ goal: agent.self_prompter }, () => clientActions().find(({ name }) => name === '!mayOpenAgain').perform(agent, { block_loc: BARREL }));
        assert.ok(agent.lift.asked.has(String(BARREL)));
    }, {}, Object.fromEntries(barrels.map(at => [at.join(), 'barrel'])));
});

test('only a clear yes lifts a ban, and anything else is told once what is one', { timeout: 60000 }, async () => {
    await withOutside(async t => {
        const agent = brainAgent(t);
        const { notes } = t.body;
        const lift = use('mayOpenAgain', { block: { block_loc: BARREL } });
        const turn = async (text, ...answers) => {
            agent.hear('owner', text);
            for (const answer of [...answers, 'Fine.']) {
                await until(t.body, () => agent.asked.some(({ answered }) => !answered));
                agent.asked.find(({ answered }) => !answered).answer(answer);
            }
            await until(t.body, () => !agent.period.turns);
        };
        const hints = () => agent.said.filter(text => /^It stays shut\. Say "yes" if I may open it\.$/.test(text)).length;
        const shutAfter = async (text) => {
            if (!notes.banOn(BARREL, 'barrel')) notes.forbid(BARREL, 'never take from my barrel');
            agent._startPeriods();
            await turn('get me 5 iron', lift);
            const before = hints();
            await turn(text, lift);
            const shut = notes.banOn(BARREL, 'barrel') !== null;
            assert.equal(hints() - before, shut ? 1 : 0, text);
            return shut;
        };
        for (const text of ['leave it alone', 'nah', 'hurry up', 'nein', 'stop', 'why?', 'get me 5 iron', 'ok, leave it then', 'yes, but not now', 'yesterday it was open', 'can you get me iron from the other chest', 'you can get it from the other chest', 'non', 'don\u2019t open it'])
            assert.ok(await shutAfter(text), text);
        for (const text of ['yes', 'Yes, no problem!', 'y', 'ok', 'sure, why not', 'open it', 'you may', 'you can open it', 'oui', 'S\u00ed, \u00e1brelo', '\u0434\u0430', 'ja', 'yes, open it, I don\'t mind'])
            assert.ok(!await shutAfter(text), text);
        assert.ok(await shutAfter('hurry up'));
        await turn('yes', lift); // after being told
        assert.equal(notes.banOn(BARREL, 'barrel'), null);
    }, {}, { [BARREL.join()]: 'barrel' });
});

test('with a goal going on, a ban that takes a look first is made in the owner\'s words', { timeout: 20000 }, async () => {
    await withOutside(async t => {
        const agent = brainAgent(t);
        agent.self_prompter.start('64 iron');
        await until(t.body, () => agent.asked.length === 1);
        agent.hear('owner', 'never take from my barrel');
        await until(t.body, () => agent.asked.length === 2);
        agent.asked[0].answer('');
        agent.asked[1].answer(use('inventory', {})); // that was the one answer it has in this turn
        while (agent.asked.length < 3) {
            agent.self_prompter.update(1);
            await t.body.nextState();
        }
        agent.asked[2].answer(use('leaveAlone', { block: { block_loc: BARREL } }));
        await until(t.body, () => agent.said.some(text => /stays shut/.test(text)));
        assert.equal(t.body.notes.banOn(BARREL, 'barrel').words, 'never take from my barrel');
        agent.self_prompter.stop(false);
    }, {}, { [BARREL.join()]: 'barrel' });
});

test('a name for the server that the owner did not say is not theirs, and what they pick on the web page is', async () => {
    await withOutside(async t => {
        const agent = brainAgent(t);
        const { notes } = t.body;
        const world = visit();
        notes.enter(world, 'overworld');
        agent.hear('owner', 'get me iron');
        await until(t.body, () => agent.asked.length === 1);
        agent.asked[0].answer(use('nameServer', { name: 'My World' }));
        await until(t.body, () => agent.asked.length === 2);
        assert.deepEqual([notes.server, notes.is_certain], ['My World', false]);
        agent.asked[1].answer('Fine.');
        await until(t.body, () => !agent.period.turns);
        agent.hear('owner', 'this is TOMS server!');
        await until(t.body, () => agent.asked.length === 3);
        agent.asked[2].answer(use('nameServer', { name: 'Tom\'s server' }));
        await until(t.body, () => agent.asked.length === 4);
        assert.deepEqual([notes.server, notes.is_certain], ['Tom\'s server', true]);
        agent.asked[3].answer('Fine.');
        for (const [name, held] of [['leaveAlone', true], ['mayOpenAgain', false]]) {
            await agent.runUserCommand('ADMIN', buildCommand(name, { block: { block_loc: BARREL } }));
            assert.equal(notes.banOn(BARREL, 'barrel') !== null, held, name);
        }
    }, {}, { [BARREL.join()]: 'barrel' });
});

test('a chest is in doubt when the owner was at it, and not because the bot had just used it', () => {
    const link = new EventEmitter();
    const body = new ClientBody(link);
    const state = (bot, block) => link.emit('event', { event: 'state', world: OWN, dimension: 'overworld', ...HERE, bot, target: block && { block, name: 'chest' } });
    const control = (bot, reason) => link.emit('event', { event: 'control', bot, reason });
    const fresh = () => body.notes.isFresh(body.notes.chest(IRON));
    const use_it = () => {
        control(true, 'taken');
        state(true, IRON);
        body.notes.noteChest(chestAt(...IRON), { iron_ingot: 34 }, false);
    };
    state(false, null);
    use_it();
    control(false, 'released');
    for (let i = 0; i < 3; i++) state(false, IRON);
    assert.ok(fresh(), 'the crosshair is where the bot left it');
    state(false, null);
    state(false, IRON);
    assert.ok(!fresh(), 'the owner came back to it');
    use_it();
    control(false, 'input');
    state(false, IRON);
    assert.ok(!fresh(), 'the owner took over with the chest before them');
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
