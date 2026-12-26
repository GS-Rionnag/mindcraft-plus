// The page for everyone: that it shows only what is named, holds back what tells too much, and cannot be made to do anything else.

import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Feedback } from '../wall/feedback.js';
import { Films } from '../wall/films.js';
import { PublicPage, servePublic } from '../wall/public.js';
import { OwnerPage } from '../wall/public_owner.js';
import { Copier, FilmCopies } from '../wall/public_copies.js';
import { PublicFilms, cleanJpeg } from '../wall/public_films.js';
import { Limits, Measure, visitorOf } from '../wall/public_limits.js';
import { publicEnv, publicFlags } from '../wall/public_start.js';
import { PublicState } from '../wall/public_state.js';
import { PublicSwitch } from '../wall/public_switch.js';
import { NOW, PAGE, gate, isShown, isSure, runForAll } from '../wall/public_view.js';
import { namesIn, namesSeen, secretIn } from '../wall/public_words.js';
import { itemOf, standOf, wishHash, yesFor, yesToAsk, yesToFilm, yesToWish } from '../wall/public_yes.js';
import { Recordings } from '../wall/recordings.js';
import { Wall, serve } from '../wall/server.js';
import { Wishes } from '../wall/wishes.js';

const wall_dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../wall');
const temp = mkdtempSync(path.join(tmpdir(), 'public-test-'));
after(() => rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
let made = 0;
const folder = () => { const dir = path.join(temp, String(made++)); mkdirSync(dir); return dir; };
const wait = (ms) => new Promise(resolve => { setTimeout(resolve, ms); });
/** Uses a measure up, and it does not fill again before what this returns is called: on a slow machine enough comes back before the next request. */
function used(measure) {
    const { per_s, left } = measure;
    Object.assign(measure, { per_s: 0, left: 0 });
    return () => Object.assign(measure, { per_s, left });
}
async function until(what, fn, limit = 15000) {
    for (const end = Date.now() + limit; Date.now() < end; await wait(40)) { const got = await fn(); if (got) return got; }
    assert.fail(`waited too long: ${what}`);
}
const has_ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

/** A small JPEG of a given width, with a comment and a place in it, and something behind it. */
function jpeg(width = 640) {
    const part = (mark, body) => { const head = Buffer.from([0xff, mark, 0, 0]); head.writeUInt16BE(body.length + 2, 2); return Buffer.concat([head, body]); };
    const size = Buffer.from([8, 0, 90, 0, 0, 1, 1, 0x11, 0]);
    size.writeUInt16BE(width, 3);
    return Buffer.concat([Buffer.from([0xff, 0xd8]), part(0xe0, Buffer.from('JFIF\0')), part(0xe1, Buffer.from('Exif C:\\Users\\someone')), part(0xfe, Buffer.from('LEAK comment')),
        part(0xdb, Buffer.alloc(65)), part(0xc0, size), part(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([1, 2, 3, 0xff, 0xd9]), Buffer.from('LEAK behind')]);
}

// ---- texts ----

test('texts that tell too much are held back', () => {
    const never = {
        'a file path': ['see C:\\Users\\x', 'in C:/work', 'at /home/me/it', 'under ~/things', '~bob/private', '//nas/photos', 'the folder tests/client/topics', '..\\up', '/etc/passwd', 'src/body/skills'],
        'a file name': ['look at travel.js', 'calm.mp4 is new', 'keys.json', 'tax2025.docx', 'the salary.xlsx', 'invoice.pdf'],
        'a telephone or card number': ['call 0171 2345678', '+49 (171) 234-5678', '555-123-4567', '4111 1111 1111 1111'], 'an account number': ['DE89 3704 0044 0532 0130 00'], 'an address': ['12 Long Garden Street', 'Gartenstraße 12'], 'a place': ['48.13743, 11.57549'],
        'a mail address': ['write to someone@example.com', 'bob (at) example (dot) com', 'bob dot miller at gmail dot com'], 'an IP address': ['at 192.168.1.20', 'at fe80::1ff:fe23:4567:890a', 'on 2001:db8:0:0:1:0:0:1'],
        'a web address': ['go to https://x.y/z', 'my-tunnel.trycloudflare.com', 'on pc.local', 'my shop.xyz'],
        'a key or password': ['sk-ant-api03-abcdefgh', 'ghp_abcdefghijklmnop', 'the password is hunter2', 'password "hunter2"', 'log in as bob with that', 'token: abc', 'Zm9vYmFyYmF6cXV4MTIzNDU2'],
        'a port': ['it runs on port 8600', 'localhost', 'at :8610'], 'a commit': ['fixed in 7caa8e10', '9fae17be2c0d4b1f'], 'an id': ['msg_72ebd243dcd4', 'task_f8083256fad1', 'dispatch:ctx1', '71fa3a88-4d7d-4e13-8cee-96e5f0de59a5'],
        'the name of a branch': ['on someone/film-note-place', 'origin/main'], 'a command': ['npm run wall', 'git push it', 'with --alone', 'ssh box'], 'a process number': ['process 48368', 'pid 12'], 'a setting of the computer': ['in %LOCALAPPDATA%', 'TEST_WALL_FILMS'],
    };
    for (const [why, texts] of Object.entries(never)) for (const text of texts) assert.equal(secretIn(`Well, ${text} and so on`)?.why, why, text);
    // hidden from the eye, and as in an address
    for (const text of ['C\u200b:\\Users', '/ho\u00adme/me/it', 'someone＠example.com', '%43%3A%5CUsers', 'C:\u202e\\x']) assert.ok(secretIn(text), JSON.stringify(text));
});

test('names are found in each way they are written or spoken', () => {
    const names = namesIn({ people: ['giri', 'nzxt'], places: ['tunnel-run', 'garden-robot', 'FukuiLabs', 'thelab', 'Path Of Exile', 'mining', 'dev_tmp'], own: ['tunnel-run', 'mining'], ordinary: new Set(['mining']) });
    for (const text of ['Giri said', 'girish', 'on NZXT', 'in tunnel-run', 'in tunnel_run', 'tunnelrun', 'dev-tmp', 'my dev tmp', 'the garden robot', 'Garden_Robot', 'gardenrobot', 'garden robot first try', 'at fukui labs', 'the lab', 'path of exile', 'POE is pathofexile'])
        assert.equal(secretIn(text, names)?.why, 'a name', text);
    for (const text of ['the origin', 'my dev tmpx', 'gardening robots']) assert.equal(secretIn(text, names), null, text);
    // ordinary words are not held back, but the owner is told
    assert.equal(secretIn('a Tunnel run is fast, mining is slow', names), null);
    assert.deepEqual(namesSeen('a Tunnel run is fast, mining is slow', names), ['tunnel run', 'mining']);
    assert.equal(secretIn('Nethra', namesIn({ places: ['Nethra'], ordinary: new Set(['mining']) }))?.why, 'a name', 'one word that is no ordinary one');
    assert.deepEqual(namesIn({ people: ['', 'ab'], places: [''] }), { never: null, seen: null });
});

test('plain words of the owner and the answers pass', () => {
    for (const text of ['it should try to optimize its speed by doing head hitters, right?', 'A stair of 21 blocks took 18 seconds instead of 35, with 3 or 4 presses instead of 21.', 'It turned 363/s, and/or 9 instead of 27 times per 100 blocks (0 to 10 degrees).',
        'fix a small drift with a short tap of A or D', 'At 1:05, 5.0 s faster than last time. 0:05 more for thinking', 'hold M1... they do not like stop the M1', 'Pull request 22 brings it', 'The bot fights: a spider by day with a sword', '10/10 went well; W/A/S/D', 'It says /bot resume in the chat', 'like a human at all. there it is', 'good at math. so', 'From 2026-12-25 on, 1200 of 1500'])
        assert.equal(secretIn(text), null, text);
});

// ---- the list of fields ----

/** Inner data as the owner's page has it, with more in every place than may be shown. */
const view = (more = {}) => ({ key: 'here/1798231387915-48368', machine: 'LEAK machine', far: false, state: 'runs', about: 'The bot walks', about_told: true, by_queue: true, part: { n: 1, of: 3, about: 'Around a wall', attempt: { by: 'LEAK' }, commit: 'LEAK', LEAK: 1 }, doing: 'It walks',
    whose: 'LEAK whose', session: 'LEAK-session', why: 'LEAK why', tool: false, game: true, sees: 'live', started: Date.now() - 5000, version: { missing: ['LEAK'] }, command: 'LEAK', LEAK: 'LEAK', ...more });

test('only fields that are named go out, each of its kind', () => {
    const run = runForAll({ id: 'a'.repeat(16), view: view(), now: { doing: 'It walks on', keys: ['W', 'LEAK', { LEAK: 1 }], health: 20, food: 'LEAK', at_place: ['LEAK'], LEAK: 1 }, picture: 'LEAK' });
    const out = gate(NOW, { runs: [{ ...run, LEAK: 'x' }], more: 2, reached: 'LEAK', LEAK: 1 });
    assert.doesNotMatch(JSON.stringify(out), /LEAK/);
    assert.deepEqual(out, { runs: [{ id: 'a'.repeat(16), about: 'The bot walks', part: { n: 1, of: 3, about: 'Around a wall' }, doing: 'It walks on', hands: true, keys: ['W'], health: 20, food: null, seconds: 5, picture: null }], more: 2, reached: false, live: false });
    // every field of the page, given something else than it takes
    const poison = (form) => typeof form === 'function' ? { LEAK: 'LEAK' } : Array.isArray(form) ? [poison(form[0]), 'in C:\\LEAK', null] : { ...Object.fromEntries(Object.entries(form).map(([name, inner]) => [name, poison(inner)])), LEAK: 'LEAK' };
    for (const form of [NOW, PAGE]) assert.doesNotMatch(JSON.stringify(gate(form, poison(form))), /LEAK/);
    const inherited = Object.create({ about: 'LEAK' });
    assert.doesNotMatch(JSON.stringify(gate(NOW, { runs: [inherited] })), /LEAK/);
});

test('a live test whose words are held back has other ones', () => {
    assert.equal(runForAll({ id: 'a', view: view({ about: 'See C:\\LEAK' }) }).about, 'The bot plays in the real game');
});

test('a part that is the whole test is not told twice', () => {
    assert.equal(runForAll({ id: 'a', view: view({ part: { n: 1, of: 1, about: 'The bot walks' } }) }).part.about, null);
    assert.equal(runForAll({ id: 'a', view: view() }).part.about, 'Around a wall');
});

test('why an agent runs a test, and its command, are not shown as what it is about', () => {
    const about = (more) => runForAll({ id: '', view: view(more) }).about;
    assert.equal(about({ about: 'LEAK why', about_told: false }), 'The bot plays in the real game');
    // an owner's page of an older version does not say it
    assert.equal(about({ about: 'LEAK why', about_told: undefined, why: null }), 'The bot plays in the real game');
    assert.equal(about({ about: 'Runs "leak"', about_told: undefined }), 'The bot plays in the real game');
});

test('pictures come only from games the queue started, and only bots that play are shown', () => {
    assert.equal(isSure(view()), true);
    assert.equal(isSure(view({ by_queue: false })), false);
    for (const key of ['here/old-123-1798231387915', 'here/test-1798231387915-12', 'nzxt/1798231387915-48368', 'nzxt/place-1']) assert.equal(isSure(view({ by_queue: undefined, key })), false, key);
    assert.equal(isSure(view({ by_queue: undefined })), true);
    for (const more of [{ state: 'waits' }, { state: 'ended' }, { game: false }, { tool: true }, { tool: undefined }, { game: undefined }]) assert.equal(isShown(view(more)), false);
});

test('a picture keeps nothing but what one sees', () => {
    const { body, width } = cleanJpeg(jpeg());
    assert.equal(width, 640);
    assert.doesNotMatch(body.toString('latin1'), /LEAK|Exif|Users|JFIF/);
    assert.deepEqual([...body.subarray(-2)], [0xff, 0xd9]);
    assert.equal(cleanJpeg(jpeg(1280), 640), null);
    for (const wrong of [Buffer.alloc(0), Buffer.from('LEAK'), jpeg().subarray(0, 60), Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff])]) assert.equal(cleanJpeg(wrong), null);
});

