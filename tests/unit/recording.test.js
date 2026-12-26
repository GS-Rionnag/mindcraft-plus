// The recordings of runs: tests/client/recording/. No game and no film.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findMoments } from '../client/courses/lib/moments.js';
import { KEY, STATE } from '../client/courses/lib/ticks.js';
import { sameMoment } from '../client/recording/moment.js';
import { packNote } from '../client/recording/package.js';
import { begin, finish, isClean, list, packFilm, readRecording, readRunJson, rowAt, show, writeEvents, writeRun } from '../client/recording/store.js';
import { tell } from '../client/recording/tell.js';
import { callers, watch } from '../client/recording/who_asked.js';

const T0 = 1_800_000_000_000;
/** Walks east, digs for 13 ticks at 30, and walks on. */
const row = (i, more = {}) => ({ wall: T0 + 50 * i, tick: 500 + i, ms: 50 * i, at: [i < 30 ? i * 0.2 : i < 43 ? 5.8 : 5.8 + (i - 43) * 0.2, 64, 0], yaw: -90, pitch: 10, flags: 0,
    keys: i < 30 ? KEY.W : i < 43 ? KEY.attack : KEY.W, health: 20, drop: 0, ground: true, items: 0, slot: 0, screen: null, near: [],
    target: i >= 28 && i < 43 ? { block: 'stone', at: [7, 64, 0], side: 'west' } : null, state: 0, free: -1, friction: 0.6, slowness: 1, food: 20, charge: 1, foe: -1, ...more });
const EVENTS = [{ wall: T0 + 10, kind: 'chapter', text: 'The old mine', data: {} }, { wall: T0 + 20, kind: 'task', text: 'goTo the mine', data: {} },
    { wall: T0 + 510, kind: 'question', text: '', data: {} }, { wall: T0 + 1010, kind: 'answer', text: '!collectBlocks("stone", 3)', data: { by: 'stand-in' } },
    { wall: T0 + 2110, kind: 'broke', text: '', data: { block: 'stone', at: [7, 64, 0] } }];

