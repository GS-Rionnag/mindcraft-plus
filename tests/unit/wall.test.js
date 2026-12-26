// The page that shows the running tests, and the queue that writes down what it shows. With made-up tests, and no game.

import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { WebSocket } from 'ws';
import { Feedback } from '../wall/feedback.js';
import { Films } from '../wall/films.js';
import { FarVideo, Here } from '../wall/machines.js';
import { frames } from '../wall/mp4.js';
import { findNote, setState, writeJson } from '../wall/note_file.mjs';
import { begun, setBegun } from '../wall/page/make.js';
import { Seen } from '../wall/page/seen.js';
import { Video, codecOf, delayFor } from '../wall/page/video.js';
import { Recordings } from '../wall/recordings.js';
import { Wall, serve } from '../wall/server.js';
import { Log, Packets, Source, ownCommit, saying } from '../wall/source.mjs';
import { LiveVideo } from '../wall/video.js';
import { Wishes, commitAt } from '../wall/wishes.js';
import { commandWords, keyWords, momentWords, outcome, partWords } from '../wall/words.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const queue = path.join(root, 'tests/wall/client-slot.mjs');
const temp = mkdtempSync(path.join(tmpdir(), 'wall-test-'));
after(() => rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

let made = 0;
function folders() {
    const dir = path.join(temp, String(made++));
    const [runs, slots] = [path.join(dir, 'runs'), path.join(dir, 'slots')];
    for (const at of [path.join(runs, 'runs'), path.join(runs, 'tests'), slots]) mkdirSync(at, { recursive: true });
    return { dir, runs, slots, env: { ...process.env, MINDCRAFT_TESTS_DIR: runs, CLIENT_SLOT_DIR: slots, ORCA_AGENT_SESSION_ID: 'agent-1', TEST_RUN_BY: '', TEST_RUN_WHY: '' } };
}

const until = async (what, fn, limit = 8000) => {
    for (const end = Date.now() + limit; Date.now() < end;) {
        const value = await fn();
        if (value) return value;
        await new Promise(resolve => { setTimeout(resolve, 30); });
    }
    throw new Error(`waited for ${what}`);
};

function start(args, env, cwd = root) {
    const child = spawn(process.execPath, args, { env, cwd });
    child.out = '';
    child.stdout.on('data', data => { child.out += data; });
    child.stderr.on('data', data => { child.err = (child.err ?? '') + data; });
    child.done = new Promise(resolve => { child.on('close', resolve); });
    return child;
}

test('the output of a test tells its section, checks and result', () => {
    const log = new Log();
    log.add('-- walking, and what it looks like (41 s)\nPASS  it walked to the gold block  [z 13.2, gold at 15]\nFAIL  no key is held aft');
    log.add('erwards  [key.jump]\r\n      walk took 12 s\n\u001b[32m\n-- a pit in the way (50 s)\n1 FAILED, 2 checks in 61 s. Screenshots: x\n');
    const { section, passed, failed, topics, checks, result } = log.told;
    assert.deepEqual([section, passed, failed, topics], ['a pit in the way', 1, 1, 1]);
    assert.deepEqual(checks[1], { what: 'no key is held afterwards', ok: false, detail: 'key.jump' });
    assert.match(result, /^1 FAILED/);
});

test('the output of practice courses tells which one runs', () => {
    const log = new Log();
    log.add('[2/6] base       steps_up         ok     5.6 s  score    98  turned 30\n[3/6] idea       one_gap          FAIL  40 s  score 9\n[4/6] idea  thin  ERROR no\n');
    assert.deepEqual([log.part.n, log.part.of, log.passed, log.failed], [5, 6, 1, 1]);
    assert.equal(log.checks[1].what, 'one gap, version idea');
});

test('commands are told in plain words, from every way to start them', () => {
    const about = (command) => commandWords(command.split(' '), root).about;
    assert.match(about('npm run test:client -- walk'), /^The bot walks to a block/);
    assert.match(about('node tests/client/run.js owner head gaze'), /^The bot moves its head .*\. And 2 other subjects$/);
    assert.match(about('npm --prefix scratch/pr2 run test:client -- use'), /uses things/);
    assert.match(about('node tests/client/fights.js --times 3 zombie:night:sword'), /a zombie at night with a sword/);
    assert.match(about('node tests/client/courses/run.js --candidates a,b=x --courses one_gap'), /^2 versions .*one gap$/);
    assert.match(about('node lab/some_thing.js 3'), /some thing/);
    assert.ok(about(''));
});

test('a check of the tools is told from a test of how the bot plays', () => {
    const tool = (command) => !!commandWords(command.split(' '), root).tool;
    assert.deepEqual(['npm run test:client -- owner takeover', 'node tests/wall/measure.js 6', 'npm test', 'npm run test:client -- owner walk', 'node tests/client/fights.js pen', 'npm run test:client'].map(tool),
        [true, true, true, false, false, false]);
    const wall = new Wall({ machines: [], feedback: new Feedback(path.join(folders().dir, 'none'), {}), who: () => Promise.resolve([{ path: 'C:/x', name: 'test-client', agents: [] }]) });
    wall.places = [{ path: 'C:/x', name: 'test-client', agents: [] }, { path: 'C:/y', name: 'mining', agents: [] }];
    const said = (run) => wall._view({ key: 'here/1', machine: { name: 'here' }, run: { id: '1', state: 'waits', command: ['node', 'tests/client/run.js', 'walk'], ...run }, now: null }).tool;
    assert.deepEqual([said({ for: 'mining' }), said({ for: 'test-client' }), said({ for: 'mining', test: { about: 'x', tool: true } })], [false, true, true]);
});

test('what goes on is said from the task, the keys and the test, in that order', () => {
    const run = { state: 'runs', parts: [], log: null, test: { section: 'a pit in the way', doing: null } };
    const status = { x: 1, bot: true, screen: null, down: ['key.forward', 'key.sprint', 'key.jump'] };
    assert.equal(momentWords(run, { status, task: { name: 'goTo', params: { target: { block_type: 'gold_block' } } } }), 'The bot goes to the gold block, running and jumping');
    assert.equal(momentWords(run, { status }), 'The bot is running and jumping: a pit in the way');
    assert.equal(momentWords({ state: 'runs', started: Date.now(), test: {}, log: { lines: [] } }, { status: { x: 1, bot: true, down: [] } }), null, 'the game has begun, whatever the test says');
    assert.equal(momentWords(run, null), 'A pit in the way');
    assert.equal(momentWords({ ...run, test: null, log: null }), null);
    assert.deepEqual(keyWords(['key.forward', 'key.attack', 'key.hotbar.3']), ['W', 'Left button', '3']);
});

test('an end is passed, failed with the first reason, stopped or scored', () => {
    const checks = [{ what: 'a', ok: true }, { what: 'it fell', ok: false }];
    const run = { id: '1', code: 1, test: { checks, passed: 1, failed: 1 } };
    assert.deepEqual(outcome(run), { how: 'failed', reason: '1 of 2 checks failed. It: it fell' });
    assert.equal(outcome({ ...run, code: 0 }).how, 'scored');
    assert.equal(outcome({ ...run, code: null }).how, 'stopped');
    assert.equal(outcome({ id: '1', code: 0, test: null, log: null }).how, 'passed');
    assert.equal(outcome({ id: 'old-1', code: null, test: null, log: null }).how, 'unknown');
    assert.deepEqual(partWords({ test: null, log: { topics: 1, section: 'x' }, parts: ['a', 'b', 'c'] }), { n: 2, of: 3, name: null });
    const fights = commandWords(['node', 'tests/client/fights.js', '--times', '5', 'flee', 'zombie:day:fists', 'pen'], null);
    assert.deepEqual(partWords({ test: null, log: { passed: 1, failed: 0, lines: ['x'] }, ...fights }), { n: 2, of: 3, name: 'a zombie by day with bare hands' });
});

test('the queue writes a run down, passes its output and exit code on, and says who and why', async () => {
    const { runs, slots, env } = folders();
    const child = start([queue, '--why', 'to see it', '--', 'node', '-e', 'console.log("out");console.error("bad");process.exit(3)'], env);
    assert.equal(await child.done, 3);
    assert.equal(child.out.trim(), 'out');
    assert.match(child.err, /bad/);
    const [name] = readdirSync(path.join(runs, 'runs')).filter(file => file.endsWith('.json'));
    const record = JSON.parse(readFileSync(path.join(runs, 'runs', name), 'utf8'));
    assert.deepEqual([record.code, record.why, record.by, record.command[0], path.resolve(record.root)], [3, 'to see it', 'agent-1', 'node', path.resolve(root)]);
    assert.ok(record.queued <= record.started && record.started <= record.ended);
    assert.deepEqual(readdirSync(slots).filter(file => /^(slot|wait)/.test(file)), []);
    const { changed: [run] } = new Source({ runs, slots }).scan();
    assert.equal(run.state, 'ended');
    assert.ok(run.log.lines.includes('out'));
});

test('the queue runs on when nothing can be written down', async () => {
    const { dir, env } = folders();
    writeFileSync(path.join(dir, 'file'), '');
    const child = start([queue, '--', 'node', '-e', 'console.log("fine")'], { ...env, MINDCRAFT_TESTS_DIR: path.join(dir, 'file') });
    assert.equal(await child.done, 0);
    assert.equal(child.out.trim(), 'fine');
});

test('the output is kept from the start and the end, and not all of it', async () => {
    const { runs, env } = folders();
    const child = start([queue, '--', 'node', '-e', 'for(let i=0;i<60000;i++)console.log("line",i,"x".repeat(40))'], env);
    await child.done;
    assert.match(child.out, /line 59999 /);
    const [name] = readdirSync(path.join(runs, 'runs')).filter(file => file.endsWith('.log'));
    const log = readFileSync(path.join(runs, 'runs', name), 'utf8');
    assert.ok(log.length < 1.3 * 2 ** 20 && log.startsWith('line 0 ') && log.trimEnd().endsWith('x'));
    assert.match(log, /line 59999 /);
});

test('runs of the queue without records are known by its tickets and slots', () => {
    const { runs, slots } = folders();
    const now = Date.now();
    // this process runs, its parent waits
    writeFileSync(path.join(slots, 'slot-1'), String(process.pid));
    writeFileSync(path.join(slots, 'ran-combat'), '');
    writeFileSync(path.join(slots, 'ran-players'), '');
    utimesSync(path.join(slots, 'ran-players'), new Date(now - 60000), new Date(now - 60000));
    writeFileSync(path.join(slots, `wait-2-${String(now).padStart(15, '0')}-${process.ppid}-players`), '');
    writeFileSync(path.join(slots, `wait-2-${String(now).padStart(15, '0')}-999999-gone`), '');
    const source = new Source({ runs, slots });
    source._askCommands = () => {};
    const { changed } = source.scan();
    assert.deepEqual(changed.map(({ state, whose, place }) => [state, whose, place]), [['waits', 'players', 1], ['runs', 'combat', null]]);
    assert.equal(source.scan().changed.length, 0); // nothing new
    rmSync(path.join(slots, 'slot-1'));
});

// a test that says what it does, with a game that is made up
const PLAYED = `
import { about, checked, doing, part, said, showGame, task } from ${JSON.stringify(pathToFileURL(path.join(root, 'tests/client/lib/wall.js')).href)};
let views = 0;
const last = { at: 0, answer: null };
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64');
about('The bot is made up');
part({ n: 3, of: 8, name: 'walk', about: 'It walks' });
task('goTo', { target: { block_type: 'gold_block' } });
said('bot', 'On my way');
checked('it stands', true, 'z 3');
showGame({ last, screenshots: '.', status: async () => { last.at = Date.now(); last.answer = { x: 1, y: 2, z: 3, bot: true, screen: null, down: ['key.forward'], health: 17, food: 20 }; },
    look: async op => { views++; process.stdout.write('view '); return { jpeg, n: views }; } });
setTimeout(() => { checked('it arrives', false, 'too late'); process.exit(1); }, Number(process.argv[2]));
`;

test('a page sees a running test, gets pictures only of what it shows, and the owner can say what is wrong', async () => {
    const { dir, runs, slots, env } = folders();
    const script = path.join(dir, 'played.mjs');
    writeFileSync(script, PLAYED);
    const sent = [];
    let mail = [];
    const mailbox = { handle: 'term_x', send: (to, subject, file) => { sent.push({ to, subject, text: readFileSync(file, 'utf8') }); return Promise.resolve('msg_1'); }, mail: () => Promise.resolve(mail) };
    const wall = new Wall({ machines: [new Here({ runs, slots })], feedback: new Feedback(path.join(dir, 'feedback'), mailbox),
        who: () => Promise.resolve([{ path: root, name: 'test-wall', agents: [{ id: 'agent-1', does: 'One screen', works: true }] }]) });
    const server = await serve(wall, 0);
    const { port } = server.address();
    const child = start([queue, '--', 'node', script, '6000'], env);
    const seen = { runs: new Map(), pictures: 0, now: null, big: null, feedback: [] };
    const page = new WebSocket(`ws://127.0.0.1:${port}/live`, { origin: `http://127.0.0.1:${port}` });
    page.on('message', (data, binary) => {
        if (binary) return seen.pictures++;
        const message = JSON.parse(data.toString());
        for (const run of message.runs ?? []) seen.runs.set(run.key, run);
        Object.assign(seen, Object.fromEntries(['now', 'big', 'feedback'].filter(name => message[name]).map(name => [name, message[name]])));
    });
    try {
        const run = await until('the run', () => [...seen.runs.values()].find(({ sees, whose, part, passed }) => sees === 'live' && whose === 'test wall' && part && passed)); // the test says one after the other
        assert.deepEqual([run.about, run.part.n, run.part.of, run.why, run.passed, run.failed], ['The bot is made up', 3, 8, 'One screen', 1, 0]);
        assert.ok(!JSON.stringify(run).includes('token'));
        await new Promise(resolve => { setTimeout(resolve, 1200); });
        assert.equal(child.out, '', 'nothing is drawn while nobody looks');
        page.send(JSON.stringify({ look: { tiles: { [run.key]: 320 }, big: run.key } }));
        await until('pictures', () => seen.pictures > 3);
        await until('what goes on', () => seen.now?.health === 17 && seen.big?.messages.length);
        assert.equal(seen.now.doing, 'The bot goes to the gold block, walking');
        assert.deepEqual(seen.now.keys, ['W']);

        const say = (body, headers = { origin: `http://127.0.0.1:${port}` }) => new Promise((resolve, reject) => {
            const req = request({ host: '127.0.0.1', port, path: '/feedback', method: 'POST', headers }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
            req.on('error', reject);
            req.end(JSON.stringify(body));
        });
        assert.equal(await say({ key: run.key, text: 'x' }, { origin: 'http://evil.example' }), 403);
        assert.equal(await say({ key: run.key, text: 'x' }, {}), 403);
        assert.equal(sent.length, 0);
        // what the page says was on the screen when the writing began, and not what is there by now
        const jpeg = Buffer.from([0xff, 0xd8, 1, 2, 3]);
        const shown = { at: new Date(2026, 0, 2, 3, 4, 5).getTime(), doing: 'The bot looks round', keys: ['A'], part: { n: 2, of: 8, name: 'turn' }, jpeg: jpeg.toString('base64') };
        assert.equal(await say({ key: run.key, text: 'It turns "round"', seen: shown }), 200);
        assert.match(sent[0].text, /It turns "round"[\s\S]*Part: 2 of 8, turn[\s\S]*When: 2026-01-02 03:04:05[\s\S]*The bot looks round. Held: A[\s\S]*orca_session_id:agent-1[\s\S]*picture\.jpg/);
        const [kept] = wall.feedback.entries;
        assert.equal(kept.state, 'sent');
        assert.deepEqual(readFileSync(path.join(wall.feedback.dir, kept.id, 'picture.jpg')), jpeg);
        assert.deepEqual(readdirSync(path.join(wall.feedback.dir, kept.id)).filter(name => name.endsWith('.jpg')), ['picture.jpg']);
        assert.ok(!readFileSync(path.join(wall.feedback.dir, kept.id, 'feedback.json'), 'utf8').includes('body'));
        assert.ok(!readFileSync(path.join(wall.feedback.dir, kept.id, 'test.json'), 'utf8').includes('"token"'));
        mail = [{ id: 'msg_2', thread: 'msg_1', text: 'It is fixed', at: 'now' }, { id: 'msg_3', thread: 'other', text: 'no', at: 'now' }];
        assert.equal(await wall.feedback.look(), true);
        assert.equal(await wall.feedback.look(), false);
        assert.deepEqual(kept.answers.map(({ text }) => text), ['It is fixed']);

        page.send(JSON.stringify({ look: { tiles: {}, big: null } }));
        await new Promise(resolve => { setTimeout(resolve, 400); });
        const drawn = child.out;
        await new Promise(resolve => { setTimeout(resolve, 700); });
        assert.equal(child.out, drawn, 'nothing is drawn when nobody looks any more');
        assert.equal(await child.done, 1);
        const ended = await until('the end', () => [...seen.runs.values()].find(({ state }) => state === 'ended'));
        assert.deepEqual([ended.how, ended.reason], ['failed', '1 of 2 checks failed. It: it arrives']);
        assert.equal(wall.runs.get(run.key).last, null, 'no picture of it is kept');
    } finally {
        page.close();
        await until('the page to be gone', () => !wall.pages.size);
        clearTimeout(wall.closing);
        wall.timers.forEach(clearInterval);
        wall.machines[0].close();
        server.close();
        server.closeAllConnections();
    }
});

test('a page of another site gets nothing', async () => {
    const { dir, runs, slots } = folders();
    const wall = new Wall({ machines: [new Here({ runs, slots })], feedback: new Feedback(path.join(dir, 'feedback'), {}), who: () => Promise.resolve([]) });
    const server = await serve(wall, 0);
    const { port } = server.address();
    const status = (headers) => new Promise(resolve => { request({ host: '127.0.0.1', port, path: '/', headers }, res => { res.resume(); resolve(res.statusCode); }).end(); });
    assert.equal(await status({}), 200);
    assert.equal(await status({ host: 'evil.example' }), 403);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/live`, { origin: 'http://evil.example' });
    await new Promise(resolve => { socket.on('error', resolve); });
    assert.equal(wall.pages.size, 0);
    server.close();
    server.closeAllConnections();
});

test('a note that could not be sent is kept, and can be sent again', async () => {
    const { dir } = folders();
    let works = false;
    const feedback = new Feedback(path.join(dir, 'feedback'), { handle: 't', send: () => works ? Promise.resolve('msg_9') : Promise.reject(new Error('Orca is closed')) });
    const { id } = feedback.keep({ at: Date.now(), text: 'it looks away', test: { about: 'x', command: 'y', machine: 'this PC' } });
    await feedback.send(id);
    assert.deepEqual([feedback.entries[0].state, feedback.entries[0].problem], ['failed', 'Orca is closed']);
    works = true;
    const again = new Feedback(path.join(dir, 'feedback'), feedback.mailbox); // the page was started anew
    await again.send(id);
    assert.deepEqual([again.entries[0].state, again.entries[0].text], ['sent', 'it looks away']);
});

test('the words are on the disk before the mail goes, and a page that was closed meanwhile says so', async () => {
    const { dir } = folders();
    const at = path.join(dir, 'feedback');
    let arrives;
    const feedback = new Feedback(at, { handle: 'a', send: () => new Promise(resolve => { arrives = resolve; }) });
    const { id } = feedback.keep({ at: Date.now(), text: 'the words of the owner', test: { about: 'x' } });
    const sending = feedback.send(id);
    const [entry] = new Feedback(at, {}).entries; // the page was killed here, and started anew
    assert.deepEqual([entry.text, entry.state], ['the words of the owner', 'failed']);
    assert.match(entry.problem, /may have arrived/);
    arrives('msg_1');
    assert.equal((await sending).state, 'sent');

    const other = feedback.keep({ at: Date.now(), text: 'more words', test: { about: 'y' } });
    mkdirSync(path.join(at, other.id, 'message.md')); // so that it cannot be written
    await assert.rejects(feedback.send(other.id), /only on this page/);
    assert.equal(feedback.entries.at(-1).state, 'failed');
    rmSync(path.join(at, other.id, 'message.md'), { recursive: true });
    const again = feedback.send(other.id);
    arrives('msg_2');
    assert.equal((await again).state, 'sent');
});

test('what is not sent stays in the list however many come after it, and answers are looked for where each was sent from', async () => {
    const { dir } = folders();
    const at = path.join(dir, 'feedback');
    const asked = [];
    const mailbox = { handle: 'term_A', send: () => Promise.resolve('msg_1'), mail: (others) => { asked.push(...others.filter(name => name)); return Promise.resolve([]); } };
    const feedback = new Feedback(at, mailbox);
    const unsent = feedback.keep({ at: 1, text: 'waits', test: { about: 'x' } });
    for (let i = 0; i < 45; i++) await feedback.send(feedback.keep({ at: 2, text: `${i}`, test: { about: 'x' } }).id);
    for (const some of [feedback, new Feedback(at, mailbox)]) assert.deepEqual([some.entries.length, some.isUnsent(unsent.id)], [40, true]);
    await feedback.look();
    assert.deepEqual([...new Set(asked)], ['term_A']);
});

/** A made-up computer with one test, and a page that looks at it. */
function lookedAt() {
    const calls = { picture: 0, now: 0 };
    const wait = (ms, value) => new Promise(resolve => { setTimeout(resolve, ms, value); });
    const machine = { name: 'far', label: 'far', open() {}, close() {}, scan: () => Promise.resolve(null),
        now: () => { calls.now++; return wait(5, null); }, picture: () => { calls.picture++; return wait(5, { type: 'image/jpeg', n: calls.picture, at: Date.now(), body: Buffer.from([0xff, 0xd8]) }); } };
    const wall = new Wall({ machines: [machine], feedback: new Feedback(path.join(folders().dir, 'none'), {}), who: () => Promise.resolve([]) });
    const arrives = async () => {
        machine.scan = () => Promise.resolve({ ids: ['1'], changed: [{ id: '1', state: 'runs', live: true, started: 1, queued: 1, command: ['node', 'x.js'], root: null, log: null, test: null }] });
        await wall._scan(machine);
        machine.scan = () => Promise.resolve({ ids: ['1'], changed: [] });
    };
    const page = { tiles: {}, big: null, told: new Map() };
    const socket = { readyState: 1, bufferedAmount: 0, send() {} };
    wall.pages.set(socket, page);
    const look = (big) => wall._pageLooks(socket, page, { tiles: big ? { [big]: 640 } : {}, big });
    return { wall, calls, arrives, look, machine, wait };
}

test('a page that says what it shows before that test is known gets its pictures when it comes', async () => {
    const { calls, arrives, look, wait } = lookedAt();
    look('far/1');
    await wait(50);
    assert.equal(calls.picture, 0);
    await arrives();
    await until('pictures', () => calls.picture > 1);
    look(null);
});

test('the pictures go on after a page was loaded again, whichever of the two loops noticed', async () => {
    const { wall, calls, arrives, look, machine, wait } = lookedAt();
    await arrives();
    look('far/1');
    await until('pictures', () => calls.picture > 1);
    let answer = null;
    machine.now = () => new Promise(resolve => { answer = resolve; }); // the slow loop waits, and does not see that nobody looks
    await until('the slow loop to wait', () => answer);
    look(null);
    await until('the quick loop to end', () => !wall.runs.get('far/1').watched.has('_watchPicture'));
    look('far/1');
    const before = calls.picture;
    await until('pictures again', () => calls.picture > before + 1);
    look(null);
    answer(null);
    await wait(20);
});

test('words that an older page sends with the id of a marked moment are not lost', async () => {
    const { dir } = folders();
    const wall = new Wall({ machines: [], feedback: new Feedback(path.join(dir, 'feedback'), { handle: 'a', send: () => Promise.resolve('msg_1') }), who: () => Promise.resolve([]) });
    const mailed = ({ id }) => readFileSync(path.join(dir, 'feedback', id, 'message.md'), 'utf8');
    const marked = () => wall.feedback.keep({ at: 5, text: '', test: { about: 'The bot digs' }, moment: { at: 5, body: Buffer.from([0xff, 0xd8]) } });
    const first = await wall.say({ key: 'here/1', id: marked().id, text: 'it falls into the lava' });
    assert.match(mailed(first), /"it falls into the lava"[^]*picture\.jpg/);
    const second = await wall.say({ key: 'here/1', id: first.id, text: 'and then burns', about: 'The bot digs' });
    assert.notEqual(second.id, first.id);
    assert.match(mailed(second), /"and then burns"/);
    const wordless = mailed(await wall.say({ id: marked().id }));
    assert.match(wordless, /without a word/);
    assert.doesNotMatch(wordless, /""/);
});

test('the picture of the first letter stays beside the words, and words go before pictures when there is no room', async () => {
    let room = 1000;
    const stored = {};
    const storage = Object.create({
        getItem: key => stored[key] ?? null,
        removeItem(key) { delete stored[key]; delete storage[key]; },
        setItem(key, value) {
            const used = Object.entries(stored).reduce((sum, [name, text]) => sum + (name === key ? 0 : text.length), 0);
            if (used + value.length > room) throw new Error('full');
            stored[key] = storage[key] = value;
        },
    });
    globalThis.localStorage = storage;
    try {
        const reads = [];
        const seen = new Seen(blob => new Promise(resolve => { reads.push(() => resolve(`text of ${blob}`)); }));
        seen.keep('a', { at: 1 }, 'one');
        await until('the picture to be read', () => reads.length);
        const sent = seen.of('a'); // sent at once, before it is text
        reads.shift()();
        assert.deepEqual(await sent, { at: 1, jpeg: 'text of one' });
        assert.deepEqual(begun('seen-a'), { at: 1, jpeg: 'text of one' });

        seen.keep('a', { at: 2 }, 'two');
        await until('the picture to be read', () => reads.length);
        seen.forget('a');
        reads.shift()();
        await new Promise(resolve => { setTimeout(resolve, 5); });
        assert.equal(await seen.of('a'), null, 'what was sent meanwhile does not come back');

        const lost = new Seen(() => Promise.reject(new Error('no')));
        lost.keep('a', { at: 3 }, 'three');
        assert.deepEqual(await lost.of('a'), { at: 3 });

        room = 120;
        setBegun('seen-b', { jpeg: 'x'.repeat(80) });
        setBegun('live-b', { text: 'y'.repeat(60) });
        assert.ok(stored['live-b'].includes('yyy') && !stored['seen-b']);
    } finally { delete globalThis.localStorage; }
});

test('whose a run is: by its workspace, by its agent, and else the folder it was started from', () => {
    const wall = new Wall({ machines: [], feedback: new Feedback(path.join(folders().dir, 'none'), {}), who: () => Promise.resolve([]) });
    wall.places = [{ path: '/home/x/floor-glance', name: 'Looks at the floor again', agents: [{ id: 'a-1', does: 'Looking', works: true }] }];
    const whose = (run) => wall._whose({ root: null, whose: null, by: null, why: null, ...run }).whose;
    assert.equal(whose({ for: 'floor-glance' }), 'Looks at the floor again');
    assert.equal(whose({ for: 'dev.tmp', by: 'a-1' }), 'Looks at the floor again');
    assert.equal(whose({ for: 'dev.tmp' }), 'folder dev.tmp');
    assert.equal(whose({ for: 'other' }), null);
    wall.places = [];
    assert.equal(whose({ for: 'dev.tmp' }), null, 'Orca has not answered yet');
});

test('packets are whole however the line cuts them, and one can only say something', () => {
    const packet = (text) => Buffer.concat([Buffer.from([0, 0, 0, 7]), saying({ text })]); // with the number of the video before it
    const all = Buffer.concat(['a', 'bb', 'x'.repeat(3000), ''].map(packet));
    for (const step of [1, 3, 7, 1000, all.length]) {
        const got = [];
        const packets = new Packets(part => got.push(JSON.parse(part.subarray(12).toString()).text.length), 4);
        for (let i = 0; i < all.length; i += step) packets.push(all.subarray(i, i + step));
        assert.deepEqual(got, [1, 2, 3000, 0], `in pieces of ${step}`);
    }
});

test('one video at a time: pages share it, the slowest says what has arrived, and another test ends it', () => {
    const page = () => Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, got: [], send(data) { this.got.push(typeof data === 'string' ? JSON.parse(data) : 'picture'); } });
    const says = (socket, what) => socket.emit('message', Buffer.from(JSON.stringify(what)));
    const calls = [];
    let give = null;
    const machine = { offset: 5, video: (id, size, each) => {
        calls.push(`open ${id} ${size.width}`);
        give = each;
        return { got: n => calls.push(`got ${n}`), key: () => calls.push('key'), close: () => calls.push(`close ${id}`) };
    } };
    const runs = new Map(['a', 'b', 'c'].map(id => [id, { key: id, machine, run: { id }, view: { video: id !== 'c' } }]));
    const live = new LiveVideo({ runs, _isNow: (entry, state) => calls.push(`now ${state}`) });
    const [one, two, three] = [page(), page(), page()];
    for (const socket of [one, two, three]) live.connect(socket);
    says(one, { open: { key: 'a', width: 1280 } });
    give(saying({ n: 1, key: true, state: 'x' }));
    says(two, { open: { key: 'a' } });
    give(saying({ n: 2, key: false }));
    says(one, { got: 2 });
    assert.deepEqual([one.got.filter(what => what === 'picture').length, two.got.filter(what => what === 'picture').length], [2, 0], 'a page begins with a key picture');
    assert.ok(live.comes('a') && live.tells('a') && !live.comes('b'));
    assert.deepEqual(calls.splice(0), ['open a 1280', 'now x', 'key', 'got 0']);
    for (const nonsense of [null, 5, { open: null }]) says(three, nonsense); // which must not end the server
    says(three, { open: { key: 'c' } });
    assert.equal(three.got.at(-1).again, true, 'a test without a video leaves the others alone');
    says(three, { open: { key: 'b' } });
    assert.deepEqual([one.got.at(-1), two.got.at(-1)], [1, 2].map(() => ({ end: 'Another test was opened', again: false })));
    three.emit('close');
    assert.deepEqual(calls, ['close a', 'open b 1280', 'close b']);
});

test('the end of a video is shown before it goes away, but closing it stops at once', async () => {
    const sockets = [];
    const stands = { VideoDecoder: class {
        constructor({ output }) { Object.assign(this, { output, state: 'configured', decodeQueueSize: 0 }); }
        configure() {}
        close() { this.state = 'closed'; }
        decode({ timestamp }) { this.decodeQueueSize++; setTimeout(() => { this.decodeQueueSize--; this.output({ timestamp, displayWidth: 16, displayHeight: 9, close() {} }); }, 20); }
    }, EncodedVideoChunk: class { constructor(what) { Object.assign(this, what); } }, location: { host: 'x' }, requestAnimationFrame: work => setTimeout(work, 5),
    WebSocket: class extends EventEmitter {
        constructor() { super(); this.readyState = 1; this.addEventListener = this.on; sockets.push(this); }
        send() {}
        close() {}
    } };
    stands.WebSocket.OPEN = 1;
    const before = Object.fromEntries(Object.keys(stands).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    for (const [name, value] of Object.entries(stands)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    const key = Buffer.from([0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x1f, 0, 0, 0, 1, 0x65, 7]);
    const gives = (socket, n, at) => {
        const packet = Buffer.concat([saying({ n, at, key: true }).subarray(4), key]);
        socket.emit('message', { data: packet.buffer.slice(packet.byteOffset, packet.byteOffset + packet.length) });
    };
    const video = new Video({ getContext: () => ({ drawImage() {} }), dataset: {}, width: 0, height: 0 }, () => {});
    try {
        for (const how of ['said', 'closed', 'finish', 'left']) {
            video.open(`far/${how}`);
            const socket = sockets.at(-1), began = Date.now();
            for (let n = 1; n <= 30; n++) gives(socket, n, began + n * 20);
            await until('the first picture', () => video.shows);
            const last = began + 600;
            if (how === 'said') socket.emit('message', { data: JSON.stringify({ end: 'The game is over', again: false }) });
            if (how === 'closed') socket.emit('close');
            if (how === 'finish') video.finish();
            if (how === 'left') video.open(null);
            assert.equal(video.shows, how !== 'left', how);
            if (how === 'left') continue;
            assert.ok(video.at < last);
            await until('the end', () => !video.shows);
            assert.equal(Math.round(video.at), last, how);
            video.open(null);
        }
    } finally {
        video.open(null);
        for (const [name, was] of Object.entries(before)) if (was) Object.defineProperty(globalThis, name, was); else delete globalThis[name];
    }
});

test('the clocks of two computers are compared before a video begins, and a slow start there is no difference', async () => {
    const there = new EventEmitter();
    const asked = [];
    const child = Object.assign(new EventEmitter(), { stdout: there, stdin: Object.assign(new EventEmitter(), { end() {}, write(line) {
        const { ping, open } = JSON.parse(line);
        if (ping) setTimeout(() => there.emit('data', Buffer.concat([Buffer.alloc(4), saying({ ping, at: Date.now() + 885 })])), 4);
        if (open) asked.push({ open, offset: far.offset });
    } }) });
    const far = new FarVideo('nowhere', () => child);
    try {
        const handle = far.open('run', {}, () => {}, () => {});
        await new Promise(resolve => { setTimeout(resolve, 60); });
        assert.equal(asked.length, 0, 'the program there has not begun');
        there.emit('data', Buffer.concat([Buffer.alloc(4), saying({ ready: true })]));
        await until('the video to be asked for', () => asked.length);
        assert.ok(Math.abs(asked[0].offset + 885) < 15, `${asked[0].offset}`);
        handle.close();
    } finally { far.close(); }
});

test('a video is shown as late as the line needs, and no later than bearable', () => {
    assert.equal(delayFor([]), 0);
    assert.equal(delayFor([60, 61, 60, 62, 60]), 1360);
    assert.equal(delayFor([60, 60, 900, 900, 900]), 1360);
    assert.equal(delayFor([60, 60, 9000, 9000]), 3060);
    const key = Uint8Array.from([0, 0, 0, 1, 9, 16, 0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x1f, 1, 0, 0, 0, 1, 0x68, 1, 0, 0, 1, 0x65, 7]);
    assert.equal(codecOf(key), 'avc1.42c01f');
    assert.equal(codecOf(Uint8Array.from([0, 0, 0, 1, 0x61, 7])), null);
});

test('a run that plays on another computer promises no picture from a window here', () => {
    const wall = new Wall({ machines: [], feedback: new Feedback(path.join(folders().dir, 'none'), {}), who: () => Promise.resolve([]) });
    const sees = (run) => wall._view({ key: 'here/1', machine: { name: 'here', label: 'this PC', windows: {} }, now: null,
        run: { id: '1', state: 'runs', started: 1, command: ['node', 'tests/client/digging.js'], root: null, log: null, test: null, live: false, ...run } }).sees;
    assert.equal(sees({ where: 'here' }), 'live');
    assert.equal(sees({ where: 'nzxt' }), null);
    assert.equal(sees({ where: 'nzxt', live: true }), 'live');
});

test('a test of an older branch is told from one that gives no video at the moment', () => {
    const wall = new Wall({ machines: [], feedback: new Feedback(path.join(folders().dir, 'none'), {}), who: () => Promise.resolve([]) });
    const video = (test, name = 'nzxt', live = true) => wall._view({ key: 'x/1', machine: { name, label: name }, now: null,
        run: { id: '1', state: 'runs', started: 1, command: ['node', 'tests/client/run.js'], root: null, log: null, live, test } }).video;
    assert.equal(video({ video: true }), true);
    assert.equal(video({ video: false }), false);
    assert.equal(video({}), null);
    assert.equal(video({}, 'here'), false, 'no test on this PC has it');
    assert.equal(video(null), false);
    assert.equal(video({ video: true }, 'nzxt', false), false);
});

test('words to a test that is gone from the page are kept, a second note is a new one, and none goes without words', async () => {
    const { dir } = folders();
    const wall = new Wall({ machines: [], feedback: new Feedback(path.join(dir, 'feedback'), { handle: 'a', send: () => Promise.resolve('msg_1') }), who: () => Promise.resolve([]) });
    const first = await wall.say({ key: 'here/1', text: 'it looks away', about: 'The bot digs' });
    assert.deepEqual([first.state, first.test.about], ['sent', 'The bot digs']);
    const second = await wall.say({ key: 'here/1', text: 'and then back', seen: { at: 5, jpeg: 'bm8gcGljdHVyZQ==' } });
    assert.deepEqual([second.at, second.picture], [5, false]); // that was no picture
    assert.notEqual(second.id, first.id);
    assert.deepEqual(wall.feedback.entries.map(({ text }) => text), ['it looks away', 'and then back']);
    await assert.rejects(wall.say({ key: 'here/1', text: ' ' }), /no words/);
    await assert.rejects(wall.say({ id: 'gone' }), /not known/);
});

test('a letter about a test that is gone from the page says which one it was', async () => {
    const { dir } = folders();
    const wall = new Wall({ machines: [], feedback: new Feedback(path.join(dir, 'feedback'), { handle: 'a', send: () => Promise.resolve('msg_1') }), who: () => Promise.resolve([]) });
    const mailed = ({ id }) => readFileSync(path.join(dir, 'feedback', id, 'message.md'), 'utf8');
    const first = await wall.say({ key: 'here/7-a', text: 'it looks away', about: 'The bot digs', whose: 'mining', session: 's-1', machine: 'this PC' });
    assert.match(mailed(first), /Test: The bot digs\n[^]*Whose: workspace mining, agent orca_session_id:s-1\nWhere: this PC\nThe run: here\/7-a\n/);
    assert.match(mailed(first), /There is no picture to it/);
    const nameless = mailed(await wall.say({ key: 'here/8-b', text: 'what was that' }));
    assert.match(nameless, /The run: here\/8-b/);
    assert.doesNotMatch(nameless, /null|undefined/);
});

test('a run is over when its number belongs to a younger process', async () => {
    const { runs, slots } = folders();
    const child = start(['-e', 'setInterval(() => {}, 1000)'], process.env);
    try {
        await new Promise(resolve => { setTimeout(resolve, 300); });
        const record = (id, queued) => writeFileSync(path.join(runs, 'runs', `${id}.json`), JSON.stringify({ id, pid: child.pid, queued, started: queued, ended: null, code: null, command: ['node', 'x.js'], kind: 2 }));
        record('1-old', Date.now() - 3600000);
        record('2-true', Date.now());
        const source = new Source({ runs, slots });
        const state = (id) => { source.scan(); return source.current.get(id)?.state; };
        await until('the old one to be over', () => state('1-old') === 'ended', 20000);
        assert.equal(state('2-true'), 'runs');
    } finally { child.kill(); }
});

// ---- films ----

const box = (type, ...parts) => {
    const data = Buffer.concat(parts);
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length + 8);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, data]);
};
const numbers = (...values) => {
    const data = Buffer.alloc(values.length * 4);
    values.forEach((value, i) => data.writeInt32BE(value, i * 4));
    return data;
};

/** The file of a film with an index and no pictures: ten frames of 512 in a second of 10240, as x264 writes them, with frames out of order. */
function madeFilm(more = '', edits = [1, 500, 1024, 65536]) {
    const later = [1024, 2560, 1024, 0, 512, 2560, 1024, 0, 512, 1024];
    return Buffer.concat([box('ftyp', Buffer.from('isom')), box('mdat', Buffer.from(`pictures${more}`)), box('moov', box('trak',
        box('tkhd', Buffer.alloc(76), numbers(1600 << 16, 450 << 16)), box('edts', box('elst', numbers(0, ...edits))),
        box('mdia', box('mdhd', numbers(0, 0, 0, 10240, 5120, 0)), box('hdlr', numbers(0, 0), Buffer.from('vide')),
            box('minf', box('stbl', box('stts', numbers(0, 1, 10, 512)), box('ctts', numbers(0, later.length, ...later.flatMap(value => [1, value]))))))))]);
}

test('the time of each frame is read from a film, in the order they show', () => {
    const { dir } = folders();
    writeFileSync(path.join(dir, 'a.mp4'), madeFilm());
    const { width, height, times, end } = frames(path.join(dir, 'a.mp4'));
    assert.deepEqual([width, height], [1600, 450]);
    assert.deepEqual(times.map(time => Math.round(time * 1000)), [0, 50, 100, 150, 200, 250, 300, 350, 400, 450]);
    assert.equal(Math.round(end * 1000), 500);
    // one whose picture begins 1.5 seconds late, by an empty piece
    writeFileSync(path.join(dir, 'late.mp4'), madeFilm('', [2, 15360, -1, 65536, 500, 1024, 65536]));
    assert.deepEqual(frames(path.join(dir, 'late.mp4')).times.slice(0, 2).map(time => Math.round(time * 1000)), [1500, 1550]);
    for (const cut of [madeFilm().subarray(0, 60), madeFilm().subarray(0, -30), Buffer.from('no film at all')]) {
        writeFileSync(path.join(dir, 'b.mp4'), cut);
        assert.equal(frames(path.join(dir, 'b.mp4')), null);
    }
});

test('notes stay with a film that is copied, and a note that makes no sense is not kept', () => {
    const { dir } = folders();
    const from = path.join(dir, 'films');
    mkdirSync(from);
    writeFileSync(path.join(from, 'first_run.mp4'), madeFilm());
    writeFileSync(path.join(from, 'half.mp4'), madeFilm().subarray(0, 80));
    const films = new Films({ from: [from, path.join(dir, 'not there')], dir: path.join(dir, 'notes') });
    const [{ id, name, frames: count }, ...others] = films.list();
    assert.deepEqual([name, count, others.length], ['first run', 10, 0]);
    const film = films.get(id);
    films.keep(film, { from: 5, to: 7, text: 'late' });
    const early = films.keep(film, { from: 1, to: 2, text: ' too stiff ', lines: [{ frame: 2, points: [[0, 0.5], [1, 1]] }] }, { 2: `data:image/jpeg;base64,${Buffer.from('jpg').toString('base64')}`, 3: 'data:image/jpeg;base64,AAAA' });
    assert.deepEqual(films.notes(id).map(({ text, from_s }) => [text, from_s]), [['too stiff', 0.05], ['late', 0.25]]);
    assert.deepEqual(readdirSync(path.join(dir, 'notes', id)).sort(), [`${early.id}-frame-2.jpg`, 'film.json', 'first_run.mp4', 'notes.json'].sort());
    for (const bad of [{ from: 3, to: 2, text: 'x' }, { from: 0, to: 10, text: 'x' }, { from: 0, to: 1 }, { from: 0.5, to: 1, text: 'x' }, { from: 0, to: 1, text: 'x', lines: [{ frame: '../2', points: [] }] },
        { from: 0, to: 1, text: 'x', lines: [{ frame: 1, points: [[2, 0]] }] }, { id: '../../x', from: 0, to: 1, text: 'x' }]) assert.throws(() => films.keep(film, bad), /cannot be kept/);
    // sent, and changed after that
    films.sent(id, [early.id], 'letter-1');
    assert.equal(films.notes(id)[0].letter, 'letter-1');
    films.keep(film, { ...early, text: 'still too stiff' });
    assert.deepEqual([films.notes(id).length, films.notes(id)[0].letter], [2, null]);
    films.drop(id, early.id);
    films.putBack(id);
    assert.deepEqual([films.notes(id)[0].text, films.pictures(id, films.notes(id)).length], ['still too stiff', 1]);
    assert.throws(() => films.putBack(id), /any more/);
    films.drop(id, early.id);
    films.drop(id, films.notes(id)[0].id);
    assert.deepEqual(readdirSync(path.join(dir, 'notes', id)).sort(), ['film.json', 'first_run.mp4', 'notes.json']);
    writeFileSync(path.join(from, 'copy.mp4'), madeFilm());
    films.keep(film, { from: 0, to: 1, text: 'one' });
    assert.equal(new Films({ from: [path.join(from, 'copy.mp4')], dir: path.join(dir, 'notes') }).list()[0].notes, 1);
});

test('a film that is made again under the same name leaves its notes, and the film they are about', () => {
    const { dir } = folders();
    const file = path.join(dir, 'films', 'run.mp4');
    mkdirSync(path.dirname(file));
    writeFileSync(file, madeFilm('one'));
    const films = new Films({ from: [file], dir: path.join(dir, 'notes') });
    const [{ id }] = films.list();
    films.keep(films.get(id), { from: 1, to: 2, text: 'too stiff' });
    writeFileSync(file, madeFilm('another'));
    // the page is still open on the first
    const kept = films.get(id);
    assert.deepEqual(readFileSync(kept.file), madeFilm('one'));
    films.keep(kept, { from: 3, to: 3, text: 'here too' });
    const all = films.list();
    assert.deepEqual(all.map(({ name, notes, older }) => [name, notes, older]), [['run', 0, false], ['run', 2, true]]);
    assert.equal(films.get(id).older.newer.id, all[0].id);
    // made again before the first note: the film is lost, and the words are not
    writeFileSync(file, madeFilm('the third'));
    const lost = films.get(all[0].id);
    assert.equal(lost.gone, true);
    films.keep(lost, { from: 0, to: 0, text: 'about the second' });
    const anew = new Films({ from: [file], dir: path.join(dir, 'notes') });
    assert.deepEqual(anew.list().map(({ notes }) => notes).sort(), [0, 1, 2]);
    assert.equal(anew.get(all[0].id).gone, true);
});

test('a film that cannot be read hides no other, and notes that cannot be read are set aside', () => {
    const { dir } = folders();
    writeFileSync(path.join(dir, 'good.mp4'), madeFilm());
    const bad = madeFilm('x');
    bad.write('xxxx', bad.indexOf('tkhd'), 'latin1');
    writeFileSync(path.join(dir, 'bad.mp4'), bad);
    const films = new Films({ from: [dir], dir: path.join(dir, 'notes') });
    const [{ id, name }, ...others] = films.list();
    assert.deepEqual([name, others.length], ['good', 0]);
    films.keep(films.get(id), { from: 0, to: 0, text: 'one' });
    writeFileSync(path.join(dir, 'notes', id, 'notes.json'), '[{"id": "a", "te');
    films.keep(films.get(id), { from: 0, to: 0, text: 'two' });
    assert.deepEqual(films.notes(id).map(({ text }) => text), ['two']);
    assert.ok(readdirSync(path.join(dir, 'notes', id)).some(file => file.startsWith('notes.json.damaged-')));
});

test('after a send that failed the letter is written anew, from the notes as they are then', async () => {
    const { dir } = folders();
    writeFileSync(path.join(dir, 'run.mp4'), madeFilm());
    const letters = [];
    let works = false;
    const mailbox = { handle: null, send: (to, subject, body) => { if (!works) return Promise.reject(new Error('Orca is closed')); letters.push(readFileSync(body, 'utf8')); return Promise.resolve('msg_1'); } };
    const wall = new Wall({ machines: [], feedback: new Feedback(path.join(dir, 'feedback'), mailbox), who: () => Promise.resolve([]), films: new Films({ from: [dir], dir: path.join(dir, 'notes') }) });
    const [{ id }] = wall.films.list();
    const notes = [];
    for (const text of ['one', 'two', 'three']) notes.push((await wall.noteFilm(id, 'keep', { note: { from: 0, to: 0, text } })).note);
    assert.equal((await wall.noteFilm(id, 'send', {})).state, 'failed');
    await wall.noteFilm(id, 'keep', { note: { ...notes[0], text: 'one changed' } });
    await wall.noteFilm(id, 'drop', { note: { id: notes[1].id } });
    works = true;
    assert.equal((await wall.noteFilm(id, 'send', {})).state, 'sent');
    assert.equal(letters.length, 1);
    assert.deepEqual([/"one changed"/.test(letters[0]), /"two"/.test(letters[0]), /"three"/.test(letters[0])], [true, false, true]);
    assert.deepEqual((await wall.film(id)).letters.map(({ state }) => state), ['sent']);
    await assert.rejects(wall.noteFilm(id, 'send', {}), /no new note/);
});

test('films of an older version stand last and name the newer one', () => {
    const { dir } = folders();
    for (const [name, at] of [['new', 100], ['old', 300], ['alone', 200]]) {
        writeFileSync(path.join(dir, `${name}.mp4`), madeFilm(name));
        utimesSync(path.join(dir, `${name}.mp4`), at, at);
    }
    const films = new Films({ from: [dir], dir: path.join(dir, 'notes') });
    const names = () => films.list().map(({ name, older }) => older ? `(${name})` : name);
    assert.deepEqual(names(), ['old', 'alone', 'new']);
    writeFileSync(path.join(dir, 'old.json'), '{"older": true, "newer": "new.mp4"}');
    writeFileSync(path.join(dir, 'alone.json'), '{"older": true, "newer": "gone.mp4"}');
    assert.deepEqual(names(), ['new', '(old)', '(alone)']);
    const [, old, alone] = [...films.films.values()];
    assert.deepEqual([old.older.newer.name, alone.older.newer], ['new', null]);
    writeFileSync(path.join(dir, 'old.json'), 'no json');
    assert.deepEqual(names(), ['old', 'new', '(alone)']);
});

test('a page gets a film in pieces, and its notes go out in one letter whose answer comes back', async () => {
    const { dir, runs, slots } = folders();
    const file = path.join(dir, 'run.mp4');
    writeFileSync(file, madeFilm());
    const sent = [];
    const mailbox = { handle: null, answers: [], send: (to, subject, body) => { sent.push({ to, subject, body: readFileSync(body, 'utf8') }); return Promise.resolve('msg_1'); }, mail: () => Promise.resolve(mailbox.answers) };
    const wall = new Wall({ machines: [new Here({ runs, slots })], feedback: new Feedback(path.join(dir, 'feedback'), mailbox), who: () => Promise.resolve([]), films: new Films({ from: [file], dir: path.join(dir, 'notes') }), recordings: new Recordings(path.join(dir, 'recordings')) });
    const server = await serve(wall, 0);
    const at = `http://127.0.0.1:${server.address().port}`;
    try {
        const [{ id }] = await (await fetch(`${at}/films`)).json();
        const whole = madeFilm();
        const piece = async (range) => {
            const got = await fetch(`${at}/films/${id}/video`, { headers: range ? { range } : {} });
            return [got.status, got.headers.get('content-range'), Buffer.from(await got.arrayBuffer())];
        };
        assert.deepEqual(await piece(null), [200, null, whole]);
        assert.deepEqual(await piece('bytes=4-9'), [206, `bytes 4-9/${whole.length}`, whole.subarray(4, 10)]);
        assert.deepEqual(await piece('bytes=100-'), [206, `bytes 100-${whole.length - 1}/${whole.length}`, whole.subarray(100)]);
        assert.deepEqual(await piece('bytes=-5'), [206, `bytes ${whole.length - 5}-${whole.length - 1}/${whole.length}`, whole.subarray(-5)]);
        assert.equal((await piece(`bytes=${whole.length}-`))[0], 416);
        assert.equal((await fetch(`${at}/films/none/video`)).status, 404);

        const say = (what, body) => fetch(`${at}/films/${id}/${what}`, { method: 'POST', headers: { origin: at }, body: JSON.stringify(body) });
        assert.equal((await fetch(`${at}/films/${id}/keep`, { method: 'POST', body: '{}' })).status, 403);
        assert.equal((await say('keep', { note: { from: 4, to: 2, text: 'x' } })).status, 400);
        assert.equal((await say('send', {})).status, 400);
        await say('keep', { note: { from: 2, to: 6, text: 'A person keeps running here', lines: [{ frame: 3, points: [[0.1, 0.2]] }] }, pictures: { 3: `data:image/jpeg;base64,${Buffer.from('jpg').toString('base64')}` } });
        await say('keep', { note: { from: 8, to: 8, text: 'It looks down for nothing' } });
        assert.deepEqual(await (await say('send', {})).json(), { state: 'sent', problem: null });
        assert.equal(sent.length, 1);
        assert.match(sent[0].body, /1\. From frame 2 to 6, 0:00\.10 to 0:00\.30:\n"A person keeps running here"\nThe owner drew on the picture: note-1-frame-3\.jpg/);
        assert.match(sent[0].body, /2\. Frame 8, at 0:00\.40:\n"It looks down for nothing"/);
        assert.ok(sent[0].body.includes(`Film: ${path.join(dir, 'notes', id, 'run.mp4')}`) && sent[0].body.includes(`made from ${file}`));
        const [entry] = wall.feedback.entries;
        assert.equal(readFileSync(path.join(dir, 'feedback', entry.id, 'note-1-frame-3.jpg'), 'utf8'), 'jpg');
        assert.equal((await say('send', {})).status, 400); // all of them are sent

        mailbox.answers.push({ id: 'msg_2', thread: 'msg_1', text: 'It runs on now', at: 'today' });
        const back = await until('the answer', async () => {
            wall.mail_at = 0;
            const film = await (await fetch(`${at}/films/${id}`)).json();
            return film.letters[0].answers.length && film;
        });
        assert.equal(back.letters[0].answers[0].text, 'It runs on now');
        assert.equal(back.file, undefined);
        assert.deepEqual(back.notes.map(({ letter }) => letter), [entry.id, entry.id]);
    } finally {
        server.close();
        server.closeAllConnections();
        wall.machines[0].close();
    }
});

test('a command that says nothing gives way to what the agent works on', () => {
    const wall = new Wall({ machines: [], feedback: new Feedback(path.join(folders().dir, 'none'), {}), who: () => Promise.resolve([]) });
    const view = (run) => wall._view({ key: 'here/1', machine: { name: 'here', label: 'this PC' }, run: { id: '1', state: 'waits', parts: [], ...run }, now: null });
    const { about, why, game } = view({ command: ['node', 'scratch/all.mjs'], why: 'The bot trades with a villager' });
    assert.deepEqual([about, why, game], ['The bot trades with a villager', null, true]);
    assert.equal(view({ command: ['node', 'lab/all.js'], game: false }).about, 'Something is worked out without a game');
    assert.equal(view({ command: ['npm', 'test'], why: 'Whether all is well' }).why, 'Whether all is well');
    assert.equal(view({ command: ['npm', 'test'] }).game, false);
});

test('a run that the queue sends to another computer is shown once, from there as soon as it is known there', () => {
    const [here, far] = [{ name: 'here', label: 'this PC' }, { name: 'nzxt', label: 'nzxt' }];
    const wall = new Wall({ machines: [here, far], feedback: new Feedback(path.join(folders().dir, 'none'), {}), who: () => Promise.resolve([]) });
    const known = (machine, run) => {
        const entry = { key: `${machine.name}/${run.id}`, machine, run: { state: 'runs', parts: [], command: ['node', 'tests/client/run.js', 'walk'], ...run }, now: null };
        entry.view = wall._view(entry);
        wall.runs.set(entry.key, entry);
    };
    const shown = () => {
        const said = [];
        wall.pages.set({ readyState: 1, send: text => said.push(JSON.parse(text)) }, { tiles: {}, big: null, told: new Map() });
        wall._tellRuns();
        wall.pages.clear();
        return said[0].runs.map(({ key, machine }) => [key, machine]);
    };
    known(here, { id: 'a', where: 'nzxt', slot: null });
    known(here, { id: 'b', where: 'here' });
    assert.deepEqual(shown(), [['here/a', 'nzxt'], ['here/b', 'this PC']]);
    known(far, { id: 'place-1', sent_by: 'a' });
    assert.deepEqual(shown(), [['here/b', 'this PC'], ['nzxt/place-1', 'nzxt']]);
});

// ---- runs that were filmed ----

/** A run of ten ticks with a film of ten pictures: two chapters, three ticks of thinking, and places on a line. */
function madeRun(dir, id, { began, shift = 0, waits = [], run = {}, events = [] }) {
    const at = path.join(dir, id);
    mkdirSync(at, { recursive: true });
    writeFileSync(path.join(at, 'film.mp4'), madeFilm(id));
    writeFileSync(path.join(at, 'ticks.json.gz'), gzipSync(JSON.stringify({ fields: ['tick', 'at', 'waits'], ticks: Array.from({ length: 10 }, (_, n) => [n, [10 * (n + shift), 64, 0], waits.includes(n) ? 1 : 0]) })));
    writeFileSync(path.join(at, 'events.jsonl'), [{ n: 0, kind: 'task', text: 'go to the house' }, { n: 6, kind: 'task', text: 'dig' }, ...events].map(event => JSON.stringify(event)).join('\n'));
    writeFileSync(path.join(at, 'run.json'), JSON.stringify({ id, scenario: 'big', title: 'First night', commit: 'aaaaaaa', began, ended: began + 500, result: 'home', film: { per_tick: 1 },
        chapters: [{ id: 'house', title: 'At the old house', edition: 'e1', from: 0, to: 4, result: 'done' }, { id: 'mine', title: 'The old mine', edition: 'e1', from: 5, to: 9, result: 'done' }], ...run }));
}

test('a run says how far it came, how fast against the last one, and what was thinking', async () => {
    const { dir } = folders();
    const runs = path.join(dir, 'recordings');
    madeRun(runs, 'one', { began: 1000 });
    madeRun(runs, 'two', { began: 2000, waits: [1, 2, 3], run: { stand_in: 'brain.js', commit: 'bbbbbbb' } });
    madeRun(runs, 'broken', { began: 500, run: { ended: null } });
    const recordings = new Recordings(runs);
    assert.deepEqual(recordings.list().map(({ id }) => id), ['two', 'one', 'broken']);
    assert.deepEqual(recordings.shown(), { latest: 'two', best: null, by: null });
    recordings.setBest('one');
    assert.deepEqual(recordings.shown(), { latest: 'two', best: 'one', by: 'owner' });
    const two = await recordings.about(recordings.get('two'));
    // ten ticks are half a second, and three of them were thinking
    assert.deepEqual(two.chapters.map(({ title, from, to, seconds, against }) => [title, from, to, seconds, against]), [['At the old house', 0, 4, 0.1, 'as fast'], ['The old mine', 5, 9, 0.25, 'as fast']]);
    assert.match(two.summary, /as fast as last time\. .*Came as far as: The old mine/);
    assert.deepEqual([two.newer, two.warnings.length], [null, 1]);
    const one = await recordings.about(recordings.get('one'));
    assert.deepEqual([one.newer, one.best, one.best_by], ['two', true, 'owner']);
    assert.match((await recordings.about(recordings.get('broken'))).summary, /^Broke off after 0:0/);
    // between two of one version, or on a busy PC, a difference is chance and is not told
    for (const run of [{ clean: false, commit: 'bbbbbbb' }, { commit: 'aaaaaaa' }]) {
        madeRun(runs, 'two', { began: 2000, waits: [1, 2, 3], run: { ...run, title: JSON.stringify(run) } });
        recordings.known.clear();
        const { chapters, summary } = recordings.about(recordings.get('two'));
        assert.deepEqual(chapters.map(({ against }) => against), [null, null]);
        assert.doesNotMatch(summary, /last time|fast|slow/);
    }
});

test('a newer run is told only of one that began before the run that is called the latest', () => {
    const { dir } = folders();
    ['first', 'middle', 'last'].forEach((id, i) => madeRun(dir, id, { began: 1000 * (i + 1) }));
    writeFileSync(path.join(dir, 'shown.json'), JSON.stringify({ latest: 'middle' }));
    const recordings = new Recordings(dir);
    const about = ['first', 'middle', 'last'].map(id => recordings.about(recordings.get(id)));
    assert.deepEqual(about.map(({ newer, latest }) => [newer, latest]), [['middle', false], [null, true], [null, false]]);
});

test('being stuck is jumped over, told at its end or, as the big run does, where it began', () => {
    const { dir } = folders();
    madeRun(dir, 'end', { began: 1, events: [{ n: 8, kind: 'stuck', text: 'x', data: { from: 3 } }] });
    madeRun(dir, 'begin', { began: 2, events: [{ n: 6, kind: 'stuck', text: 'nothing gained for 90 s', data: { from_wall: 1798260000000 } }] });
    madeRun(dir, 'none', { began: 3, events: [{ n: 9, kind: 'stuck', text: 'x', data: { from_wall: 1 } }] });
    const recordings = new Recordings(dir);
    const pauses = (id) => recordings.about(recordings.get(id)).pauses.map(({ from, to, text }) => [from, to, /^was stuck for/.test(text)]);
    assert.deepEqual([pauses('end'), pauses('begin'), pauses('none')], [[[3, 8, true]], [[6, 9, true]], []]);
});

test('the same moment of another run is the nearest place in the same chapter, or none', () => {
    const { dir } = folders();
    madeRun(dir, 'old', { began: 1 });
    madeRun(dir, 'new', { began: 2, shift: -1 });
    madeRun(dir, 'far', { began: 3, shift: 100 });
    madeRun(dir, 'other', { began: 4, run: { chapters: [{ id: 'tree', title: 'The first tree', from: 0, to: 9 }] } });
    const recordings = new Recordings(dir);
    const same = (row, id) => recordings.sameMoment(recordings.get('old'), row, recordings.get(id));
    assert.deepEqual(same(2, 'new'), { n: 3, same: true, other_task: false });
    assert.deepEqual(same(4, 'new'), { n: 0, same: false, other_task: false }); // it is there only in the next chapter
    assert.deepEqual(same(7, 'new'), { n: 8, same: true, other_task: false });
    assert.deepEqual(same(5, 'new'), { n: 6, same: true, other_task: true }); // at that place it does something else
    assert.deepEqual(same(2, 'far'), { n: 0, same: false, other_task: false });
    assert.equal(same(2, 'other'), null);
});

test('a note to a run goes through its states, from the page and from the command, until the owner says good', async () => {
    const { dir, runs, slots } = folders();
    const at = path.join(dir, 'recordings');
    madeRun(at, 'old', { began: 1 });
    madeRun(at, 'new', { began: 2 });
    const sent = [];
    const mailbox = { send: (to, subject, body) => { sent.push(readFileSync(body, 'utf8')); return Promise.resolve(`msg_${sent.length}`); }, mail: () => Promise.resolve([]) };
    const wall = new Wall({ machines: [new Here({ runs, slots })], feedback: new Feedback(path.join(dir, 'feedback'), mailbox), who: () => Promise.resolve([]), films: new Films({ from: [], dir: path.join(dir, 'notes') }), recordings: new Recordings(at) });
    const packed = [];
    wall.recordings.pack = (id, numbers) => { packed.push(id, ...numbers); return Promise.resolve(); }; // its films cannot be cut
    const server = await serve(wall, 0);
    const host = `http://127.0.0.1:${server.address().port}`;
    const get = async (where) => (await fetch(`${host}${where}`)).json();
    const say = (what, body) => fetch(`${host}/films/old/${what}`, { method: 'POST', headers: { origin: host }, body: JSON.stringify(body) });
    const note = (...words) => new Promise(resolve => {
        const child = spawn(process.execPath, [path.join(root, 'tests/wall/note.mjs'), ...words], { env: { ...process.env, TEST_WALL_RECORDINGS: at } });
        child.on('close', resolve);
    });
    const now = async () => (await get('/films/old')).notes.map(({ number, state }) => [number, state]);
    try {
        assert.deepEqual((await get('/films')).map(({ id, run, latest }) => [id, run, latest]), [['new', true, true], ['old', true, false]]);
        await say('keep', { note: { from: 6, to: 8, text: 'It lets go of the button' } });
        await say('keep', { note: { from: 1, to: 2, text: 'Too stiff' } });
        assert.deepEqual(await now(), [[2, null], [1, null]]);
        await say('drop', { note: { id: '2' } });
        assert.deepEqual(await now(), [[1, null]]);
        assert.equal((await say('answer', { number: 1, state: 'good' })).status, 400); // nothing came back yet
        assert.deepEqual(await (await say('send', {})).json(), { state: 'sent', problem: null });
        assert.deepEqual(packed, ['old', 1]);
        assert.match(sent[0], /Note 1\. From frame 6 to 8[\s\S]*Chapter: mine\. Rows 6 to 8\.[\s\S]*note\.mjs" <number> understood/);
        assert.equal((await say('keep', { note: { id: '1', from: 6, to: 8, text: 'other words' } })).status, 400); // people work on it

        assert.equal(await note('1', 'good', 'fine'), 2); // that is the owner's to say
        assert.equal(await note('9', 'understood', 'x'), 2);
        assert.equal(await note('1', 'look', 'now it holds'), 2); // without a film of it
        const picture = path.join(dir, 'aim.jpg');
        writeFileSync(picture, 'jpg');
        assert.equal(await note('1', 'understood', 'It stops at each block. It will hold on.', '--picture', picture), 0);
        const [seen] = (await get('/films/old')).notes;
        assert.equal(await (await fetch(`${host}/films/old/note/1/${seen.states.at(-1).picture}`)).text(), 'jpg');
        assert.equal((await fetch(`${host}/films/old/note/1/note.json`)).status, 404);
        assert.equal((await say('answer', { number: 1, state: 'not_meant', text: ' ' })).status, 400);
        await say('answer', { number: 1, state: 'not_meant', text: 'Only when it turns' });
        assert.match(sent[1], /to note 1: Not what I meant:\n"Only when it turns"/);
        assert.equal(await note('1', 'changing', 'It learns to hold on'), 0);
        assert.deepEqual(await get('/changed'), []);
        assert.equal(await note('1', 'look', 'Before in 6 of 8 runs, now in none', '--run', 'new'), 0);
        const [{ before, after }] = await get('/changed');
        assert.deepEqual([before.from, before.film, after.id, after.from, after.same], [6, true, 'new', 6, true]);
        await say('answer', { number: 1, state: 'not_yet', text: 'Still once' });
        assert.deepEqual([await now(), await get('/changed')], [[[1, 'not_yet']], []]);
        assert.equal(await note('1', 'look', 'Now in none', '--run', 'new'), 0);
        await say('answer', { number: 1, state: 'good' });
        assert.deepEqual(await now(), [[1, 'good']]);
        assert.match(sent.at(-1), /to note 1: Good\./);
    } finally {
        server.close();
        server.closeAllConnections();
        wall.machines[0].close();
    }
});

/** A page with runs in it, whose mail goes out when `mail.works`. */
function runWall(dir, mail) {
    const at = path.join(dir, 'recordings');
    const mailbox = { send: (to, subject, body) => { mail.tried = (mail.tried ?? 0) + 1; if (!mail.works) return Promise.reject(new Error('Orca is closed')); mail.sent.push(readFileSync(body, 'utf8')); return Promise.resolve(`msg_${mail.sent.length}`); }, mail: () => Promise.resolve([]) };
    const wall = new Wall({ machines: [], feedback: new Feedback(path.join(dir, 'feedback'), mailbox), who: () => Promise.resolve([]), films: new Films({ from: [path.join(dir, 'films')], dir: path.join(dir, 'notes') }), recordings: new Recordings(at) });
    wall.recordings.pack = () => Promise.resolve(); // its films cannot be cut
    return { wall, at, notes: async (id = 'old') => (await wall.film(id)).notes };
}

test('an answer that could not be written changes nothing, and one that could not be mailed says so and can be sent again', async () => {
    const { dir } = folders();
    const mail = { works: true, sent: [] };
    const { wall, at, notes } = runWall(dir, mail);
    madeRun(at, 'old', { began: 1 });
    madeRun(at, 'new', { began: 2 });
    await wall.noteFilm('old', 'keep', { note: { from: 1, to: 2, text: 'Too stiff' } });
    await wall.noteFilm('old', 'send', {});
    setState(1, 'understood', { text: 'It stops' }, at);
    const { keep } = wall.feedback;
    wall.feedback.keep = () => { throw new Error('the disk is full'); };
    await assert.rejects(wall.noteFilm('old', 'answer', { number: 1, state: 'not_meant', text: 'the other tree' }), /disk is full/);
    assert.equal((await notes())[0].state, 'understood');
    wall.feedback.keep = keep;

    mail.works = false;
    assert.deepEqual(await wall.noteFilm('old', 'answer', { number: 1, state: 'not_meant', text: 'the other tree' }), { state: 'failed', problem: 'Orca is closed' });
    const [{ state, not_sent: [letter, ...more] }] = await notes();
    assert.deepEqual([state, letter.problem, more.length], ['not_meant', 'Orca is closed', 0]);
    mail.works = true;
    await wall.say({ id: letter.id });
    assert.deepEqual((await notes())[0].not_sent, []);
    assert.equal(mail.sent.length, 2);
    assert.match(mail.sent[1], /to note 1: Not what I meant:\n"the other tree"/);

    // the agent moved the note on while the owner wrote
    setState(1, 'look', { text: 'now', run: 'new' }, at);
    assert.equal((await wall.noteFilm('old', 'answer', { number: 1, state: 'not_meant', text: 'and not like that' })).state, 'sent');
    await assert.rejects(wall.noteFilm('old', 'answer', { number: 1, state: 'not_meant', text: 'and not like that' }), /said this already/);
    // the same button twice
    setState(1, 'look', { text: 'now', run: 'new' }, at);
    const twice = await Promise.allSettled([1, 2].map(() => wall.noteFilm('old', 'answer', { number: 1, state: 'good' })));
    assert.deepEqual(twice.map(({ status }) => status), ['fulfilled', 'rejected']);
    assert.equal(mail.sent.filter(text => /Good/.test(text)).length, 1);
    // what a browser says is no path
    writeJson(path.join(dir, 'note.json'), { number: 1, text: 'secret', states: [{ state: 'look' }] });
    await assert.rejects(wall.noteFilm('old', 'answer', { number: '../../..', state: 'good' }), /not there/);
    assert.equal(findNote('../../..', at), null);
    assert.ok(!mail.sent.some(text => text.includes('secret')));
});

test('a note is to be looked at again also when the newer run never came to that part, or its film is gone', async () => {
    const { dir } = folders();
    const { wall, at } = runWall(dir, { works: true, sent: [] });
    madeRun(at, 'old', { began: 1 });
    madeRun(at, 'new', { began: 2, run: { chapters: [{ id: 'house', title: 'At the old house', edition: 'e1', from: 0, to: 9 }] } });
    for (const from of [1, 6]) await wall.noteFilm('old', 'keep', { note: { from, to: from + 1, text: 'x' } });
    await wall.noteFilm('old', 'send', {});
    for (const number of [1, 2]) setState(number, 'look', { text: 'now', run: 'new' }, at);
    const seen = () => wall.recordings.changed().map(({ note, after }) => [note.number, after?.from, after?.same, after?.found]);
    assert.deepEqual(seen(), [[1, 1, true, true], [2, 0, false, false]]);
    rmSync(path.join(at, 'new', 'film.mp4'));
    assert.deepEqual(wall.recordings.changed().map(({ note, after }) => [note.number, after]), [[1, null], [2, null]]);
});

test('a deleted note comes back with its number and its picture, and its number goes to no other', async () => {
    const { dir } = folders();
    const { wall, at, notes } = runWall(dir, { works: true, sent: [] });
    madeRun(at, 'old', { began: 1 });
    const keep = async (text) => (await wall.noteFilm('old', 'keep', { note: { from: 1, to: 3, text, lines: [{ frame: 2, points: [[0, 0.5]] }] }, pictures: { 2: `data:image/jpeg;base64,${Buffer.from('jpg').toString('base64')}` } })).note.number;
    assert.deepEqual([await keep('one'), await keep('two')], [1, 2]);
    await wall.noteFilm('old', 'drop', { note: { id: '1' } });
    assert.deepEqual((await notes()).map(({ number }) => number), [2]);
    await wall.noteFilm('old', 'put-back', {});
    assert.deepEqual((await notes()).map(({ number, text }) => [number, text]), [[1, 'one'], [2, 'two']]);
    assert.equal(wall.recordings.pictures('old', wall.recordings.notes('old')).length, 2);
    await wall.noteFilm('old', 'keep', { note: { id: '1', from: 1, to: 3, text: 'one changed' } });
    // the newest is deleted, and another one is written
    await wall.noteFilm('old', 'drop', { note: { id: '2' } });
    assert.equal(await keep('three'), 3);
    await wall.noteFilm('old', 'drop', { note: { id: '3' } });
    assert.deepEqual(readdirSync(path.join(at, 'old', 'notes', 'dropped-2')), [], 'what was deleted before is gone');
    assert.equal(await keep('four'), 4);
    assert.throws(() => new Recordings(at).putBack('old'), /any more/);
});

test('a note changed while the clips are made goes out once, as it stands then, and two pages that send get one letter', async () => {
    const { dir } = folders();
    const mail = { works: true, sent: [] };
    const { wall, at } = runWall(dir, mail);
    madeRun(at, 'old', { began: 1 });
    await wall.noteFilm('old', 'keep', { note: { from: 1, to: 2, text: 'first words' } });
    const packed = [];
    let ends;
    wall.recordings.pack = (id, numbers) => { packed.push(numbers); return packed.length === 1 ? new Promise(resolve => { ends = resolve; }) : Promise.resolve(); };
    const both = [wall.noteFilm('old', 'send', {}), wall.noteFilm('old', 'send', {})];
    await until('the packing', () => ends);
    await new Promise(resolve => { setTimeout(resolve, 5); });
    await wall.noteFilm('old', 'keep', { note: { id: '1', from: 1, to: 2, text: 'better words' } });
    ends();
    assert.deepEqual((await Promise.all(both)).map(({ state }) => state), ['sent', 'sent']);
    assert.deepEqual([mail.sent.length, packed], [1, [[1], [1]]]);
    assert.match(mail.sent[0], /"better words"/);
    await assert.rejects(wall.noteFilm('old', 'send', {}), /no new note/);
});

test('a note that is kept while a letter is on its way gets a letter of its own, and nothing is called sent that is not', async () => {
    const { dir } = folders();
    const mail = { works: true, sent: [] };
    const { wall, at } = runWall(dir, mail);
    madeRun(at, 'old', { began: 1 });
    wall.recordings.pack = () => Promise.resolve();
    const post = wall._mailOut.bind(wall);
    let goes = null;
    wall._mailOut = async letter => {
        if (!goes) await new Promise(resolve => { goes = resolve; });
        return post(letter);
    };
    await wall.noteFilm('old', 'keep', { note: { from: 1, to: 2, text: 'the first' } });
    const first = wall.noteFilm('old', 'send', {});
    await until('the letter', () => goes);
    await wall.noteFilm('old', 'keep', { note: { from: 3, to: 4, text: 'the second' } });
    const more = [wall.noteFilm('old', 'send', {}), wall.noteFilm('old', 'send', {})]; // from two pages
    goes();
    assert.deepEqual((await Promise.all([first, ...more])).map(({ state }) => state), ['sent', 'sent', 'sent']);
    assert.equal(mail.sent.length, 2);
    assert.deepEqual(mail.sent.map(text => [/the first/.test(text), /the second/.test(text)]), [[true, false], [false, true]]);
    assert.deepEqual((await wall.film('old')).notes.map(({ state }) => state), ['sent', 'sent']);
});

test('a run is not called an older version after an older film, and a loose film says that it has notes nobody got', async () => {
    const { dir } = folders();
    const { wall, at } = runWall(dir, { works: false, sent: [] });
    madeRun(at, 'old', { began: 1 });
    mkdirSync(path.join(dir, 'films'));
    writeFileSync(path.join(dir, 'films', 'loose.mp4'), madeFilm('loose'));
    writeFileSync(path.join(dir, 'films', 'loose.json'), '{"older": true}');
    const loose = wall.filmList().find(({ run }) => !run);
    // the page puts what it gets over the film before
    const shown = Object.assign({}, await wall.film(loose.id), await wall.film('old'));
    assert.deepEqual([(await wall.film(loose.id)).older, shown.older, shown.gone], [{ newer: null }, null, false]);
    assert.equal(loose.unsent, 0);
    await wall.noteFilm(loose.id, 'keep', { note: { from: 1, to: 2, text: 'x' } });
    await wall.noteFilm(loose.id, 'send', {});
    assert.equal(wall.filmList().find(({ run }) => !run).unsent, 1);
});

test('the first page is that of the live tests until the big run was played, and trials do not count', async () => {
    const { dir } = folders();
    const { wall, at } = runWall(dir, { works: true, sent: [] });
    const server = await serve(wall, 0);
    const title = async (where) => (await (await fetch(`http://127.0.0.1:${server.address().port}${where}`)).text()).match(/<title>(.*)<\/title>/)[1];
    try {
        assert.equal(await title('/'), 'Tests');
        madeRun(at, 'trial', { began: 1, run: { trial: true } });
        assert.deepEqual([await title('/'), await title('/film'), await title('/live')], ['Tests', 'Films', 'Tests']);
        madeRun(at, 'real', { began: 2 });
        assert.deepEqual([await title('/'), await title('/live')], ['Films', 'Tests']);
    } finally {
        server.close();
        server.closeAllConnections();
    }
});

test('a page is told what runs before the versions are looked up, and never that nothing runs before it is known', async () => {
    const { dir } = folders();
    const { wall } = runWall(dir, { works: true, sent: [] });
    const runs = ['a', 'b'].map(id => ({ id, state: 'runs', started: 1, command: ['node', 'tests/client/run.js', 'walk'], root: null, log: null, test: null, live: false }));
    const machine = { name: 'nzxt', label: 'nzxt', open() {}, close() {}, scan: () => Promise.resolve({ ids: ['a', 'b'], changed: runs }) };
    const looked = [];
    let ends;
    wall.wishes = { of: () => { looked.push(1); return looked.length === 1 ? Promise.reject(new Error('a slip in the list')) : new Promise(resolve => { ends = () => resolve({ known: true, missing: [], there: [], building: [], older: true }); }); } };
    const said = [];
    const socket = { readyState: 1, bufferedAmount: 0, send: text => said.push(JSON.parse(text)), on() {} };
    wall._wake = () => {};
    wall.connect(socket);
    assert.ok(!said.some(({ runs: told }) => told));
    await wall._scan(machine);
    assert.deepEqual(said.at(-1).runs.map(({ key }) => key), ['nzxt/a', 'nzxt/b']);
    await until('the second version', () => ends);
    said.length = 0;
    ends();
    await until('the version', () => said.length);
    assert.deepEqual(said[0].runs.map(({ key, version }) => [key, version.older]), [['nzxt/b', true]]);
});

test('nothing that comes over the socket ends the server', () => {
    const { dir } = folders();
    const { wall } = runWall(dir, { works: true, sent: [] });
    wall._wake = () => {};
    let hears;
    wall.connect({ readyState: 1, send() {}, on: (what, does) => { if (what === 'message') hears = does; } });
    for (const text of ['null', '{', '5', '{"look":null}', '{"look":{"tiles":null}}', '{"look":{"tiles":5,"big":{}}}', '{"look":7}']) hears(Buffer.from(text));
    assert.equal(wall.pages.size, 1);
});

test('a version says which wishes of the owner it has, of those that concern the test', async () => {
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    const [head, before] = [git('rev-parse', 'HEAD'), git('rev-parse', 'HEAD~1')];
    const { dir } = folders();
    const file = path.join(dir, 'wishes.json');
    writeFileSync(file, JSON.stringify([
        { id: 'a', say: 'Holds still', about: ['all'], state: 'in main', commit: before, since: '2026-12-24' },
        { id: 'b', say: 'Holds the button', about: ['dig'], state: 'in main', commit: head, since: '2026-12-25' },
        { id: 'c', say: 'Eyes up', about: ['walk'], state: 'being built', commit: null, since: '2026-12-25' },
        { id: 'd', say: 'Turns once', about: ['mine'], state: 'being checked', commit: 'f'.repeat(40), since: '2026-12-25' },
    ]));
    const wishes = new Wishes(file);
    assert.deepEqual(await wishes.of(before, 'The bot is digging'), { known: true, missing: ['Holds the button'], there: ['Holds still'], building: [], older: true });
    assert.deepEqual(await wishes.of(head, 'The bot digs while it walks'), { known: true, missing: [], there: ['Holds the button', 'Holds still'], building: ['Eyes up'], older: false });
    assert.deepEqual(await wishes.of(head, 'Minecraft'), { known: true, missing: [], there: ['Holds still'], building: [], older: false });
    assert.deepEqual(await wishes.of(null, null), { known: false, missing: [], there: [], building: ['Eyes up'], older: false });
    // written by hand, with a word instead of a list
    const slip = path.join(dir, 'slip.json');
    writeFileSync(slip, JSON.stringify([null, { id: 'a', say: 'x', about: 'walk', state: 'being built' }]));
    assert.deepEqual([(await new Wishes(slip).of(head, 'It walks')).building, new Wishes(slip).names('It walks'), new Wishes(slip).names('It digs')], [['x'], true, false]);
    // the same thing on two branches: any one of the commits counts, and one that is not known here leaves it open
    const list = path.join(dir, 'list.json');
    const say = async (commit) => {
        writeFileSync(list, JSON.stringify([{ id: 'a', say: 'x', about: ['all'], state: 'being checked', commit }]));
        const { missing, there, building } = await new Wishes(list).of(before);
        return [missing.length, there.length, building.length];
    };
    assert.deepEqual([await say([head, before]), await say([head]), await say([head, 'f'.repeat(40)]), await say([])], [[0, 1, 0], [1, 0, 0], [0, 0, 0], [0, 0, 1]]);
    assert.deepEqual([wishes.names('mining'), wishes.names('calm')], [true, false]);
    assert.deepEqual(Object.values(wishes.groups()).map(group => group.map(({ say }) => say)), [['Holds the button', 'Holds still'], ['Turns once'], ['Eyes up']]);
    assert.deepEqual(new Wishes(path.join(dir, 'none.json')).groups(), { there: [], checked: [], built: [] });
});

test('the version of a run is the commit its folder was at when it began', async () => {
    const { dir } = folders();
    const at = path.join(dir, 'code');
    const git = (when, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: at, encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: when, GIT_AUTHOR_DATE: when } }).trim();
    mkdirSync(at);
    git('', 'init', '-q');
    const commits = [1, 2].map(hour => {
        git(`2026-12-25T0${hour}:00:00Z`, 'commit', '-q', '--allow-empty', '-m', `${hour}`);
        return git('', 'rev-parse', 'HEAD');
    });
    assert.equal(await commitAt(at, Date.parse('2026-12-25T01:30:00Z')), commits[0]);
    assert.equal(await commitAt(at, Date.parse('2026-12-25T02:30:00Z')), commits[1]);
    assert.equal(await commitAt(at, Date.parse('2026-12-25T00:30:00Z')), null);
    assert.equal(await commitAt(path.join(dir, 'none'), Date.now()), null);
    const own = path.join(dir, 'own');
    git('', 'worktree', 'add', '-q', '--detach', own, commits[0]);
    assert.deepEqual([ownCommit(own), ownCommit(at)], [commits[0], null]);
});