test('a yes counts for what was seen, and a new part of it waits again', () => {
    const item = (what, answers) => itemOf('ask', 'x', { parts: { what, answers } });
    assert.equal(standOf({}, item('a', [])), 'new');
    const yes = yesFor(null, item('a', ['1']));
    assert.equal(standOf({ 'ask x': yes }, item('a', ['1'])), 'yes');
    assert.equal(standOf({ 'ask x': yes }, item('a', ['1', '2'])), 'more');
    assert.equal(standOf({ 'ask x': yes }, item('b', ['1'])), 'more');
    assert.equal(standOf({ 'ask x': { no: true } }, item('b', ['1'])), 'no');
    assert.equal(yesFor(yes, item('a', ['1', '2'])).key, yes.key, 'its address stays when an answer comes');
    assert.notEqual(yesFor({ no: true }, item('a', ['1'])).key, yes.key, 'after it was taken back it has a new one');
    assert.notEqual(item('a', ['1']).see, item('a', ['2']).see);
});

// ---- the program has nothing else in it ----

test('the public page itself shows only what the yes was for, and asks again when a text that stayed off would not any more', () => {
    const entry = { id: 'a', at: 1, state: 'sent', text: 'like in the greenhouse', test: { about: 'The bot walks', about_told: true }, answers: [{ at: '2026-12-25T20:45:15Z', text: 'It does.' }] };
    const film = { id: 'f', name: 'calm' }, wish = { say: 'Digs with the button held' }, sha = 'a'.repeat(64);
    const state = new PublicState(folder());
    state.begin();
    const wall = { feedback: { entries: [entry] }, films: { get: () => ({ file: 'x' }) }, recordings: { get: () => null }, wishes: { list: () => [wish] }, filmList: () => [film] };
    const owner = new PublicSwitch(state);
    owner._hashOf = () => sha;
    const allow = () => { owner.change({ show: owner.told(wall).items.map(({ id, see }) => ({ id, see })) }, wall); return state.settings().shown; };
    let shown = allow();
    const none = namesIn();
    assert.equal(yesToAsk(shown, entry, [], none).answers.length, 1);
    assert.equal(yesToAsk(shown, { ...entry, text: 'other words' }, [], none), null);
    assert.equal(yesToAsk(shown, { ...entry, answers: [...entry.answers, { at: '2026-12-26T20:45:15Z', text: 'New.' }] }, [], none).answers.length, 1, 'a new answer waits');
    assert.ok(yesToFilm(shown, film, null, none) && yesToWish(shown, wish, none));
    assert.equal(yesToFilm(shown, { ...film, name: 'another' }, null, none), null);
    assert.equal(yesToFilm(shown, film, { summary: 'new words' }, none), null);
    assert.equal(yesToWish(shown, { say: 'Something else' }, none), false);
    // the owner is told that it stays off, and presses "Show all"
    state.change({ places: ['greenhouse'] });
    assert.match(owner.told(wall).items[0].held.join(), /greenhouse/);
    shown = allow();
    assert.equal(owner.told(wall).items[0].stand, 'yes');
    assert.equal(yesToAsk(shown, entry, [], none), null, 'the name is an ordinary word now');
    state.change({ places: [] });
    assert.equal(owner.told(wall).items[0].stand, 'more', 'and the owner is asked');
    assert.ok(shown[`wish ${wishHash(wish)}`].key);
});