function folder(t) {
    const dir = mkdtempSync(path.join(tmpdir(), 'recording-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/** A recording as the game leaves it, before it is packed. */
function raw(t, { rows = Array.from({ length: 80 }, (_, i) => row(i)), more = {} } = {}) {
    const at = folder(t);
    const dir = begin({ scenario: 'test', began: T0, ...more }, { folder: at });
    writeFileSync(path.join(dir, 'ticks.jsonl'), rows.map(one => `${JSON.stringify(one)}\n`).join(''));
    writeEvents(dir, EVENTS);
    return { at, dir };
}

test('a run is packed: rows are numbered, events find their rows and questions their waits', (t) => {
    const { at, dir } = raw(t);
    finish(dir, { result: 'done', chapters: [{ id: 'mine', title: 'The old mine', edition: 'a', from: 0, to: 79 }] });
    const { run, rows, events } = readRecording(dir);
    assert.deepEqual([rows.length, rows[40].n, rows[40].at], [80, 40, [5.8, 64, 0]]);
    assert.deepEqual(events.map(({ n }) => n), [0, 0, 10, 20, 42]);
    assert.equal(events[4].tick, 542);
    assert.deepEqual([rows[9].waits, rows[10].waits, rows[20].waits, rows[21].waits], [0, 1, 1, 0]);
    assert.deepEqual([run.ended, run.clean, run.pid], [T0 + 50 * 79, true, undefined]);
    assert.deepEqual(list(at), [dir]);
});

test('a run whose process is gone is packed by the next who reads it, and stays without an end', (t) => {
    const { dir } = raw(t);
    writeFileSync(path.join(dir, 'ticks.jsonl'), `${readFileSync(path.join(dir, 'ticks.jsonl'), 'utf8')}{"wall": 18000`); // it ended in the middle of a line
    assert.throws(() => readRecording(dir), /ENOENT/); // it still goes on: this process has it
    writeRun(dir, { ...readRunJson(dir), pid: 2 ** 30 });
    const { run, rows } = readRecording(dir);
    assert.deepEqual([rows.length, run.ended, run.result], [80, null, 'broke off']);
});

test('what the owner picked as best stays until they pick another', (t) => {
    const folder = mkdtempSync(path.join(tmpdir(), 'recordings-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    assert.deepEqual(show(folder, { latest: 'one', best: 'one' }), { latest: 'one', best: 'one', by: 'rule' });
    assert.deepEqual(show(folder, { best: 'two', by: 'owner' }), { latest: 'one', best: 'two', by: 'owner' });
    assert.deepEqual(show(folder, { latest: 'three', best: 'three' }), { latest: 'three', best: 'two', by: 'owner' });
    assert.equal(show(folder, { best: 'three', by: 'owner' }).best, 'three');
});

test('a run is not clean when pictures are missing or the ticks came late', () => {
    const rows = Array.from({ length: 300 }, (_, i) => row(i));
    assert.equal(isClean(rows, { pictures: 300, repeated: 3 }), true);
    assert.equal(isClean(rows, { pictures: 300, repeated: 4 }), false);
    // a film that broke off
    assert.equal(isClean(rows, { width: 960, per_tick: 2 }), false);
    assert.equal(isClean(rows, { pictures: 300, repeated: 0, error: 'the film failed' }), false);
    assert.equal(isClean(rows, null), true);
    assert.equal(isClean(rows.map((one, i) => ({ ...one, wall: T0 + 50 * i + (i > 150 ? 300 : 0) }))), false);
    assert.equal(rowAt(rows, T0 + 499), 9);
    assert.equal(rowAt(rows, T0 - 5), 0);
});

test('a moment is found in another run at the nearest place in the same chapter, and of several where it did the same', () => {
    const run = (shift, task = 'goTo the mine', edition = 'a') => ({ run: { chapters: [{ id: 'mine', edition, from: 0, to: 79 }] }, events: [{ kind: 'task', n: 0, text: task }],
        rows: Array.from({ length: 80 }, (_, i) => row(Math.max(0, i - shift))) });
    assert.deepEqual(sameMoment(run(0), 20, run(15)), { n: 35, same: true, other_task: false });
    assert.deepEqual(sameMoment(run(0), 20, run(15, 'collect coal')), { n: 35, same: true, other_task: true }, 'it was there, and that is what the owner is told');
    assert.deepEqual(sameMoment(run(0, 'goTo [158,63,40]'), 20, run(15, 'goTo [158,63,42]')), { n: 35, same: true, other_task: false });
    const far = run(0);
    for (const at of far.rows) at.at = [at.at[0], at.at[1], at.at[2] + 50];
    assert.deepEqual(sameMoment(run(0), 20, far), { n: 0, same: false, other_task: false });
    // it comes by twice, and the second time it does what it did in the first run
    const twice = run(0, 'collect coal');
    twice.rows = twice.rows.map((_, i) => run(0).rows[i % 40]);
    twice.events.push({ kind: 'task', n: 40, text: 'goTo the mine' });
    assert.equal(sameMoment(run(0), 20, twice).n, 60);
    assert.equal(sameMoment(run(0), 20, run(15, 'goTo the mine', 'b')), null);
});

test('a stretch is told line by line, with who gave the order', (t) => {
    const { dir } = raw(t);
    writeEvents(dir, [...EVENTS, { wall: T0 + 2110, kind: 'order', text: 'asks to hold no key', data: { op: 'hold', by: [{ name: 'dig', file: 'skills/mine.js', line: 214 }] } }]);
    const { rows, events } = finish(dir);
    const lines = tell(rows, events, 25, 50);
    assert.match(lines[0], /^ {3}1\.25 s {2}row 25 {2}holds W; moves for 0\.25 s/);
    assert.match(lines.find(line => /row 28 /.test(line)), /crosshair on stone 7 64 0/);
    assert.match(lines.find(line => /row 30 /.test(line)), /presses attack, lets go of W; stands still for 0\.70 s/);
    const broke = lines.find(line => /row 42 /.test(line));
    assert.match(broke, /the stone at 7 64 0 breaks/);
    assert.match(broke, /asks to hold no key \(dig, skills\/mine\.js:214\)/);
});

test('a turn is told once, with how far it went', () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ ...row(0), n: i, yaw: -90 + 9 * Math.min(10, Math.max(0, i - 10)), pitch: 0 }));
    const turns = tell(rows, []).filter(line => /turns/.test(line));
    assert.equal(turns.length, 1);
    assert.match(turns[0], /row 11 {2}turns 90° to the right in 0\.50 s/);
});

test('a note is packed with what an agent needs to work on it', (t) => {
    const { dir } = raw(t, { more: { commit: 'abc1234', stand_in: true } });
    finish(dir, { result: 'done', chapters: [{ id: 'mine', title: 'The old mine', edition: 'a', from: 0, to: 79 }] });
    const note_dir = path.join(dir, 'notes', '7');
    mkdirSync(note_dir, { recursive: true });
    writeFileSync(path.join(note_dir, 'note.json'), JSON.stringify({ number: 7, from: 28, to: 45, rows: [28, 45], text: 'Keep holding\nthe button', lines: [] }));
    const text = packNote(note_dir, { best: dir });
    assert.match(text, /> Keep holding\n> the button/);
    assert.match(text, /The old mine \(mine\)\. Task: goTo the mine/);
    assert.match(text, /abc1234.*A stand-in chose/);
    assert.match(text, /the stone at 7 64 0 breaks/);
    assert.equal(readFileSync(path.join(note_dir, 'ticks.tsv'), 'utf8').trim().split('\n').length, 1 + 80);
});

test('an order says which code of the bot gave it', async () => {
    const stack = ['Error', '    at ClientLink.ask (file:///C:/x/src/body/client_link.js:150:9)', '    at ClientBody.hold (file:///C:/x/src/body/client_body.js:140:26)', '    at async dig (file:///C:/x/src/body/skills/mine.js:214:9)',
        '    at file:///home/a/src/body/task_runner.js:30:5', '    at process.x (node:internal/process:1:2)'].join('\n');
    assert.deepEqual(callers(stack), [{ name: 'dig', file: 'skills/mine.js', line: 214 }, { name: 'top level', file: 'task_runner.js', line: 30 }]);
    class Link { ask(op) { return Promise.resolve(op); } }
    const written = [];
    watch(Link, line => written.push(JSON.parse(line)));
    assert.equal(await new Link().ask('hold', { keys: ['forward'], on: true }), 'hold');
    assert.equal(await new Link().ask('view'), 'view');
    assert.deepEqual(written.map(({ kind, text }) => [kind, text]), [['order', 'asks to hold forward']]);
});

/** A day without a fault: 30 tasks, each a walk there or back, with a pause to think before it and a chest opened after every fifth. */
function day() {
    const rows = [], events = [];
    let x = 0;
    const add = (count, more) => { for (let i = 0; i < count; i++) { const n = rows.length; rows.push({ ...row(n), at: [x += more.way ?? 0, 64, 0], keys: more.way ? KEY.W : 0, target: null, waits: 0, ...more }); } };
    for (let task = 0; task < 30; task++) {
        add(90, { waits: 1 });
        events.push({ n: rows.length, kind: 'task', text: `goTo ${task}` });
        const way = task % 2 ? -0.2 : 0.2;
        add(200, { way, yaw: way > 0 ? -90 : 90 });
        if (task % 5 === 0) add(60, { screen: 'ContainerScreen', state: STATE.screen, yaw: way > 0 ? -90 : 90 });
    }
    return { rows, events };
}

test('a faultless day with 30 pauses to think has no odd moment, and one real stop in it is found', () => {
    const { rows, events } = day();
    assert.deepEqual(findMoments(rows, events), []);
    // stands still in the middle of a walk
    const n = events[7].n + 100;
    for (let i = n; i < rows.length; i++) rows[i] = { ...rows[i] };
    for (let i = n; i < n + 30; i++) Object.assign(rows[i], { at: rows[n].at, keys: 0 });
    const found = findMoments(rows, events);
    assert.ok(found.some(({ kind, from }) => kind === 'stop' && Math.abs(from - n) < 3), JSON.stringify(found));
});

test('being dead is one moment and no stop', () => {
    const rows = Array.from({ length: 200 }, (_, i) => ({ ...row(i), at: [i < 50 ? i * 0.2 : i < 100 ? 10 : 100 + i * 0.2, 64, 0], flags: i >= 50 && i <= 100 ? 2 : 0, keys: KEY.W, target: null }));
    assert.deepEqual(findMoments(rows, []).map(({ kind }) => kind), ['died']);
});

const films = { skip: ['ffmpeg', 'ffprobe'].some(program => spawnSync(program, ['-version']).status !== 0) && 'there is no ffmpeg' };
const FILM = { width: 64, height: 36, per_tick: 2 };
const GONE = 2 ** 30; // no process has this number

/** A recording of 40 rows with a film of so many pictures. */
function filmed(folder, pictures, about = {}) {
    const dir = begin({ film: FILM, ...about }, { folder, id: String(pictures) + Object.keys(about) });
    writeFileSync(path.join(dir, 'ticks.jsonl'), Array.from({ length: 40 }, (_, i) => `${JSON.stringify(row(i))}\n`).join(''));
    if (pictures) assert.equal(spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x36:rate=40', '-frames:v', String(pictures), '-c:v', 'libx264', path.join(dir, 'film.mkv')]).status, 0);
    return dir;
}

test('a film that is not whole says so, with why and how much of it there is, and the rows are kept', films, () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'films-'));
    try {
        const whole = filmed(folder, 80);
        const told = { ...FILM, pictures: 80, repeated: 0 };
        assert.deepEqual(packFilm(whole, told), told);
        assert.equal(finish(whole, { result: 'home', film: told }).run.clean, true);
        // ffmpeg ended in the middle, and the game told why
        const half = filmed(folder, 30);
        const packed = packFilm(half, { ...FILM, error: 'the film failed' });
        assert.deepEqual(packed, { ...FILM, pictures: 30, error: 'the film failed' });
        assert.equal(finish(half, { result: 'home', film: packed }).run.clean, false);
        // the game was gone, or told nothing
        assert.equal(packFilm(filmed(folder, 20), FILM).pictures, 20);
        assert.match(packFilm(filmed(folder, 0), FILM).error, /nothing was filmed/);
        const broken = filmed(folder, 0, { title: 'x' });
        writeFileSync(path.join(broken, 'film.mkv'), 'no film');
        const { error, pictures } = packFilm(broken, FILM);
        assert.match(error, /ffmpeg/);
        assert.equal(pictures, 0);
        assert.ok(!existsSync(path.join(broken, 'film.mp4')));
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
});