test('no page makes HTML of a text, and none can be framed or run what is not its own', async () => {
    for (const dir of ['page', 'public']) for (const name of readdirSync(path.join(wall_dir, dir)).filter(file => file.endsWith('.js'))) assert.doesNotMatch(readFileSync(path.join(wall_dir, dir, name), 'utf8'), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|srcdoc|\beval\(|new Function/, name);
    const { get, close } = await site();
    try {
        assert.match(await get('/'), /content-security-policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\r/);
    } finally { await close(); }
    assert.match(readFileSync(path.join(wall_dir, 'server.js'), 'utf8'), /^const HEADERS = .*default-src 'self'; img-src 'self' blob: data:; frame-ancestors 'none'"/m);
});

test('no code that writes notes, sends mail or gives orders is loaded', () => {
    const seen = new Set();
    const read = (name) => {
        if (seen.has(name)) return;
        seen.add(name);
        const text = readFileSync(path.join(wall_dir, name), 'utf8');
        for (const [, other] of text.matchAll(/from '\.\/([^']+)'/g)) read(other);
        for (const [, other] of text.matchAll(/from '([^']+)'/g)) assert.match(other, /^(node:|\.\/)/, `${name} uses a package`);
        assert.doesNotMatch(text, /\bimport\(|\beval\(|new Function/);
        assert.doesNotMatch(text, /child_process/, `${name} starts programs`);
    };
    read('public.js');
    assert.deepEqual([...seen].sort(), ['public.js', 'public_films.js', 'public_limits.js', 'public_owner.js', 'public_state.js', 'public_view.js', 'public_words.js', 'public_yes.js']);
});

// ---- limits ----

test('a visitor and all together have a limit, and it fills up again', () => {
    let now = 1e6;
    const limits = new Limits({ visitor: { per_s: 2, most: 3 }, all: { per_s: 100, most: 8 }, visitors: 3 }, () => now);
    const from = (address) => limits.ask({ 'cf-connecting-ip': address });
    assert.deepEqual([1, 2, 3, 4].map(() => !!from('1.1.1.1')), [true, true, true, false]);
    assert.ok(from('1.1.1.2'));
    now += 1000;
    assert.ok(from('1.1.1.1'));
    for (let i = 0; i < 50; i++) from(`2.2.2.${i}`);
    assert.ok(limits.visitors.size <= 4, 'those that are remembered stay few');
    assert.equal(from('1.1.1.9'), null, 'all together have had enough');
    now += 1e6;
    limits.forget();
    assert.equal(limits.visitors.size, 0);
    const measure = new Measure(1000, 1000, () => now);
    assert.equal(measure.borrow(1000), 0);
    assert.equal(measure.borrow(500), 500);
});

test('who asks is known by the address of Cloudflare, and a household with IPv6 is one', () => {
    const who = (address) => visitorOf({ 'cf-connecting-ip': address });
    assert.equal(who('9.8.7.6'), '9.8.7.6');
    assert.equal(who('2001:db8:1:2:aaaa::1'), who('2001:0db8:0001:0002:bbbb:cccc:dddd:eeee'));
    assert.equal(who('2001:db8:1:3::1'), who('2001:db8:1:2::1'), 'a /56 is one');
    assert.equal(who('2001:db8:1:12ff::1'), who('2001:db8:1:1200::1'));
    assert.notEqual(who('2001:db8:1:100::1'), who('2001:db8:1:2::1'));
    assert.equal(who('::1'), '0:0:0:0');
    for (const odd of ['1:2:3:4:5:6:7::', 'fe80::1%eth0', '1::%a:b:c:d:e:f:g:h:i']) assert.equal(typeof who(odd), 'string', odd);
    for (const odd of [undefined, '', 'x', '1.1.1.1, 2.2.2.2', '::ffff:1.2.3.4', ['1.1.1.1']]) assert.equal(who(odd), 'here');
});

test('words have a limit in bytes, for one visitor and for all', () => {
    let now = 1e6;
    const limits = new Limits({ word_bytes: { per_s: 100, most: 250 }, visitor_words: { per_s: 10, most: 100 }, refusal_bytes: { per_s: 1, most: 50 } }, () => now);
    const [one, two, three] = [1, 2, 3].map(i => limits.ask({ 'cf-connecting-ip': `1.1.1.${i}` }));
    assert.deepEqual([limits.words(one, 100), limits.words(one, 1)], [true, false], 'one has had enough');
    assert.equal(limits.words(two, 100), true, 'which is not taken from another');
    assert.equal(limits.words(three, 100), false, 'all have had enough');
    assert.deepEqual([limits.words(null, 50), limits.words(null, 1)], [true, false], 'refusals have their own');
    now += 5000;
    assert.equal(limits.words(one, 50), true);
});

test('the public program is not told the keys of whoever starts it', () => {
    const env = { SystemRoot: 'a', Path: 'b', LOCALAPPDATA: 'c', USERPROFILE: 'd', USERNAME: 'e', TEMP: 'f', TEST_PUBLIC_PORT: '1' };
    assert.deepEqual(publicEnv({ ...env, OPENAI_API_KEY: 'x', GH_TOKEN: 'x', NODE_OPTIONS: '--inspect', PATHEXT: 'x', MY_TEST_KEY: 'x' }), env);
    const start = readFileSync(path.join(wall_dir, 'start.mjs'), 'utf8');
    assert.match(start, /env = publicEnv\(process\.env\)/);
    assert.match(start, /script: 'public\.js'[^}]* env, flags: publicFlags\(\) }/);
});

test('the public program runs with what it is allowed, and could not start a program, read elsewhere or change the owner\'s yes', async () => {
    const dir = folder();
    const state = new PublicState(dir);
    state.begin();
    state.change({ on: true, sure: true, names: ['somebody'] });
    const flags = publicFlags(dir), env = { ...publicEnv(process.env), TEST_PUBLIC_DIR: dir, TEST_WALL_PORT: '1' };
    const probe = `
        const fs = require('node:fs'), tries = {
            start: () => require('node:child_process').execFileSync(process.execPath, ['-v']),
            thread: () => new (require('node:worker_threads').Worker)('1', { eval: true }),
            keys: () => fs.readFileSync(${JSON.stringify(path.join(wall_dir, '../../keys.example.json'))}),
            home: () => fs.readdirSync(require('node:os').homedir()),
            code: () => fs.writeFileSync(${JSON.stringify(path.join(wall_dir, 'probe.tmp'))}, ''),
            yes: () => fs.writeFileSync(${JSON.stringify(path.join(dir, 'settings.json'))}, '{}'),
            film: () => fs.writeFileSync(${JSON.stringify(path.join(dir, 'films.json'))}, '[]'),
            settings: () => fs.readFileSync(${JSON.stringify(path.join(dir, 'settings.json'))}),
        };
        console.log(JSON.stringify(Object.fromEntries(Object.entries(tries).map(([name, go]) => { try { go(); return [name, 'may']; } catch (error) { return [name, error.code]; } }))));`;
    const { stdout, stderr } = spawnSync(process.execPath, [...flags, '-e', probe], { env, encoding: 'utf8' });
    const no = 'ERR_ACCESS_DENIED';
    assert.deepEqual(JSON.parse(stdout || 'null'), { start: no, thread: no, keys: no, home: no, code: no, yes: no, film: no, settings: 'may' }, stderr);

    const free = net.createServer().listen(0, '127.0.0.1');
    await new Promise(resolve => { free.once('listening', resolve); });
    const { port } = free.address();
    await new Promise(resolve => { free.close(resolve); });
    const program = spawn(process.execPath, [...flags, path.join(wall_dir, 'public.js')], { env: { ...env, TEST_PUBLIC_PORT: String(port), TEST_WALL_DEBUG: '1' }, stdio: ['ignore', 'ignore', 'pipe'] });
    let wrong = '';
    program.stderr.on('data', part => { wrong += part; });
    try {
        await until(`it answers: ${wrong}`, () => fetch(`http://127.0.0.1:${port}/page.json`).then(({ ok }) => ok, () => false));
        await until('it tells the owner who watches', () => state.told()?.watching === 1, 5000);
        assert.doesNotMatch(wrong, /ERR_ACCESS_DENIED/);
    } finally {
        program.kill();
    }
});

test('a word without an end is held back at once', () => {
    for (const text of ['a'.repeat(20000), 'a-'.repeat(10000), '1.'.repeat(10000), `see ${'a/b.'.repeat(5000)}`]) {
        const began = performance.now();
        assert.equal(secretIn(text)?.why, 'a very long word');
        assert.ok(performance.now() - began < 200);
    }
    const began = performance.now();
    secretIn(`${'a'.repeat(390)} `.repeat(15));
    assert.ok(performance.now() - began < 500, 'and just below that it does not take long');
    assert.equal(secretIn('the bot walks '.repeat(400)), null);
});

/** The owner's switch, and what their page is told: whether it is on, whether live tests show, and the file where their names are missing. */
function switchOf(state) {
    const owner = new PublicSwitch(state), wall = { feedback: { entries: [] }, films: {}, recordings: {}, wishes: { list: () => [] }, filmList: () => [] };
    return { change: what => owner.change(what, wall), told: () => { const { on, live, unnamed } = owner.told(wall); return [on, live, unnamed]; } };
}
const written = (state) => JSON.parse(readFileSync(path.join(state.dir, 'settings.json'), 'utf8'));

test('a new page is off, and a name in the list does not turn it on', () => {
    const state = new PublicState(folder());
    state.begin();
    assert.equal(written(state).on, false);
    const { told } = switchOf(state);
    assert.deepEqual(told(), [false, false, state.file]);
    state.change({ names: ['somebody'] });
    assert.deepEqual(told(), [false, false, null]);
});

test('settings that say on, but not that the owner pressed it, are off and stay off whatever else changes', () => {
    // as the first version of the page wrote them
    const old = { on: true, sure: false, live: false, shown: {}, names: [], places: ['x-y'], own: ['x-y'], address: null };
    const changes = { nothing: () => {}, 'a film allowed': ({ state }) => state.change({ shown: { 'film x': { what: 'a' } } }), 'something kept private': ({ state, owner }) => { state.change({ shown: { 'film x': { what: 'a' } } }); owner.change({ hide: ['film x'] }); },
        'live tests': ({ owner }) => { owner.change({ live: true }); owner.change({ live: false }); }, places: ({ state }) => state.change({ places: ['x-y', 'z-z'], own: [] }), names: ({ state }) => state.change({ names: ['somebody'] }) };
    for (const names of [[], [' '], ['somebody']]) for (const [what, change] of Object.entries(changes)) {
        const state = new PublicState(folder());
        writeFileSync(state.file, JSON.stringify({ ...old, names }));
        const owner = switchOf(state), why = `${what}, names ${JSON.stringify(names)}`;
        assert.equal(owner.told()[0], false, why);
        change({ state, owner });
        assert.equal(owner.told()[0], false, `after ${why}`);
        // and a name that is written into the file by hand after that
        writeFileSync(state.file, JSON.stringify({ ...written(state), names: ['somebody', 'another'] }));
        assert.equal(new PublicState(state.dir).settings().on, false, `a name by hand after ${why}`);
    }
});

test('only the owner turns the page on, and is told then that their names are missing', () => {
    const state = new PublicState(folder());
    state.begin();
    const { change, told } = switchOf(state);
    change({ on: true });
    assert.deepEqual(told(), [true, false, state.file]);
    state.change({ names: ['somebody'] });
    assert.deepEqual(told(), [true, false, null], 'and it stays on');
    change({ on: false });
    state.change({ names: [] });
    state.change({ names: ['somebody'] });
    assert.deepEqual(told(), [false, false, null], 'off stays off');
    change({ live: true });
    assert.deepEqual(told(), [false, true, null], 'running tests have a yes of their own');
    assert.throws(() => change({ live: 'yes' }), /Not known/);
});

test('the page of made-up tests has a public switch of its own, not the owner\'s', async () => {
    const owners = folder(), server = net.createServer();
    const port = await new Promise(resolve => { server.listen(0, '127.0.0.1', () => { const { port: free } = server.address(); server.close(() => resolve(free)); }); });
    const env = { ...process.env, TEST_PUBLIC_DIR: owners, TEST_WALL_PORT: String(port), TEST_WALL_NOTES: folder(), TEST_WALL_FILMS: folder(), TEST_WALL_RECORDINGS: folder() };
    const child = spawn(process.execPath, [path.join(wall_dir, 'pretend.js'), '0', '6'], { env, stdio: 'ignore' });
    const over = new Promise(resolve => { child.on('exit', resolve); });
    try {
        const url = `http://127.0.0.1:${port}`;
        const press = () => fetch(`${url}/public`, { method: 'POST', headers: { origin: url }, body: '{"on":true}' }).then(answer => answer.ok && answer.json(), () => null);
        assert.equal((await until('it is turned on', press, 5000)).on, true);
        assert.deepEqual(readdirSync(owners), [], 'nothing is written where the owner\'s would be');
    } finally {
        await over; // it ends by itself, and its page with it
    }
});

// ---- the server ----

/** A request as it is written, so that it can be an odd one. */
function raw(port, text) {
    return new Promise((resolve, reject) => {
        const socket = net.connect(port, '127.0.0.1', () => socket.end(text));
        const parts = [];
        socket.on('data', part => parts.push(part));
        socket.on('close', () => resolve(Buffer.concat(parts).toString('latin1')));
        socket.on('error', reject);
        socket.setTimeout(8000, () => socket.destroy());
    });
}

async function site({ settings = {}, limits, hosts } = {}) {
    const dir = folder();
    const state = new PublicState(dir);
    state.begin();
    state.change({ on: true, sure: true, names: ['somebody'], live: true, ...settings });
    const page = new PublicPage({ state, limits, owner_port: 1 });
    const server = await servePublic(page, 0, { hosts });
    const { port } = server.address();
    const close = () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    const get = (where, headers = {}, method = 'GET') => raw(port, `${method} ${where} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n${Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`).join('')}\r\n`);
    return { dir, state, page, port, close, get };
}
const status = (answer) => Number(answer.match(/^HTTP\/1\.1 (\d+)/)?.[1] ?? 0);

test('there is only what is on the list of addresses, and only to look at', async () => {
    const { page, port, get, close } = await site({ limits: new Limits({ visitor: { per_s: 1000, most: 1000 } }) });
    try {
        const html = await get('/');
        assert.equal(status(html), 200);
        const files = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map(([, where]) => where);
        assert.equal(files.length, 3);
        assert.match(await get('/robots.txt'), /Allow: \//);
        for (const where of ['/', '/page.json', '/now.json', ...files]) {
            const answer = await get(where);
            assert.equal(status(answer), 200, where);
            assert.match(answer, /content-security-policy: default-src 'none';/);
            assert.match(answer, /x-frame-options: DENY/);
            assert.match(answer, /x-robots-tag: noarchive/);
            assert.doesNotMatch(answer, /set-cookie|x-powered-by|access-control/i);
            const head = await get(where, {}, 'HEAD');
            assert.equal(status(head), 200);
            assert.equal(head.split('\r\n\r\n')[1], '');
            for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'TRACE', 'PROPFIND']) assert.equal(status(await get(where, {}, method)), 404, `${method} ${where}`);
        }
        const odd = ['/index.html', '/public.js', '/app.js', '/live', '/films', '/feedback', '/public', '/wishes', '/kept/x', '//', '/./', '/?', '/?a=b', '/now.json?x=1', '/page.json/', '/%2e%2e/public.js', '/../server.js', '/..%2f..%2fkeys.json', '/film/../../x.mp4', '\\', '/film/..\\x.mp4',
            `/film/${'a'.repeat(32)}.mp4`, `/film/${'a'.repeat(32)}.mp4%00`, `/picture/${'A'.repeat(32)}.jpg`, '/live/0000000000000000.jpg', '/live/0000000000000000.mp4', '/live/0000000000000000.webm', '/live/0000000000000000/video', '/live?big=1', '/now.json?big=1', '/constructor', '/__proto__', '/toString', 'http://127.0.0.1:8600/films', 'http://127.0.0.1/', '*', `/${'a'.repeat(9000)}`, '/C:/Windows/win.ini', '/con', '/page.json\t', '/#x'];
        for (const where of odd) {
            const answer = await get(where);
            assert.ok([404, 0].includes(status(answer)), `${where}: ${status(answer)}`);
            assert.doesNotMatch(answer, /Error|\bat |node:|[A-Z]:\\|8600/, where);
        }
        // a body is not read, and a second request hidden in it is not answered as one
        assert.equal(status(await raw(port, `POST /page.json HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Length: 50\r\n\r\nGET / HTTP/1.1\r\nHost: x\r\n\r\n`)), 404);
        for (const text of ['GET / HTTP/1.1\r\n\r\n', 'LEAK\r\n\r\n', `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n`, `CONNECT 127.0.0.1:8600 HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`, `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nX: ${'a'.repeat(20000)}\r\n\r\n`])
            assert.ok([0, 400, 404].includes(status(await raw(port, text))), text.slice(0, 40));
        const upgrade = await get('/live', { upgrade: 'websocket', connection: 'upgrade', 'sec-websocket-key': 'x', 'sec-websocket-version': 13 });
        assert.equal(status(upgrade), 404);
        for (const host of ['127.0.0.1:8600', 'evil.example', 'mindcraft.rionnag.net.evil.example', '']) assert.equal(status(await raw(port, `GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`)), 404, host);
        assert.equal(status(await raw(port, 'GET / HTTP/1.1\r\nHost: mindcraft.rionnag.net\r\nConnection: close\r\n\r\n')), 200);
        // headers that others trust change nothing
        assert.equal(status(await get('/', { 'x-forwarded-for': '1.1.1.1', 'x-original-url': '/public', 'x-forwarded-host': 'x', origin: 'http://x', cookie: 'a=b', referer: 'http://x' })), 200);
        assert.match((await get('/page.json', { 'accept-encoding': 'gzip' })), /content-encoding: gzip/);
        const etag = (await get('/page.json')).match(/etag: (.+)\r/)[1];
        assert.equal(status(await get('/page.json', { 'if-none-match': etag })), 304);
        // a mistake inside tells nothing
        page.find = () => { throw new Error('LEAK C:\\Users'); };
        const broken = await get('/page.json');
        assert.equal(status(broken), 404);
        assert.doesNotMatch(broken, /LEAK|Users/);
    } finally {
        await close();
    }
});

test('too many are told to come back, and the switch turns it off at once', async () => {
    const { page, state, get, close } = await site({ limits: new Limits({ visitor: { per_s: 0.001, most: 4 } }) });
    try {
        const from = (address) => get('/', { 'cf-connecting-ip': address });
        for (let i = 0; i < 4; i++) assert.equal(status(await from('1.1.1.1')), 200);
        const busy = await from('1.1.1.1');
        assert.equal(status(busy), 503);
        assert.match(busy, /retry-after: 60/);
        assert.match(busy, /Many people are watching/);
        assert.match(busy, /Try again in a minute/);
        const bare = await get('/page.json', { 'cf-connecting-ip': '1.1.1.1' });
        assert.equal(status(bare), 503);
        assert.match(bare, /retry-after: 60/);
        assert.ok(bare.length < 150, `a refusal is ${bare.length} bytes`);
        let again = used(page.limits.refusal_bytes);
        await wait(50);
        assert.ok((await from('1.1.1.1')).length < 150, 'also at / when too many are refused');
        again();
        assert.equal(status(await from('1.1.1.2')), 200, 'another visitor feels nothing of it');
        again = used(page.limits.word_bytes);
        await wait(50);
        assert.ok((await from('1.1.1.5')).length < 150, 'words have a limit for all');
        again();
        // pictures that are refused take nothing from the words
        const picture = 'c'.repeat(32);
        page.pictures = new Map([[picture, { plain: Buffer.alloc(5000), small: null, headers: { 'content-type': 'image/jpeg', etag: '"c"' } }]]);
        used(page.limits.picture_bytes);
        page.limits.word_bytes.per_s = 0;
        const words = page.limits.word_bytes.left;
        assert.equal(status(await get(`/picture/${picture}.jpg`, { 'cf-connecting-ip': '1.1.1.6' })), 503);
        assert.equal(page.limits.word_bytes.left, words);
        page.limits.word_bytes.per_s = 1e6;
        state.change({ on: false });
        await until('it is off', () => !page.on, 2000);
        assert.equal(status(await get('/film/x.mp4', { 'cf-connecting-ip': '3.3.3.3' })), 404, 'so that Cloudflare gives its copy up');
        for (const where of ['/', '/page.json', '/now.json']) {
            const answer = await get(where, { 'cf-connecting-ip': `3.3.3.${where.length}` });
            assert.equal(status(answer), 503, where);
            assert.match(answer, /resting/);
        }
        state.change({ on: true, sure: true });
        await until('it is on', () => page.on, 2000);
        assert.equal(status(await from('4.4.4.4')), 200);
        // what is hidden is not known any more
        writeFileSync(path.join(state.dir, 'settings.json'), '{"on": true, "hid');
        await until('it is off again', () => !page.on, 2000);
        assert.throws(() => new PublicSwitch(new PublicState(state.dir)).change({ on: true }), /cannot be read/);
    } finally {
        await close();
    }
});

test('one picture a second for all, and none when nobody looks or it is not sure', async () => {
    const { page, state, get, close } = await site();
    try {
        const sent = [];
        page.owner.open = () => {};
        page.owner.close = () => {};
        page.owner.look = (keys) => sent.push(keys);
        const [sure, not_sure] = ['here/1798231387915-1', 'here/old-1-1'];
        page.owner.runs.set(sure, { view: view({ key: sure }) });
        page.owner.runs.set(not_sure, { view: view({ key: not_sure, by_queue: false }) });
        await wait(1200);
        assert.deepEqual(sent.flat(), [], 'nobody looks');
        const now = async () => JSON.parse((await get('/now.json')).split('\r\n\r\n')[1]);
        let { runs, more } = await now();
        assert.equal(runs.length, 1);
        assert.equal(more, 1);
        await until('it is asked for', () => sent.at(-1)?.length, 3000);
        assert.deepEqual(sent.at(-1), [sure]);
        for (let i = 0; i < 20; i++) page._picture(sure, { old: false, body: jpeg() });
        assert.equal(page.live_pictures.size, 1);
        page._picture(not_sure, { old: false, body: jpeg() });
        page.live.get(sure).at = 0;
        page._picture(sure, { old: true, body: jpeg() });
        page._picture(sure, { old: false, body: jpeg(1280) });
        page._picture('here/unknown', { old: false, body: jpeg() });
        assert.equal(page.live_pictures.size, 1);
        ({ runs } = await now());
        assert.match(runs[0].picture, /^[0-9a-f]{16}$/);
        const picture = await get(`/live/${runs[0].picture}.jpg`);
        assert.equal(status(picture), 200);
        assert.doesNotMatch(picture, /LEAK|Exif/);
        for (let i = 0; i < 9; i++) { page.live.get(sure).at = 0; page._picture(sure, { old: false, body: jpeg() }); }
        assert.equal(page.live_pictures.size, 4, 'only the last ones are kept');
        // the owner takes the running tests back
        const last = JSON.parse((await get('/now.json')).split('\r\n\r\n')[1]).runs[0].picture;
        state.change({ live: false });
        assert.equal(status(await get(`/live/${last}.jpg`)), 200, 'for at most half a second');
        await until('it is gone', async () => status(await get(`/live/${last}.jpg`)) === 404, 1500);
        page._picture(sure, { old: false, body: jpeg() });
        assert.equal(page.live_pictures.size, 0, 'one that was on its way');
        const none = await now();
        assert.deepEqual([none.runs, none.more, none.live], [[], 0, false]);
        await until('no picture is asked for', () => sent.at(-1).length === 0, 2000);
        state.change({ live: true });
        await until('they are there again', async () => (await now()).runs.length === 1, 2000);
        for (const visitor of page.limits.visitors.values()) visitor.looked = 0;
        await until('nobody looks', () => sent.at(-1).length === 0 && page.live_pictures.size === 0, 3000);
    } finally {
        await close();
    }
});

test('the public page never asks for the smooth video of a test, only for a small picture a second', () => {
    const sent = [];
    const owner = new OwnerPage({ port: 1, told: () => {}, picture: () => {} });
    owner.socket = { readyState: 1, send: text => sent.push(JSON.parse(text)), close: () => {} };
    owner.look(['here/1798231387915-1']);
    // each word of it, so that nobody adds one without coming here
    assert.deepEqual(sent, [{ look: { tiles: { 'here/1798231387915-1': 640 }, big: null, small: true } }]);
});

test('nothing on the public side gets to the smooth video, at /video of the owner\'s page', async () => {
    // a visitor
    const { port, get, close } = await site({ limits: new Limits({ visitor: { per_s: 1000, most: 1000 } }) });
    try {
        for (const where of ['/video', '/video/', '/video.js', '/video?open=1', '/live/../video', '/%76ideo', '//video', 'http://127.0.0.1:8600/video']) {
            assert.equal(status(await get(where)), 404, where);
            assert.equal(status(await raw(port, `GET ${where} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`)), 404, `web socket ${where}`);
        }
    } finally {
        await close();
    }
    // the program itself: all that it can ask the owner's page for
    const asked = [];
    const { fetch: real_fetch, WebSocket: RealSocket } = globalThis;
    globalThis.fetch = where => { asked.push(where); return Promise.resolve(new Response('{}')); };
    globalThis.WebSocket = class extends EventTarget { constructor(where) { super(); asked.push(where); } close() {} };
    try {
        const owner = new OwnerPage({ port: 1 });
        const looks = Object.getOwnPropertyNames(OwnerPage.prototype).filter(name => !['constructor', '_ask', '_json', '_hear', '_see', '_gone', 'look', 'close'].includes(name));
        for (const name of looks) for (const id of ['x', '../video', '..', 'video']) for (const note of [undefined, 1, '../../../video']) await Promise.resolve().then(() => owner[name](id, note)).catch(() => {});
    } finally {
        Object.assign(globalThis, { fetch: real_fetch, WebSocket: RealSocket });
    }
    const wheres = [...new Set(asked.map(where => where.replace('//127.0.0.1:1', '')))].sort();
    assert.deepEqual(wheres, ['http:/changed/all', 'http:/films', 'http:/films/video', 'http:/films/video/note/1/clip.mp4', 'http:/films/video/note/NaN/clip.mp4', 'http:/films/video/video', 'http:/films/x', 'http:/films/x/note/1/clip.mp4', 'http:/films/x/note/NaN/clip.mp4', 'http:/films/x/video', 'http:/kept/video', 'http:/kept/x', 'http:/wishes', 'ws:/live']);
    // and what a visitor's browser gets
    for (const name of ['app.js', 'index.html', 'off.html']) assert.doesNotMatch(readFileSync(path.join(wall_dir, 'public', name), 'utf8'), /WebSocket|VideoDecoder|["'`]\/video/, name);
});

test('a film ends when it takes too long or its visitor is too slow, and not when it only waits for its turn', async () => {
    const name = 'a'.repeat(32), size = 30e6, film = path.join(folder(), 'film.mp4');
    writeFileSync(film, Buffer.alloc(size));
    /** Asks for the film, and takes it or not. How much came, and when it was over. */
    const watch = (port, takes, range = '') => new Promise(resolve => {
        const began = Date.now();
        let got = 0;
        const socket = net.connect(port, '127.0.0.1', () => socket.write(`GET /film/${name}.mp4 HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n${range}\r\n`));
        socket.on('data', part => { got += part.length; if (!takes) socket.pause(); });
        for (const what of ['close', 'error']) socket.on(what, () => resolve({ got, ms: Date.now() - began }));
    });
    const with_films = async (limits, use) => {
        const { page, port, close } = await site({ limits: new Limits(limits) });
        await page.reading; // which finds no films
        page._tick = () => {};
        page.shown_films = new Map([[name, { file: film, size }]]);
        try { await use(page, port); } finally { await close(); }
    };
    await Promise.all([
        with_films({ films: { visitor: 1, all: 1, longest_ms: 1e9, slow_ms: 600, slow_per_s: 50000 }, film_bytes: { per_s: 1e9, most: 1e9 } }, async (page, port) => {
            watch(port, false).catch(() => {});
            await until('it has the only place', () => page.limits.films === 1);
            assert.ok((await watch(port, true)).got < 200, 'no other gets a film');
            await until('its place is free again', () => page.limits.films === 0, 4000);
            assert.ok((await watch(port, true)).got > size, 'another gets it whole');
        }),
        with_films({ films: { visitor: 1, all: 1, longest_ms: 800, slow_ms: 1e9, slow_per_s: 1 }, film_bytes: { per_s: 2e5, most: 1000 } }, async (page, port) => {
            const { got, ms } = await watch(port, true);
            assert.ok(got < 1e6 && ms > 700 && ms < 4000, `${got} bytes in ${ms} ms`);
            await until('its place is free again', () => page.limits.films === 0, 4000);
        }),
        with_films({ films: { visitor: 1, all: 1, longest_ms: 1e9, slow_ms: 600, slow_per_s: 1e6 }, film_bytes: { per_s: 2e5, most: 1000 } }, async (page, port) => {
            const { got, ms } = await watch(port, true, 'Range: bytes=0-399999\r\n');
            assert.ok(got > 4e5 && ms > 1200, `${got} bytes in ${ms} ms`);
        }),
    ]);
});