test('a run that was ended in the middle keeps its film, and is still told apart from one that ended', films, () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'films-'));
    try {
        const dir = filmed(folder, 60, { pid: GONE });
        writeEvents(dir, [{ wall: T0 + 500, kind: 'question', text: 'what next', data: {} }]);
        const { run, rows, events } = readRecording(dir);
        assert.equal(run.ended, null);
        assert.equal(run.result, 'broke off');
        assert.deepEqual(run.film, { ...FILM, pictures: 60, error: 'the run broke off' });
        assert.ok(existsSync(path.join(dir, 'film.mp4')) && !existsSync(path.join(dir, 'film.mkv')));
        assert.deepEqual([rows.length, events.length], [40, 1]);
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
});

test('a picture in a note is that of the row in its name, also the last one of the film', films, () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'films-'));
    try {
        for (const per_tick of [1, 2, 3]) {
            // every row is six levels brighter than the one before
            const dir = filmed(folder, 0, { film: { ...FILM, per_tick }, [`per${per_tick}`]: true });
            const made = spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', `color=black:size=64x36:rate=${20 * per_tick},format=gray,geq=lum='6*floor(N/${per_tick})'`, '-frames:v', String(40 * per_tick), '-c:v', 'libx264', '-qp', '10', '-pix_fmt', 'yuv420p', path.join(dir, 'film.mp4')], { encoding: 'utf8' });
            assert.equal(made.status, 0, made.stderr);
            finish(dir, { result: 'done', film: { ...FILM, per_tick, pictures: 40 * per_tick, repeated: 0 } });
            const note_dir = path.join(dir, 'notes', '1');
            mkdirSync(note_dir, { recursive: true });
            writeFileSync(path.join(note_dir, 'note.json'), JSON.stringify({ number: 1, from: 10 * per_tick, to: 39 * per_tick, rows: [10, 39], text: 'x', lines: [] }));
            packNote(note_dir);
            const levels = [10, 16, 22, 27, 33, 39].map(n => spawnSync('ffmpeg', ['-loglevel', 'error', '-i', path.join(note_dir, `row-${n}.jpg`), '-vf', 'scale=1:1,format=gray', '-f', 'rawvideo', '-']).stdout[0]);
            // the steps say it, whatever the range of the colours is
            const step = (levels[5] - levels[0]) / 29;
            assert.ok(step > 4, levels.join());
            [10, 16, 22, 27, 33, 39].forEach((n, i) => assert.ok(Math.abs(levels[i] - (levels[0] + (n - 10) * step)) < step / 2, `${per_tick} a tick: ${levels.join()}`));
        }
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
});