test('no nonsense from a visitor ends the server or gets through to a file', async () => {
    const limits = new Limits({ visitor: { per_s: 1e5, most: 1e5 }, all: { per_s: 1e5, most: 1e5 } });
    const { page, port, get, close } = await site({ limits });
    try {
        page.owner._ask = where => { throw new Error(`asked for ${where}`); };
        page.owner.open = () => {};
        const messages = ['null', '{"look":{"tiles":null}}', '{"look":null}', '[]', '0', '""', '{', '{"__proto__":{"x":1}}', '['.repeat(50000), '{"note":{"number":"../../../outside"}}', '\u0000\u00ff', 'x'.repeat(2e6)];
        const wheres = ['/', '/live', '/page.json', '/now.json', '/films/x/keep', '/films/x/note/../../../outside/clip.mp4', '/films/x/note/..%2f..%2f..%2foutside/clip.mp4', '/note/../../../outside', '/public', '/feedback'];
        const refused = answer => [0, 400, 404].includes(status(answer)); // 0: it hung up
        for (const text of messages) {
            for (const where of wheres) {
                const answer = await raw(port, `POST ${where} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`).catch(() => '');
                assert.ok(refused(answer), `${where} ${text.slice(0, 40)}: ${status(answer)}`);
            }
            // a web socket is never opened, so what is sent as if it were is read by nobody
            const frame = Buffer.concat([Buffer.from([0x81, 0x80 | Math.min(text.length, 125), 0, 0, 0, 0]), Buffer.from(text.slice(0, 125))]).toString('latin1');
            const answer = await raw(port, `GET /live HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n${frame}`).catch(() => '');
            assert.ok(refused(answer), `web socket: ${status(answer)}`);
        }
        for (const number of ['../../../outside', '..%2f..%2f..%2foutside', '..\\..\\outside', '%2e%2e/%2e%2e', '-1', '1e9', 'null', '%00', '%zz'])
            for (const where of [`/picture/${number}.jpg`, `/film/${number}.mp4`, `/live/${number}.jpg`, `/films/x/note/${number}/clip.mp4`]) assert.ok(refused(await get(where)), where);
        assert.equal(status(await get('/')), 200, 'it still answers');
        assert.equal(status(await get('/now.json')), 200);
    } finally {
        await close();
    }
});

test('nonsense from the owner\'s page does not end the public one', async () => {
    const { page, get, close } = await site();
    try {
        page.owner.open = () => {};
        page.owner.close = () => {};
        for (const what of [null, 0, [], { feedback: 1 }, { feedback: [null, 1, { state: 'sent' }] }, { runs: 1, keys: null }, { runs: [null, 1, {}, view({ part: 5, started: 'x' })], keys: [view().key] }, { now: 5 }, { now: { key: view().key, keys: 7 } }]) {
            try { page.owner._hear(what); } catch { /* as the socket does */ }
            await get('/now.json');
            assert.doesNotThrow(() => page._look());
        }
        page.owner.films = () => Promise.resolve([null]);
        page._build = () => { throw new Error('odd'); };
        page._read();
        await page.reading;
        page.page = { ...page.page, plain: Buffer.from('to be hidden'), small: null };
        assert.match(await get('/page.json'), /to be hidden/);
        page.shown_films = new Set(['x']);
        page.shown_known = 'other';
        await wait(1200); // some ticks, each of which fails
        const answer = await get('/page.json');
        assert.equal(status(answer), 200);
        assert.doesNotMatch(answer, /to be hidden/);
        assert.equal(page.shown_films, null);
    } finally {
        await close();
    }
});

test('a page that was started before the owner\'s has everything soon after that is up, also when nobody looks', async () => {
    const { page, close } = await site();
    try {
        page.owner.open = () => {};
        page.owner.close = () => {};
        page.owner.letters = [];
        await page.reading;
        assert.equal(page.has_read, false);
        let reads = 0;
        page.owner.films = () => { reads++; return Promise.resolve([]); };
        page.owner.wishes = page.owner.changed = () => Promise.resolve([]);
        await until('it reads again', () => page.has_read, 5000);
        page.read_at = 0;
        await wait(1200);
        assert.equal(reads, 1, 'and then no more while nobody looks');
    } finally {
        await close();
    }
});

test('a page that a test makes has nothing to do with the owner\'s settings', () => {
    assert.equal(new Wall({ machines: [], feedback: new Feedback(folder(), {}) }).for_all, null);
});

test('the owner\'s page knows by the message that small pictures are enough', () => {
    const state = new PublicState(folder());
    state.begin();
    const feedback = new Feedback(folder(), { send: () => Promise.resolve('x'), mail: () => Promise.resolve([]) });
    const wall = new Wall({ machines: [], feedback, films: new Films({ from: [folder()], dir: folder() }), recordings: new Recordings(folder()), wishes: new Wishes(path.join(folder(), 'none.json')), who: () => Promise.resolve([]), for_all: new PublicSwitch(state) });
    const heard = {};
    const socket = { readyState: 1, bufferedAmount: 0, on: (what, does) => { heard[what] = does; }, send: () => {} };
    try {
        wall.connect(socket);
        const owner = new OwnerPage({ port: 1 });
        owner.socket = { readyState: 1, send: text => heard.message(Buffer.from(text)), close: () => {} };
        owner.look([]);
        assert.equal(wall.pages.get(socket).small, true);
        heard.message(Buffer.from('{"look":{"tiles":{}}}'));
        assert.equal(wall.pages.get(socket).small, false);
    } finally {
        heard.close();
        wall.timers.forEach(clearInterval);
        clearTimeout(wall.closing);
    }
});

// ---- together with the owner's page ----

test('a letter and a film go from the owner\'s page to everyone, without anything else', { skip: !has_ffmpeg && 'needs ffmpeg' }, async () => {
    const [notes_dir, films_dir, feedback_dir, wishes_dir, dir] = [folder(), folder(), folder(), folder(), folder()];
    const film = path.join(films_dir, 'low_tunnel.mp4');
    const done = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=20:duration=3', '-f', 'lavfi', '-i', 'sine=duration=3', '-metadata', 'title=LEAK title', '-metadata', 'comment=C:\\Users\\LEAK', '-pix_fmt', 'yuv420p', film], { encoding: 'utf8' });
    assert.equal(done.status, 0, done.stderr);
    const wishes_file = path.join(wishes_dir, 'wishes.json');
    writeFileSync(wishes_file, JSON.stringify([{ id: 'LEAK', say: 'Digs with the button held', about: ['dig'], state: 'in main', commit: '7caa8e10', since: '2026-12-25' }, { id: 'b', say: 'See LEAK.js', state: 'being built' }]));
    const letters = { sent: 1, thread: 'x' };
    const feedback = new Feedback(feedback_dir, { send: () => Promise.resolve(`msg_${letters.sent++}`), mail: () => Promise.resolve([]) });
    const films = new Films({ from: [films_dir], dir: notes_dir });
    const [{ id }] = films.list();
    const state = new PublicState(dir);
    state.begin();
    state.change({ on: true, sure: true, names: ['somebody'] });
    const wall = new Wall({ machines: [], feedback, films, recordings: new Recordings(folder()), wishes: new Wishes(wishes_file), who: () => Promise.resolve([{ path: 'C:/x/LEAK-place', name: 'LEAK-place', agents: [] }]), for_all: new PublicSwitch(state) });
    const owner = await serve(wall, 0);
    const owner_port = owner.address().port;
    const ask = async (where, what) => (await fetch(`http://127.0.0.1:${owner_port}${where}`, what && { method: 'POST', headers: { origin: `http://127.0.0.1:${owner_port}` }, body: JSON.stringify(what) })).json();
    await wall.noteFilm(id, 'keep', { note: { from: 10, to: 30, text: 'keep the head still here' } });
    await wall.noteFilm(id, 'send', {});
    await wall.noteFilm(id, 'keep', { note: { from: 5, to: 5, text: 'LEAK not sent yet' } });
    const [first] = feedback.entries;
    first.answers.push({ id: 'LEAK', text: 'It does now.', at: '2026-12-25T20:45:15Z' }, { id: 'LEAK2', text: 'See C:\\LEAK', at: '2026-12-25T20:46:15Z' });
    const live = feedback.keep({ at: Date.now(), text: 'why does it look down', test: { about: 'The bot walks', about_told: true, by_queue: true, whose: 'LEAK', session: 'LEAK', why: 'LEAK', command: 'LEAK' }, moment: { at: 1, body: jpeg(), doing: 'LEAK' }, before: [] });
    await feedback.send(live.id);
    // what it was about is the agent's reason, and nobody knows whose window the picture shows
    const unsure = feedback.keep({ at: 1000, text: 'and this one', test: { about: 'LEAK reason', about_told: false, by_queue: false }, moment: { at: 1, body: jpeg() }, before: [] });
    await feedback.send(unsure.id);
    const older = feedback.keep({ at: 900, text: 'an old one', test: { about: 'LEAK perhaps' }, moment: { at: 1, body: jpeg() }, before: [] });
    await feedback.send(older.id);
    const secret = feedback.keep({ at: Date.now(), text: 'it says LEAK.js there', test: { about: 'The bot walks' } });
    await feedback.send(secret.id);

    // a note that has been answered with a newer film. Both are the same one here
    wall.recordings.changed = () => [{ note: { number: 7, letter: first.id, text: 'LEAK', id: 'LEAK' }, before: { id, from: 10, to: 30, from_s: 0.5, to_s: 1.5, film: true, clip: false, LEAK: 1 }, after: { id, from: 20, from_s: 1, to_s: 2.25, same: 'LEAK', other_task: 'LEAK', found: true } },
        { note: { number: 8, letter: first.id }, before: { id, from_s: 0, to_s: 1, film: true }, after: null },
        { note: { number: 9, letter: first.id }, before: { id, from_s: 0, to_s: 1, film: true }, after: { id, from_s: 0, to_s: 1, same: false, found: false } }];

    const page = new PublicPage({ state, owner_port });
    const server = await servePublic(page, 0);
    const { port } = server.address();
    const copier = new Copier({ state, owner_port });
    try {
        const read = async () => (await fetch(`http://127.0.0.1:${port}/page.json`)).json();
        // before the owner says yes there is nothing, not even a copy
        const all_told = await until('the owner is asked about each', async () => { const now = await ask('/public'); return state.settings().places.length && now.items?.some(({ kind }) => kind === 'film') && now; });
        assert.equal(all_told.items.length, 8);
        assert.ok(all_told.items.every(({ stand }) => stand === 'new'));
        await until('the public page has read all', () => page.inner.listed.length && !page.reading);
        const none = await read();
        assert.deepEqual([none.films, none.asks, none.wishes], [[], [], { there: [], checked: [], built: [] }]);
        assert.equal(page.films.files.size, 0);
        const item = (told, name) => told.items.find(one => one.id === name);
        assert.equal(all_told.main, '/live', 'the page that / shows, which has the line while the public page is off');
        await ask('/public', { show: all_told.items.map(({ id: name, see }) => ({ id: name, see })) });

        const got = await until('the film is there', async () => { const now = await read(); return now.films.length && now.asks.length && now; });
        assert.doesNotMatch(JSON.stringify(got), /LEAK|7caa8e10|msg_|low_tunnel/);
        assert.equal(got.asks.length, 4);
        const [about_live, about_film, ...others] = got.asks;
        assert.deepEqual(others.map(({ about, picture, quotes }) => [about, picture, quotes[0].text]), [[null, null, 'and this one'], [null, null, 'an old one']]);
        assert.equal(about_live.about, 'The bot walks');
        assert.doesNotMatch(JSON.stringify(got), /"at"|[^\w.]\d{10,}\b|T\d\d:|\d\d:\d\d/, 'no time more exact than a day');
        assert.match(about_live.day, /^\d{4}-\d\d-\d\d$/);
        assert.equal(about_film.answers[0].at, undefined);
        assert.deepEqual(about_live.quotes.map(({ text }) => text), ['why does it look down']);
        assert.deepEqual(about_film.answers.map(({ text }) => text), ['It does now.']);
        assert.deepEqual(about_film.quotes, [{ text: 'keep the head still here', from_s: 0.5, to_s: 1.5 }]);
        assert.deepEqual(got.films[0].notes, [{ from: 10, to: 30, text: 'keep the head still here', ask: about_film.id }]);
        assert.equal(got.films[0].step, 0.05);
        const shown = got.films[0].id;
        assert.deepEqual(about_film.pairs, [{ before: { film: shown, from_s: 0.5, to_s: 1.5 }, now: { film: shown, from_s: 1, to_s: 2.25 }, place: 'other' }]);
        assert.deepEqual(about_live.pairs, []);
        assert.deepEqual(got.wishes.there, [{ say: 'Digs with the button held', since: '2026-12-25' }]);
        assert.deepEqual(got.wishes.built, []);

        const where = `http://127.0.0.1:${port}/film/${got.films[0].id}.mp4`;
        const whole = await fetch(where);
        assert.match(whole.headers.get('cache-control'), /public, max-age=3600, s-maxage=300/);
        assert.match(whole.headers.get('cdn-cache-control'), /max-age=300, must-revalidate, stale-if-error=0/);
        const same = await fetch(where, { headers: { 'if-none-match': whole.headers.get('etag') } });
        assert.equal(same.status, 304, 'who has it does not get it again');
        const body = Buffer.from(await whole.arrayBuffer());
        assert.doesNotMatch(body.toString('latin1'), /LEAK|soun/, 'no title, no comment, no sound');
        const piece = await fetch(where, { headers: { range: 'bytes=100-199' } });
        assert.equal(piece.status, 206);
        assert.ok(Buffer.from(await piece.arrayBuffer()).equals(body.subarray(100, 200)));
        assert.equal((await fetch(where, { headers: { range: 'bytes=99999999-' } })).status, 416);
        for (const range of ['bytes=-1', 'bytes=0-0,5-6', 'bytes=5-1', 'x', `bytes=${'9'.repeat(400)}-`]) { const answer = await fetch(where, { headers: { range } }); assert.ok([200, 206, 416].includes(answer.status), range); await answer.arrayBuffer(); }
        for (const name of [got.films[0].poster, about_live.picture]) {
            const picture = await fetch(`http://127.0.0.1:${port}/picture/${name}.jpg`);
            assert.equal(picture.status, 200);
            assert.doesNotMatch(Buffer.from(await picture.arrayBuffer()).toString('latin1'), /LEAK|Exif/);
        }

        // the owner is told what stays off even so
        let told = await ask('/public');
        assert.equal(told.running, true);
        assert.match(item(told, `ask ${first.id}`).held.join(), /an answer holds a file path/);
        assert.match(item(told, `ask ${secret.id}`).held.join(), /your note holds a file name \("LEAK\.js"\)/);
        assert.equal(told.items.filter(({ kind, held }) => kind === 'wish' && held.length).length, 1);

        // a new answer waits, and what was allowed stays
        first.answers.push({ id: 'n', text: 'A new answer', at: '2026-12-25T21:45:15Z' });
        wall._tellFeedback();
        const stale = told.items.find(one => one.id === `ask ${first.id}`).see;
        await wait(700);
        page._build(); // as every 30 s
        assert.deepEqual((await read()).asks.find(one => one.id === about_film.id).answers, [{ text: 'It does now.' }]);
        told = await ask('/public');
        assert.equal(item(told, `ask ${first.id}`).stand, 'more');
        const late = await fetch(`http://127.0.0.1:${owner_port}/public`, { method: 'POST', headers: { origin: `http://127.0.0.1:${owner_port}` }, body: JSON.stringify({ show: [{ id: `ask ${first.id}`, see: stale }] }) });
        assert.equal(late.ok, false, 'a yes to what was there before is none to the new answer');
        await ask('/public', { show: [{ id: `ask ${first.id}`, see: item(told, `ask ${first.id}`).see }] });
        await until('the new answer is there', async () => (await read()).asks.find(one => one.id === about_film.id)?.answers.length === 2, 5000);

        // taken back, and shown again under other addresses
        const shown_picture = `http://127.0.0.1:${port}/picture/${about_live.picture}.jpg`;
        await ask('/public', { hide: [`ask ${live.id}`] });
        await until('it is gone', async () => (await read()).asks.length === 3, 3000);
        assert.equal((await fetch(shown_picture)).status, 404, 'and its picture with it');
        await ask('/public', { hide: [`film ${id}`] });
        await until('the film is gone', async () => !(await read()).films.length, 3000);
        assert.equal((await fetch(where)).status, 404);
        told = await ask('/public');
        assert.equal(item(told, `film ${id}`).stand, 'no');
        await ask('/public', { show: [{ id: `film ${id}`, see: item(told, `film ${id}`).see }] });
        const back = await until('the film is there again', async () => (await read()).films[0], 8000);
        assert.notEqual(back.id, shown);
        assert.notEqual(back.poster, got.films[0].poster);
        assert.equal((await fetch(where)).status, 404, 'the old address is gone');

        // another film under the same name and with the same yes is not taken
        const { shown: allowed } = state.settings();
        state.change({ shown: { ...allowed, [`film ${id}`]: { ...allowed[`film ${id}`], what: 'f'.repeat(64) } } });
        await until('it is not shown', async () => !(await read()).films.length, 3000);
        await until('it was tried', () => copier.films.failed.size, 8000);
        assert.equal((await read()).films.length, 0);
        for (const origin of [null, 'null', 'http://evil.example', `http://127.0.0.1:${port}`]) {
            const refused = await fetch(`http://127.0.0.1:${owner_port}/public`, { method: 'POST', headers: origin ? { origin } : {}, body: '{"on":true}' });
            assert.equal(refused.status, 403, `another page in the browser cannot turn it on: ${origin}`);
        }
    } finally {
        copier.stop();
        await copier.busy;
        for (const [other] of wall.pages) other.terminate();
        await until('the owner\'s page knows that nobody looks', () => !wall.pages.size, 3000); // which sets its last timer
        for (const one of [server, owner]) { one.close(); one.closeAllConnections(); }
        wall.timers.forEach(clearInterval);
        clearTimeout(wall.closing);
    }
});

test('copies of films that are gone are deleted', () => {
    const dir = folder();
    const films = new FilmCopies(dir), read = new PublicFilms(dir);
    for (const id of ['a', 'b']) {
        writeFileSync(path.join(dir, `${id}.mp4`), id);
        writeFileSync(path.join(dir, 'p.jpg'), 'p');
        films._add(id, { id, poster: 'p' });
    }
    films.keepOnly(new Set(['b']));
    assert.equal(films.get('a'), null);
    assert.equal(films.files.has('a'), false);
    assert.ok(films.posters.has('p'), 'the other one has the same picture');
    assert.deepEqual([...new PublicFilms(dir).kept.keys()], ['b'], 'and it is still known after a restart');
    assert.deepEqual([read.refresh(), [...read.kept.keys()], read.refresh()], [true, ['b'], false], 'the page finds out by itself');
});
