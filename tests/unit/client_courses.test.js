import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { seeded, voxelize } from '../challenges/lib/cell.js';
import { courses } from '../client/courses/basic/index.js';
import { Candidate } from '../client/courses/lib/candidate.js';
import { readIdea, unlikeHands } from '../client/courses/lib/code.js';
import { Games, slotsFor } from '../client/courses/lib/games.js';
import { arrival, compareAll, winners } from '../client/courses/lib/judge.js';
import { beyondHuman, mostDone } from '../client/courses/lib/limits.js';
import { findMoments, groupMoments, timeLost } from '../client/courses/lib/moments.js';
import { ACTING, BREAK, headMotion, jitter } from '../client/courses/lib/motion.js';
import { errorOf, summarize } from '../client/courses/lib/report.js';
import { roundText } from '../client/courses/lib/record.js';
import { company, next, plan } from '../client/courses/lib/schedule.js';
import { compareScores } from '../client/courses/lib/stats.js';
import { freshSeeds, suiteOf } from '../client/courses/lib/suites.js';
import { countLuck, drawRace } from '../client/courses/luck.js';
import { lossesOf, numbersOf, say, tableOf } from '../client/courses/lib/numbers.js';
import { KEY, STATE, arrivedAt, readHappenings, readTicks } from '../client/courses/lib/ticks.js';
import { steadiness } from '../client/courses/lib/view.js';
import * as round from '../client/courses/round/index.js';
import { relay } from '../client/lib/relay.js';

test('a clear difference is told from luck', () => {
    const result = compareScores([[[50, 52, 48, 51, 49], [70, 72, 69, 71, 73]], [[10, 12, 11, 9, 10], [30, 31, 29, 33, 30]]]);
    assert.equal(result.verdict, 'better');
    assert.ok(result.low > 15 && result.high < 25 && result.low < result.difference && result.difference < result.high);
    assert.equal(compareScores([[[70, 72, 69, 71, 73], [50, 52, 48, 51, 49]]]).verdict, 'worse');
});

test('luck is not called a difference', () => {
    assert.equal(compareScores([[[90, 10, 88, 12, 91], [89, 90, 11, 92, 13]]]).verdict, 'no difference shown');
    // the same every time, for both
    const same = compareScores([[[80, 80, 80, 80, 80], [80, 80, 80, 80, 80]]]);
    assert.deepEqual([same.verdict, same.difference, same.p], ['no difference shown', 0, 1]);
});

test('how much courses differ from each other is not taken for how much candidates do', () => {
    const groups = [5, 50, 95].map(level => [[level, level + 1, level + 2, level + 1], [level + 4, level + 3, level + 5, level + 4]]);
    assert.equal(compareScores(groups).verdict, 'better');
});

test('a few runs cannot show anything, however clear they look', () => {
    assert.equal(compareScores([[[0], [100]]]).verdict, 'too few runs');
    assert.equal(compareScores([[[0, 0, 0], [100, 100, 100]]]).verdict, 'too few runs');
    assert.equal(compareScores([[[], [100]]]), null);
});

test('scores are the same whenever they are worked out again', () => {
    const groups = [[[1, 5, 3, 8], [4, 9, 2, 7]]];
    assert.deepEqual(compareScores(groups), compareScores(groups));
});

test('about one comparison in twenty of the same thing shows a difference', () => {
    let state = 7;
    const random = () => (state = state * 16807 % 2147483647) / 2147483647;
    const some = () => Array.from({ length: 5 }, () => random() * 100);
    const wrong = Array.from({ length: 200 }, () => compareScores([[some(), some()], [some(), some()]], 0.05, 400).verdict).filter(verdict => verdict !== 'no difference shown').length;
    assert.ok(wrong < 25, `${wrong} of 200`);
});

test('what is no fault of the playing is an error and not a failure', () => {
    const row = { note: '' };
    assert.equal(errorOf(row, {}), null);
    assert.equal(errorOf({ note: 'last: You stopped' }, {}), null);
    assert.match(errorOf({ note: ' agent process restarted last: x' }, {}), /crashed/);
    assert.match(errorOf(row, { connections: 1 }), /connection/);
    assert.match(errorOf({ note: 'build problems: setblock' }, {}), /build problems/);
    assert.match(errorOf(row, { touched: 'input' }), /window/);
    assert.match(errorOf(row, { fps: 9 }), /too slow/);
    assert.match(errorOf(row, { mspt: 48 }), /too slow/);
    assert.equal(errorOf(row, { mspt: 20 }), null);
    assert.match(errorOf(row, { mspt: 20, rate: 60 }), /too slow/);
    assert.match(errorOf(row, { ticks: 15 }), /too slow/);
});

test('errors are counted apart in the summary', () => {
    const row = (candidate, score, more = {}) => ({ candidate, course: 'flat', repeat: 0, success: score > 50, score, time: 5, deaths: 0, damage: 0, still: 0, closest: 1, start_distance: 20, note: '', error: null, ...more });
    const text = summarize({ when: 'today', suite: 'basic', courses: ['flat'], candidates: [{ name: 'a' }, { name: 'b' }], options: { tick_rate: 20, patience: 5 }, minutes: 1,
        rows: [row('a', 90), row('a', 80), row('b', 90), { candidate: 'b', course: 'flat', repeat: 1, error: 'the bot crashed' }] });
    assert.match(text, /\| a \| 2 \| 0 \| 2\/2 \| 85\.0 /);
    assert.match(text, /\| b \| 1 \| 1 \| 1\/1 \| 90\.0 /);
    assert.match(text, /too few runs/);
    assert.match(text, /\| b \| flat \| 2 \| the bot crashed \|/);
});

test('a bot that crashes is not called better for the runs it finished', () => {
    const rows = Array.from({ length: 6 }, (_, repeat) => ['a', 'b'].map(candidate => ({ candidate, course: 'flat', repeat, success: true,
        score: (candidate === 'a' ? 60 : 90) + repeat, time: candidate === 'a' ? 20 : 10, deaths: 0, damage: 0, still: 0, note: '', error: null, turned: 80, nods: 1, jitter: 0 }))).flat();
    const run = (more) => summarize({ when: 'today', suite: 'basic', courses: ['flat'], candidates: [{ name: 'a' }, { name: 'b' }], options: { tick_rate: 20, patience: 5 }, minutes: 1, rows: [...rows, ...more] });
    assert.match(run([]), /\*\*better\*\*, as safe and faster \|.*-10\.00 s .*faster/);
    assert.match(run([{ candidate: 'b', course: 'flat', repeat: 6, error: 'the bot crashed' }]), /not settled: it had more errors: 1 on flat, where a had 0/);
    // a mod can bring the game down or slow it, so it does not matter what the error says
    for (const error of ['the runner failed: console: the game closed', 'the runner failed: status: the game hung, with no answer for 60 s',
        'the PC was too slow: 9 frames a second', "someone used the game's window (input)"]) {
        assert.match(run([{ candidate: 'b', course: 'flat', repeat: 6, error }]), /not settled: it had more errors/, error);
        assert.doesNotMatch(run([{ candidate: 'b', course: 'flat', repeat: 6, error }]), /\*\*better/, error);
        // as often with both: the PC, it seems
        assert.match(run(['a', 'b'].map(candidate => ({ candidate, course: 'flat', repeat: 6, error }))), /\*\*better\*\*/, error);
    }
});

test('a bot that has no valid run of a course is not called better for the others', () => {
    const rows = Array.from({ length: 8 }, (_, repeat) => ['a', 'b'].flatMap(candidate => ['easy', 'hard'].map(course => ({ candidate, course, repeat,
        ...(course === 'hard' && candidate === 'b' ? { error: 'the runner failed: console: the game closed' }
            : { success: true, score: (candidate === 'a' ? 60 : 90) + repeat, time: 9, deaths: 0, damage: 0, still: 0, note: '', error: null, turned: 80, nods: 1, jitter: 0 }) })))).flat();
    const run = (rows) => summarize({ when: 'today', suite: 'basic', courses: ['easy', 'hard'], candidates: [{ name: 'a' }, { name: 'b' }], options: { tick_rate: 20, patience: 5 }, minutes: 1, rows });
    assert.match(run(rows), /not settled: it had more errors: 8 on hard, where a had 0/);
    assert.match(run(rows.filter(row => !row.error)), /not settled: it has no valid run of hard/);
    // the first with as many errors elsewhere does not make up for it
    const elsewhere = Array.from({ length: 8 }, (_, i) => ({ candidate: 'a', course: 'easy', repeat: 8 + i, error: 'the bot crashed' }));
    assert.match(run([...rows, ...elsewhere]), /not settled: it had more errors: 8 on hard, where a had 0/);
    // nor when one of its runs there came through
    const once = { ...rows.find(row => row.candidate === 'b' && row.course === 'easy'), course: 'hard', repeat: 9 };
    assert.match(run([...rows, ...elsewhere, once]), /not settled: it had more errors: 8 on hard, where a had 0/);
});

test('a worse candidate is called so whatever else went wrong, but not for the errors of the first', () => {
    const rows = Array.from({ length: 8 }, (_, repeat) => ['a', 'b'].flatMap(candidate => ['easy', 'hard'].map(course => ({ candidate, course, repeat, success: true,
        score: (candidate === 'a' ? 90 : 60) + repeat, time: candidate === 'a' ? 9 : 19, deaths: 0, damage: 0, still: 0, note: '', error: null, turned: 80, nods: 1, jitter: 0 })))).flat();
    const run = (...errors) => summarize({ when: 'today', suite: 'basic', courses: ['easy', 'hard'], candidates: [{ name: 'a' }, { name: 'b' }], options: { tick_rate: 20, patience: 5 }, minutes: 1,
        rows: [...rows, ...errors.map(([candidate, course]) => ({ candidate, course, repeat: 9, error: 'the bot crashed' }))] });
    assert.match(run(), /\*\*worse\*\*/);
    assert.match(run(['a', 'hard']), /not settled: a had more errors: 1 on hard, where b had 0/);
    assert.match(run(['a', 'easy'], ['b', 'hard']), /\*\*worse\*\*/);
});

test('a head nothing is known of is not called no worse', () => {
    const run = (head, repeats = 6) => summarize({ when: 'today', suite: 'basic', courses: ['flat'], candidates: [{ name: 'a' }, { name: 'b' }], options: { tick_rate: 20, patience: 5 }, minutes: 1,
        rows: Array.from({ length: repeats }, (_, repeat) => ['a', 'b'].map(candidate => ({ candidate, course: 'flat', repeat, success: candidate === 'b', score: (candidate === 'a' ? 5 : 90) + repeat,
            time: 9, deaths: 0, damage: 0, still: 0, closest: 1, start_distance: 20, note: '', error: null, ...head }))).flat() });
    assert.match(run({ turned: null, nods: null, jitter: null }), /\*\*better\*\*, gets there more often or less hurt, but how it moves its head is not known .*\| not known \|/);
    assert.match(run({ turned: 80, nods: 1, jitter: 0 }), /\*\*better\*\*, gets there more often or less hurt \|.*\| nods no more, the rest not known \|/);
    assert.match(run({ turned: 80, nods: 1, jitter: 0 }, 2), /\| not known \|/);
});

test('a bot has given up only when its tries gain nothing', () => {
    const tries = (has) => {
        const candidate = new Candidate({ name: 'a', dir: '.' }, 0, { patience: 5 });
        relay.from_mod.push({ message: { event: 'state', x: 1, y: 2, z: 3 } });
        for (let i = 0; i < 5; i++) candidate._ended('You collected 1 oak_log.', has(i));
        relay.from_mod.length = 0;
        return candidate.gave_up;
    };
    assert.equal(tries(() => '[{id: "oak_log", count: 1}]'), true);
    assert.equal(tries(i => `[{id: "oak_log", count: ${i}}]`), false);
});

// a view that goes through these pitches at 5 degrees a tick, with the flags of each
const looking = (...stops) => {
    const samples = [];
    let pitch = stops[0][0];
    for (const [to, flags = 0] of stops) {
        while (pitch !== to) samples.push(-90, pitch += Math.sign(to - pitch) * Math.min(5, Math.abs(to - pitch)), 0);
        samples.push(-90, pitch, flags);
    }
    return samples;
};

test('looking down and up again is a nod, unless something was done there', () => {
    assert.deepEqual(headMotion(looking([0], [48], [15])), { turned: 81, nods: 1 });
    assert.equal(headMotion(looking([0], [-30], [0])).nods, 1);
    assert.equal(headMotion(looking([0], [48, ACTING], [0])).nods, 0);
    assert.equal(headMotion(looking([0], [40], [45, ACTING], [40], [0])).nods, 0);
    assert.equal(headMotion(looking([0], [40], [0], [40], [0])).nods, 2);
    assert.equal(headMotion(looking([0], [40, ACTING], [0], [40], [0])).nods, 1);
});

test('small moves, one way only, and being moved are no nods', () => {
    assert.equal(headMotion(looking([0], [12], [0], [14], [0])).nods, 0);
    assert.equal(headMotion(looking([0], [20], [45], [60])).nods, 0);
    assert.deepEqual(headMotion([-90, 50, 0, 90, 0, BREAK, 90, 0, 0]), { turned: 0, nods: 0 });
    assert.deepEqual(headMotion([]), { turned: 0, nods: 0 });
    // across the end of the scale
    assert.equal(headMotion([179, 0, 0, -179, 0, 0]).turned, 2);
});

test('jitter is small moves back and forth, not turns', () => {
    const frames = (yaws) => yaws.flatMap((yaw, i) => [i * 100, yaw, 0]);
    assert.equal(jitter(frames([0, 0.3, 0, 0.3, 0, 0.3, 0, 0.3, 0, 0.3, 0])), 9); // in one second
    assert.equal(jitter(frames([0, 5, 10, 20, 30, 40, 40, 40, 40, 40, 40])), 0);
    assert.equal(jitter(frames([0, 30, 60, 30, 0, 30, 60, 30, 0, 30, 60])), 0);
    // coming to rest from a wide turn, a little too far and back
    assert.equal(jitter(frames([0, 20, 40, 40.5, 40, 40, 40, 40, 40, 40, 40])), 0);
    assert.equal(jitter([]), 0);
});

test('a faster bot that jerks its head about is not better', () => {
    const rows = (nods, turned) => Array.from({ length: 6 }, (_, repeat) => ['a', 'b'].map(candidate => ({ candidate, course: 'flat', repeat, success: true, score: candidate === 'a' ? 60 : 90,
        time: candidate === 'a' ? 20 : 10, deaths: 0, damage: 0, still: 0, note: '', error: null, nods: candidate === 'a' ? 0 : nods, turned: candidate === 'a' ? 100 : turned }))).flat();
    const run = (...args) => summarize({ when: 'today', suite: 'basic', courses: ['flat'], candidates: [{ name: 'a' }, { name: 'b' }], options: { tick_rate: 20, patience: 5 }, minutes: 1, rows: rows(...args) });
    assert.match(run(0, 105), /\*\*better\*\*.*faster \| no odder/);
    assert.match(run(1, 105), /not better: it nods more, \+1\.0 a run/);
    assert.match(run(0, 300), /not better: it turns its head more/);
});

test('the basic courses are whole', () => {
    for (const course of courses) {
        const { grid, problems } = voxelize(course);
        assert.deepEqual(problems, [], course.name);
        for (const [x, y, z] of [course.start, course.goal.reach]) {
            assert.ok(grid.has(`${x},${y - 1},${z}`), `${course.name} has ground at ${x},${z}`);
            for (const up of [0, 1]) {
                const block = grid.get(`${x},${y + up},${z}`);
                assert.ok(!block || /grass|dandelion|poppy|fern/.test(block), `${course.name} has room at ${x},${z}`);
            }
        }
    }
});

// ---- races ----

const run_of = (rows, more = {}) => ({ when: '2026-12-25T00:00:00Z', suite: 'round', courses: [...new Set(rows.map(({ course }) => course))], candidates: [...new Set(rows.map(({ candidate }) => candidate))].map(name => ({ name, from: name, src: name, mod: 'm' })),
    options: { tick_rate: 20, patience: 5, games: 1, limits: { turn_speed: 400, presses_per_second: 7 } }, minutes: 1, rows, ...more });
const result = (candidate, repeat, more = {}) => ({ candidate, course: 'flat', repeat, success: true, score: 99, time: 5 + repeat / 100, progress: 1, deaths: 0, damage: 0, still: 0, note: '', error: null,
    turned: 80, nods: 0, jitter: 0, jerks: 0, backs: 0, let_go: 0, turn_speed: 200, presses: 1, ...more });
/** Eight runs of a, and eight of b that differ from them as said. */
const beside = (change) => compareAll(run_of(Array.from({ length: 8 }, (_, i) => [result('a', i), result('b', i, change(i))]).flat()))[0];

test('time decides between runs that are as safe, and only then', () => {
    assert.equal(beside(i => ({ time: 4 + i / 100 })).verdict, '**better**, as safe and faster');
    assert.equal(beside(i => ({ time: 6 + i / 100 })).kind, 'worse');
    assert.equal(beside(i => ({ time: 5 + i / 100 })).kind, 'same');
    // slower, but no longer hurt
    const rows = Array.from({ length: 8 }, (_, i) => [result('a', i, { damage: 6 }), result('b', i, { time: 9 })]).flat();
    assert.match(compareAll(run_of(rows))[0].verdict, /better.*less hurt/);
});

test('a faster candidate that is hurt or fails now and then is not better', () => {
    assert.notEqual(beside(i => ({ time: 3, damage: i === 0 ? 8 : 0 })).kind, 'better');
    assert.match(beside(i => ({ time: 3, success: i !== 0 })).verdict, /not settled: one run went wrong on flat \(got there in 7 of 8, a got there in 8 of 8.*Play more runs/);
    assert.equal(arrival({ success: true }), 100);
    assert.ok(arrival({ success: true, deaths: 2 }) > arrival({ success: false, progress: 1 }));
});

test('failing or dying more is worse whatever else gets better, and the course is named', () => {
    const on = (course, a, b, count = 8) => Array.from({ length: count }, (_, i) => [result('a', i, { course, ...a(i) }), result('b', i, { course, ...b(i) })]).flat();
    const judged = (...parts) => compareAll(run_of(parts.flat()))[0];
    // less harm everywhere does not make up for deaths
    const died = judged(on('lava', () => ({ damage: 12 }), i => ({ damage: 0, deaths: i < 2 ? 1 : 0, time: 3 })));
    assert.notEqual(died.kind, 'better');
    assert.match(died.verdict, /worse on lava \(died 2 times, a died 0 times\)/);
    // nor does one course for another
    const other = judged(on('easy', i => ({ success: i > 5 }), () => ({ time: 3 })), on('hard', () => ({}), i => ({ success: i > 2 })));
    assert.notEqual(other.kind, 'better');
    assert.match(other.verdict, /hard \(got there in 5 of 8, a got there in 8 of 8\)/);
    // so clearly that luck does not give it
    assert.equal(judged(on('hard', () => ({ time: 9 }), i => ({ success: i > 5, time: 2 }))).kind, 'worse');
    // one more, where the first fails as well, is named and does not decide
    const close = judged(on('mixed', i => ({ success: i > 2 }), i => ({ success: i > 3, time: 3 })), on('far', i => ({ success: i > 6, damage: 9 }), () => ({ time: 3 })), on('wide', () => ({ damage: 9 }), () => ({ time: 3 })));
    assert.equal(close.kind, 'better', close.verdict);
    assert.match(close.verdict, /worse on mixed \(got there in 4 of 8, a got there in 5 of 8\)/);
});

/** Eight runs each of a and b on every course: {name: [what differs for a, what differs for b]}. */
const over = (courses) => compareAll(run_of(Object.entries(courses).flatMap(([course, [a, b]]) => Array.from({ length: 8 }, (_, i) => [result('a', i, { course, ...a(i) }), result('b', i, { course, time: 3, ...b(i) })]).flat())))[0];
const usual = () => ({});

test('harm on one course is not made up for by less of it on another', () => {
    const swapped = over({ lava: [() => ({ damage: 0 }), () => ({ damage: 10 })], cave: [() => ({ damage: 10 }), () => ({ damage: 0 })],
        b1: [usual, usual], c1: [usual, usual], d1: [usual, usual] });
    assert.equal(swapped.kind, 'no', swapped.verdict);
    assert.match(swapped.verdict, /not better: it fails, dies or is hurt more on lava \(hurt \+10\.0 a run\)/);
    // beyond luck, though under a heart, and hidden among five courses
    const little = over({ lava: [() => ({ damage: 1 }), () => ({ damage: 2.5 })], b1: [usual, usual], c1: [usual, usual], d1: [() => ({ damage: 3 }), usual], e1: [usual, usual] });
    assert.match(little.verdict, /not better.*lava \(hurt \+1\.5 a run\)/);
    // what luck gives as well is only named
    const some = over({ lava: [i => ({ damage: i % 2 }), i => ({ damage: i % 2 + (i === 0 ? 1 : 0) })], b1: [() => ({ damage: 2 }), usual] });
    assert.equal(some.kind, 'better');
    assert.match(some.verdict, /worse on lava \(hurt \+0\.1 a run\)/);
});

test('nobody is called as safe who did worse on a course', () => {
    const more = (i) => ({ success: i > 2 }), one_more = (i) => ({ success: i > 3 }), fewer = (i) => ({ success: i > 1 });
    const mixed = over({ x: [more, one_more], y: [more, one_more], z: [more, fewer], w: [more, fewer], v: [usual, usual] });
    assert.doesNotMatch(mixed.verdict, /as safe/);
    assert.match(mixed.verdict, /worse on x \(got there in 4 of 8, a got there in 5 of 8\), y/);
    assert.match(over({ v: [usual, usual] }).verdict, /as safe and faster/);
});

test('one unlucky run settles nothing, and two are worse', () => {
    const unlucky = (count) => over({ x: [usual, i => ({ success: i >= count })], y: [usual, usual], z: [usual, usual] });
    assert.match(unlucky(1).verdict, /not settled: one run went wrong on x .*Play more runs.*better otherwise/);
    assert.match(unlucky(2).verdict, /not better: it fails, dies or is hurt more on x/);
    assert.match(over({ x: [usual, i => ({ deaths: i ? 0 : 1 })], y: [usual, usual] }).verdict, /not settled: one run went wrong on x \(died 1 times/);
    for (const count of [1, 2]) assert.deepEqual(winners([unlucky(count)]), []);
});

test('the same code twice is never better, whatever the runs say', () => {
    const run = run_of(Array.from({ length: 8 }, (_, i) => [result('a', i, { time: 9 }), result('b', i, { time: 3 })]).flat());
    const with_code = (...srcs) => compareAll({ ...run, candidates: srcs.map((src, i) => ({ name: 'ab'[i], src, mod: 'm', rest: 'r' })) })[0];
    assert.equal(with_code('one', 'two').kind, 'better');
    assert.equal(with_code('one', 'one').kind, 'same');
    assert.match(with_code('one', 'one').verdict, /the same code as a.*luck/);
});

test('races drawn from runs of the same code use each run once, and hardly ever find a better side', () => {
    const run = run_of(['flat', 'far'].flatMap(course => Array.from({ length: 32 }, (_, i) => result('ab'[i % 2], i >> 1, { course, time: 5 + (i * 7 % 32) / 50 }))));
    const { rows } = drawRace(run, 4, seeded(1));
    assert.equal(rows.length, 16);
    assert.equal(new Set(rows.map(({ course, time }) => `${course} ${time}`)).size, 16);
    const { better = 0, worse = 0 } = countLuck(run, 4, 20);
    assert.ok(better + worse <= 4, `${better} better and ${worse} worse of 20`);
});

test('a race that was stopped has no verdict until the rest is played', () => {
    const rows = Array.from({ length: 8 }, (_, i) => [result('a', i), result('b', i, { time: 3 })]).flat();
    const plan = rows.map(({ candidate, course, repeat }) => `${candidate} ${course} ${repeat}`);
    const stopped = run_of(rows.slice(0, 15), { plan });
    assert.match(compareAll(stopped)[0].verdict, /not finished\*\*, 1 of 16 runs/);
    assert.deepEqual(winners(compareAll(stopped)), []);
    assert.match(summarize(stopped), /not finished/);
    assert.equal(compareAll(run_of(rows, { plan }))[0].kind, 'better');
});

test('an exam holds no course that was trained on, and no two alike', async () => {
    const blocks = ({ courses }) => courses.map(course => JSON.stringify([...voxelize(course).grid]));
    const seen = await suiteOf({ name: 'round', seeds: [1, 2] });
    const kinds = new Set(Object.keys(round.families));
    // 1 is known, and 7 comes twice
    const draws = [1, 7, 7, 2, 8];
    assert.deepEqual(await freshSeeds({ name: 'round', count: 2, kinds, seen: seen.courses, draw: () => draws.shift() }), [7, 8]);
    await assert.rejects(freshSeeds({ name: 'round', count: 1, kinds, seen: seen.courses, draw: () => 1 }), /not enough different/);
    for (const family of ['tunnel_dig', 'tunnel_run']) {
        const all = Array.from({ length: 200 }, (_, seed) => blocks({ courses: round.courses([seed]).filter(course => course.family === family) })[0]);
        assert.ok(new Set(all).size > 150, `${family} has ${new Set(all).size} of 200`);
    }
});

test('a run without numbers switches off no check, and a course the first never played settles nothing', () => {
    const jerking = Array.from({ length: 8 }, (_, i) => [result('a', i), result('b', i, { time: 3, jerks: 4 }), result('c', i, i ? {} : { jerks: undefined })]).flat();
    assert.match(compareAll(run_of(jerking))[0].verdict, /not better: it jerks its head more/);
    const alone = Array.from({ length: 8 }, (_, i) => [result('a', i), result('b', i, { time: 3 }), result('a', i, { course: 'hard', error: 'the bot crashed' }), result('b', i, { course: 'hard', success: false })]).flat();
    assert.match(compareAll(run_of(alone))[0].verdict, /not settled: a has no valid run of hard/);
    // better by less harm alone is not faster
    assert.doesNotMatch(beside(i => ({ time: 5 + i / 100 })).verdict, /faster/);
});

test('versions whose hands are not told by the same file are not compared', t => {
    const dir = mkdtempSync(path.join(tmpdir(), 'hands-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const made = (name, reads, file) => {
        mkdirSync(path.join(dir, name, 'src'), { recursive: true });
        writeFileSync(path.join(dir, name, 'src/a.js'), reads ? "read('human_limits.json')" : 'x');
        if (file) writeFileSync(path.join(dir, name, 'human_limits.json'), '{}');
        return { name, dir: path.join(dir, name) };
    };
    const [old, now, bare] = [made('main', false, false), made('mine', true, true), made('idea', true, false)];
    assert.match(unlikeHands([old, now]), /mine takes its hands from human_limits.json, and main is from before/);
    assert.equal(unlikeHands([now, bare]), null);
    assert.match(unlikeHands([bare, now]), /idea comes first/);
    assert.equal(unlikeHands([old, old]), null);
});

test('a candidate that does what no person can, or looks odder, is not better', () => {
    assert.match(beside(() => ({ time: 3, turn_speed: 900 })).verdict, /not better: beyond a person: turned at 900/);
    assert.match(beside(() => ({ time: 3, presses: 12 })).verdict, /beyond a person: pressed one key 12 times/);
    assert.match(beside(() => ({ time: 3, jerks: 2 })).verdict, /not better: it jerks its head more/);
    assert.match(beside(() => ({ time: 3, backs: 1 })).verdict, /not better: it turns back more/);
    // the first does it as well, so it says nothing about the other
    const both = Array.from({ length: 8 }, (_, i) => [result('a', i, { turn_speed: 900 }), result('b', i, { time: 3, turn_speed: 900 })]).flat();
    assert.equal(compareAll(run_of(both))[0].kind, 'better');
});

test('one that never got to play is no winner, and the fastest of the better ones comes first', () => {
    const rows = Array.from({ length: 10 }, (_, i) => [result('a', i), result('b', i, { time: i % 2 ? 4 : 5.2 - i / 100 }), result('c', i, { time: 3 }), { candidate: 'd', course: 'flat', repeat: i, error: 'the bot crashed' }]).flat();
    const compared = compareAll(run_of(rows));
    assert.equal(winners(compared)[0], 'c');
    assert.match(compared[2].verdict, /no valid run\*\*: the bot crashed/);
});

/** Plays a plan with made-up lengths, and gives when each run was. */
function simulate(count, games, mods, repeats = 6) {
    const candidates = Array.from({ length: count }, (_, i) => ({ name: `c${i}`, origin: { mod: mods ? `m${i}` : 'm' } }));
    const jobs = plan([{ name: 'one' }, { name: 'two' }, { name: 'three' }], candidates, 0, repeats);
    const waiting = [...jobs], rows = [];
    const lanes = Array.from({ length: games }, (_, game) => ({ game, at: 0, mod: null, bots: [], repeat: null, played: new Map(), started: 0 }));
    while (waiting.length) {
        const lane = lanes.reduce((a, b) => b.at < a.at ? b : a);
        const job = next(waiting, lane, lanes.filter(other => other !== lane && other.started).map(({ mod }) => mod));
        if (!job) { // until the next run ends
            lane.at = Math.min(...lanes.filter(({ at }) => at > lane.at).map(({ at }) => at)) + 0.01;
            continue;
        }
        const { heat, course, repeat, candidate: { name, origin: { mod } } } = job;
        if (lane.mod !== mod) { lane.at += 45; lane.started++; }
        const from = lane.at + (lane.bots.includes(name) ? 0 : 8);
        // some candidates are quicker than others
        const to = lane.at = from + 10 + Number(name.slice(1));
        rows.push({ candidate: name, course: course.name, repeat, heat, from, to, game: lane.game });
        Object.assign(lane, { mod, repeat, bots: [name] });
        lane.played.set(name, (lane.played.get(name) ?? 0) + 1);
    }
    return { jobs, rows, started: lanes.reduce((sum, lane) => sum + lane.started, 0) };
}

test('every run is played once, and all candidates have as much company', () => {
    for (const [count, games, mods] of [[8, 8, false], [8, 8, true], [8, 3, false], [2, 5, false], [3, 1, true]]) {
        const { jobs, rows } = simulate(count, games, mods);
        assert.equal(rows.length, count * 3 * 6);
        assert.equal(new Set(rows.map(({ candidate, course, repeat }) => [candidate, course, repeat].join())).size, jobs.length);
        const others = company(rows);
        const means = [...new Set(rows.map(({ candidate }) => candidate))].map(name => { const own = rows.filter(({ candidate }) => candidate === name); return own.reduce((sum, row) => sum + others.get(row), 0) / own.length; });
        // with a mod of its own each has a game of its own, and here the slowest needs 70% longer: it ends with less company
        assert.ok(Math.max(...means) - Math.min(...means) < (mods ? 0.25 : 0.15) * games, `${count} in ${games}: ${means.map(value => value.toFixed(1))}`);
    }
});

test('the runs of a heat are at about the same time', () => {
    const { rows } = simulate(8, 8, false);
    for (const heat of new Set(rows.map(row => row.heat))) {
        const starts = rows.filter(row => row.heat === heat).map(({ from }) => from);
        assert.ok(Math.max(...starts) - Math.min(...starts) < 70, `heat ${heat}: ${starts}`);
    }
});

test('candidates change games when they share a mod, and keep theirs when a change would take a new game', () => {
    const { rows } = simulate(8, 8, false);
    assert.ok(new Set(rows.filter(({ candidate }) => candidate === 'c0').map(({ game }) => game)).size > 1);
    assert.ok(simulate(8, 8, true).started === 8);
});

test('the games of a race never have a slot of the queue or of another race', () => {
    assert.deepEqual(slotsFor(1, 2), [2]);
    assert.deepEqual(slotsFor(3, 1000), [1000, 1001, 1002]);
    const all = [0, 1, 2].flatMap(given => slotsFor(10, given));
    assert.equal(new Set(all).size, 30);
    assert.ok(Math.min(...all) >= 10);
});

// ---- moments ----

/** Ticks from [keys, blocks along x in a tick, how many, what else] */
function walked(...parts) {
    let x = 0;
    return parts.flatMap(([keys, step, count, more = {}]) => Array.from({ length: count }, () => ({ at: [x += step, 1, 0], yaw: -90, pitch: 10, flags: 0, keys, health: 20, drop: 0, ground: true, items: 0, ...more })))
        .map((tick, i) => ({ ...tick, tick: 1000 + i, ms: i * 50 }));
}
const kinds = (ticks) => findMoments(ticks).map(({ kind }) => kind);

test('a plain walk has nothing odd in it, and digging is no stop', () => {
    assert.deepEqual(kinds(walked([KEY.W, 0.2, 60])), []);
    assert.deepEqual(kinds(walked([KEY.W, 0.2, 20], [KEY.attack, 0, 40, { flags: ACTING }], [KEY.W, 0.2, 20])), []);
});

test('a stop, a late start and a key let go are found', () => {
    assert.deepEqual(kinds(walked([KEY.W, 0.2, 20], [0, 0, 20], [KEY.W, 0.2, 20])), ['stop']);
    assert.deepEqual(kinds(walked([0, 0, 20], [KEY.W, 0.2, 20])), ['slow_start']);
    assert.deepEqual(kinds(walked([KEY.W, 0.2, 20], [0, 0.1, 4], [KEY.W, 0.2, 20])), ['let_go']);
    assert.deepEqual(kinds(walked([KEY.attack, 0.05, 20, { flags: ACTING }], [0, 0.05, 4], [KEY.attack, 0.05, 20, { flags: ACTING }])), ['let_go']);
});

test('going back to the same place, harm, and hanging over a drop are found', () => {
    assert.deepEqual(kinds(walked([KEY.W, 0.2, 20], [KEY.S, -0.2, 20], [KEY.W, 0.2, 5])).filter(kind => kind === 'back'), ['back']);
    assert.deepEqual(kinds(walked([KEY.W, 0.2, 20], [KEY.W, 0.2, 20, { health: 17 }])), ['hurt']);
    assert.deepEqual(kinds(walked([KEY.W, 0.2, 20], [KEY.W, 0.2, 2, { drop: 9 }], [KEY.W, 0.2, 20])), ['near_fall']);
    // meant: a jump from the edge, a small step down, and sneaking
    assert.deepEqual(kinds(walked([KEY.W, 0.2, 20], [KEY.W, 0.2, 2, { drop: 9 }], [KEY.W | KEY.jump, 0.2, 2, { ground: false }], [KEY.W, 0.2, 20])), []);
    assert.deepEqual(kinds(walked([KEY.W, 0.2, 20], [KEY.W, 0.2, 2, { drop: 2 }], [KEY.W, 0.2, 20])), []);
    assert.deepEqual(kinds(walked([KEY.W, 0.2, 20], [KEY.W | KEY.sneak, 0.1, 9, { drop: 9 }], [KEY.W, 0.2, 20])), []);
});

test('a turn in steps and a look away and back are jerks, one turn is not', () => {
    const turn = (...parts) => walked([KEY.W, 0.2, parts.reduce((sum, [, count]) => sum + count, 0)]).map((tick, i, all) => {
        let yaw = 0, n = i;
        for (const [speed, count] of parts) { yaw += speed * Math.min(Math.max(n, 0), count); n -= count; }
        return { ...all[i], yaw };
    });
    assert.deepEqual(kinds(turn([0, 10], [9, 10], [0, 20])), []);
    assert.deepEqual(kinds(turn([0, 10], [9, 5], [0, 5], [9, 5], [0, 10])), ['head']);
    assert.deepEqual(kinds(turn([0, 10], [9, 5], [0, 3], [-9, 5], [0, 10])), ['head']);
    assert.deepEqual(kinds(turn([0, 10], [9, 5], [0, 30], [9, 5], [0, 10])), []);
});

test('time lost is found on the stretch where it was lost', () => {
    const best = walked([KEY.W, 0.2, 100]);
    const slow = walked([KEY.W, 0.2, 50], [0, 0, 30], [KEY.W, 0.2, 50]);
    const [lost, ...others] = timeLost(slow, best);
    assert.ok(Math.abs(lost.lost - 1.5) < 0.2, `${lost.lost}`);
    assert.ok(lost.from <= 50 && lost.to >= 79, `${lost.from} to ${lost.to}`);
    assert.deepEqual([others, timeLost(best, best), timeLost(best.map(tick => ({ ...tick })), best)], [[], [], []]);
});

test('the same moment of several runs is told once', () => {
    const runs = Array.from({ length: 4 }, (_, repeat) => {
        const ticks = walked([KEY.W, 0.2, 20 + repeat], [0, 0, 20], [KEY.W, 0.2, 30]);
        return { ticks, repeat, moments: repeat === 3 ? [] : findMoments(ticks) };
    });
    const groups = groupMoments(runs);
    assert.deepEqual(groups.map(({ kind, runs, times }) => [kind, runs, times]), [['stop', 3, 3]]);
});

test('ticks are read as the test client writes them', () => {
    const samples = [-90, 5, 0, -80, 6, ACTING];
    const body = [1000, 104, 64, 200.5, 1, 20, 0, 1, 0, 7001, 1, -1, 0.6, 1, 20, 1, -1, 1050, 104.25, 64, 200.5, 129, 19, 3, 0, 6, 7002, 129, 2, 0.98, 0.4, 18, 0.5, 2.5];
    const ticks = readTicks({ samples, body }, [100, 63, 200]);
    assert.deepEqual(ticks[1], { tick: 7002, ms: 50, at: [4.25, 1, 0.5], yaw: -80, pitch: 6, flags: ACTING, keys: KEY.W | KEY.attack, health: 19, drop: 3, ground: false, items: 6,
        state: STATE.sprinting | STATE.digging, free: 2, friction: 0.98, slowness: 0.4, food: 18, charge: 0.5, foe: 2.5 });
    assert.deepEqual(readHappenings([{ kind: 'broke', tick: 7002, at: [105, 64, 200] }], [100, 63, 200]), [{ kind: 'broke', tick: 7002, at: [5, 1, 0] }]);
    assert.equal(arrivedAt(ticks, { goal: { item: 'oak_log', count: 6 } }), 1);
    assert.equal(arrivedAt(ticks, { goal: { reach: [9, 1, 0] } }), -1);
    assert.equal(arrivedAt(ticks, { goal: { block: {} } }), null);
});

test('what a person can do is measured over some ticks', () => {
    const turning = (speed) => walked([KEY.W, 0.2, 20]).map((tick, i) => ({ ...tick, pitch: 0, yaw: i * speed / 20 }));
    assert.equal(mostDone(turning(300)).turn_speed, 300);
    const limits = { turn_speed: 400, presses_per_second: 7 };
    assert.equal(beyondHuman(mostDone(turning(380)), limits), null);
    assert.match(beyondHuman(mostDone(turning(700)), limits), /turned at 700/);
    const tapping = walked([0, 0.2, 40]).map((tick, i) => ({ ...tick, keys: i % 2 ? KEY.jump : 0 }));
    assert.equal(mostDone(tapping).presses, 10);
    assert.match(beyondHuman(mostDone(tapping), limits), /10 times/);
});

// ---- the numbers behind a run ----

const RUNNING = { state: STATE.sprinting, free: -1, friction: 0.6, slowness: 1, food: 20, charge: 1, foe: -1 };
/** As walked, with what the numbers are made from. change(tick, i) gives what is different in a tick. */
const recorded = (parts, change = () => ({})) => walked(...parts).map((tick, i) => ({ ...tick, ...RUNNING, ...change(tick, i) }));
const lost = (numbers) => Object.fromEntries(numbers.moving.losses.map(({ cause, lost }) => [cause, Math.round(lost * 10) / 10]));

test('what a run lost has a cause, and all causes add up to its time', () => {
    const ticks = recorded([[0, 0, 10], [KEY.W, 0.28, 40], [0, 0, 30], [KEY.W, 0.28, 40]]);
    const numbers = numbersOf(ticks, [], { goal: [30, 1, 4] });
    const { stand, start, run } = lost(numbers);
    assert.ok(Math.abs(stand - 1.5) < 0.11 && Math.abs(start - 0.5) < 0.11, JSON.stringify(lost(numbers)));
    assert.ok(run > 0.5 && run < 1.1, `${run}`);
    const ideal = numbers.moving.length / 7.13;
    const all = numbers.moving.losses.reduce((sum, one) => sum + one.lost, 0);
    assert.ok(Math.abs(all + ideal - numbers.moving.time) < 0.01, `${all} and ${ideal} of ${numbers.moving.time}`);
    assert.ok(numbers.moving.by_tick.to_goal.some(speed => speed > 5));
    assert.equal(lossesOf([numbers])[0].cause, 'stand');
    assert.match(say([numbers]).split('\n')[2], /1\.5 s\*\* lost: it stands still with no key down, 1 times/);
});

test('walking, digging, a wall and a screen are told from each other', () => {
    const cause = (parts, change) => lossesOf([numbersOf(recorded(parts, change))])[0].cause;
    assert.equal(cause([[KEY.W, 0.216, 60]], () => ({ state: 0 })), 'walk');
    assert.equal(cause([[KEY.W, 0.216, 10], [KEY.attack, 0, 60]], (tick) => ({ state: tick.keys & KEY.attack ? STATE.digging : 0 })), 'dig');
    assert.equal(cause([[KEY.W, 0.28, 10], [KEY.W, 0, 60]], () => ({ state: STATE.bump })), 'blocked');
    assert.equal(cause([[KEY.W, 0.28, 10], [KEY.W, 0.05, 60]], () => ({ state: STATE.bump })), 'bump');
    assert.equal(cause([[KEY.W, 0.28, 10], [0, 0, 60]], (_, i) => ({ state: i > 11 ? STATE.screen : STATE.sprinting })), 'screen');
});

test('under a low ceiling and on ice more is possible', () => {
    const best = (change) => numbersOf(recorded([[KEY.W, 0.28, 60]], () => change)).moving.ways[0].best;
    assert.deepEqual([best({}), best({ free: 2 }), best({ friction: 0.98 }), best({ slowness: 0.4 }), best({ food: 5 })].map(value => Math.round(value * 100) / 100), [7.13, 9.73, 9.24, 3.26, 4.32]);
});

test('the blows of a fight are compared with the least that would do', () => {
    const ticks = recorded([[0, 0, 100]], () => ({ foe: 2.5, state: STATE.aimed }));
    const [from] = ticks;
    const blow = (after, more) => [{ kind: 'aim', tick: from.tick + after, id: 7, distance: 2.5, height: 0.6 },
        { kind: 'blow', tick: from.tick + after + 1, id: 7, foe: 'zombie', weapon: 'iron_sword', strength: 6, speed: 1.6, charge: 1, critical: false, most_health: 20, killed: false, ...more }];
    const { fighting } = numbersOf(ticks, [...blow(10, { health: 20, damage: 6 }), ...blow(30, { health: 14, damage: 6 }), ...blow(50, { health: 8, damage: 6 }), ...blow(70, { health: 2, damage: 2, killed: true }),
        { kind: 'harm', tick: from.tick + 40, damage: 3, cause: 'mob', by: 'zombie' }]);
    assert.deepEqual([fighting.blows.length, fighting.dealt, fighting.taken, fighting.foes[0].blows, fighting.foes[0].least], [4, 20, 3, 4, 3]);
    assert.equal(fighting.blows[0].distance, 2.5);
    assert.ok(fighting.possible > 90 && fighting.possible === fighting.possible_aimed);
    const text = say([numbersOf(ticks, blow(10, { health: 20, damage: 6 }))]);
    assert.match(text, /a blow was possible and none came/);
});

test('ticks between blocks are counted from one to the beginning of the next', () => {
    const ticks = recorded([[KEY.attack, 0, 60]], (_, i) => ({ state: i > 20 && i < 31 ? 0 : STATE.digging }));
    const { hands } = numbersOf(ticks, [20, 45].map(after => ({ kind: 'broke', tick: ticks[after].tick, block: 'stone', at: [0, 0, 0] })));
    assert.deepEqual([hands.broken, hands.between, hands.waited, hands.attack_presses], [2, 11, 0.3, 1]);
    assert.ok(tableOf([numbersOf(ticks)]).some(({ name }) => name === 'ticks between blocks') === false);
});

test('a view that goes left and right again is counted, and one turn round a corner is not', () => {
    const view = (yawAt) => steadiness(walked([KEY.W, 0.25, 200]).map((tick, i) => ({ ...tick, pitch: 0, yaw: yawAt(i) })));
    const still = view(() => -90);
    assert.deepEqual([still.turns, still.taken_back, still.view_moves, still.still_share], [0, 0, 0, 1]);
    const corner = view(i => Math.min(90, Math.max(0, i - 50) * 9));
    assert.deepEqual([corner.turns, corner.taken_back], [2, 0]);
    // ten degrees to the left and back, with ten ticks between, over 50 blocks
    const wavers = view(i => { const at = i % 40; return at < 5 ? 2 * at : at < 20 ? 10 : at < 25 ? 10 - 2 * (at - 20) : 0; });
    assert.ok(wavers.taken_back >= 16 && wavers.taken_back === wavers.taken_back_small, JSON.stringify(wavers));
    assert.equal(steadiness(walked([KEY.W, 0.2, 5])), null);
    // looking down is no fault where something is dug
    const low = steadiness(walked([KEY.W, 0.25, 100]).map((tick, i) => ({ ...tick, yaw: 0, pitch: i <= 30 ? 60 : i <= 60 ? 28 : 8, flags: i <= 30 ? ACTING : 0 })));
    assert.deepEqual([low.looks_down, low.looks_low], [8, 0.43]);
});

test('who takes more turns back does not win, however fast', () => {
    const held = { taken_back: 4, taken_back_small: 2, turns: 10, view_moves: 0.4, view_still: 2, still_share: 0.4, looks_down: 8, looks_low: 0 };
    const rows = (change) => Array.from({ length: 8 }, (_, i) => [result('a', i, held), result('b', i, { ...held, time: 3, ...change })]).flat();
    assert.equal(compareAll(run_of(rows({})))[0].kind, 'better');
    assert.match(compareAll(run_of(rows({ taken_back: 9 })))[0].verdict, /not better: it takes more turns back, \+5\.0 for 100/);
    assert.match(compareAll(run_of(rows({ view_moves: 0.6 })))[0].verdict, /not better: its view moves more of the time, \+20 of 100/);
    assert.match(compareAll(run_of(rows({ still_share: 0.2 })))[0].verdict, /not better: it holds its view still for less/);
    assert.match(compareAll(run_of(rows({ looks_down: 28 })))[0].verdict, /not better: it looks further down/);
});

// ---- the courses of rounds ----

test('the courses of rounds can be built, are the same for the same seed and differ between seeds', () => {
    const seeds = Array.from({ length: 25 }, (_, i) => i * 7919);
    for (const course of round.courses(seeds)) {
        const { grid, problems } = voxelize(course);
        assert.deepEqual(problems, [], course.name);
        assert.ok(course.size.every((size, i) => size <= [56, 60, 56][i]), course.name);
        const [x, y, z] = course.start;
        assert.ok(grid.has(`${x},${y - 1},${z}`), `${course.name} has ground at the start`);
        for (const up of [0, 1]) assert.ok(!grid.has(`${x},${y + up},${z}`) || /grass|fern|dandelion/.test(grid.get(`${x},${y + up},${z}`)), `${course.name} has room at the start`);
        const count = (name) => [...grid.values()].filter(block => block === name).length;
        if (course.family === 'trunk') assert.equal(count(course.goal.item), 6);
        if (course.family === 'tunnel_dig') assert.equal(count('coal_ore'), 40, course.name);
    }
    const built = (seed) => round.courses([seed]).map(course => JSON.stringify([...voxelize(course).grid]));
    assert.deepEqual(built(3), built(3));
    built(3).forEach((grid, i) => assert.ok([4, 5, 6].some(seed => built(seed)[i] !== grid), Object.keys(round.families)[i]));
});

test('the open tunnel is two high and 20 long, and its goal can be walked to', () => {
    for (const course of round.courses([1, 2, 3, 4, 5]).filter(({ family }) => family === 'tunnel_run')) {
        const { grid } = voxelize(course);
        const free = (x, z) => [1, 2].every(y => !grid.has(`${x},${y},${z}`));
        const ground = Array.from({ length: course.size[0] }, (_, x) => Array.from({ length: course.size[2] }, (_, z) => free(x, z) ? 1 : 9));
        assert.ok(round.walkable(ground, [course.start[0], course.start[2]], [course.goal.reach[0], course.goal.reach[2]]), course.name);
    }
});

// ---- the record ----

test('the record of a round says who tried what, without the folders of a PC', () => {
    assert.deepEqual(readIdea('By: worker 3\nIdea: holds the button'), { by: 'worker 3', idea: 'holds the button' });
    assert.deepEqual(readIdea('# Title\n\nHolds the\nbutton.\n\nMore.'), { by: null, idea: 'Holds the button.' });
    const run = run_of(Array.from({ length: 8 }, (_, i) => [result('a', i), result('b', i, { time: 4 })]).flat());
    Object.assign(run.candidates[1], { from: 'C:\\Users\\somebody\\ideas\\b', by: 'worker 3', idea: 'holds | the button' });
    const text = roundText(2, { ...run, compared: compareAll(run) }, null);
    assert.match(text, /## Round 2, 2026-12-25/);
    assert.match(text, /\| b \| worker 3 \| holds \/ the button \| better, as safe and faster \| -1\.04 s \| - \| b, commit unknown/);
    assert.doesNotMatch(text, /somebody/);
});

test('what a killed game had started is ended before the next one takes its slot', async t => {
    const dir = mkdtempSync(path.join(tmpdir(), 'lane-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'left.txt');
    writeFileSync(path.join(dir, 'stand_in.json'), JSON.stringify({ gone: true, leaves: file }));
    const games = new Games({ games: 1, slot: 0, options: { stand_in: true, bots: 1 } });
    const rows = [];
    const job = { heat: 0, course: { name: 'flat_walk' }, repeat: 0, tries: 1, candidate: { name: 'a', dir, origin: { mod: 'm' } } };
    await games.play([job], { name: 'basic', seeds: [1] }, (_, { row }) => rows.push(row));
    await games.close();
    assert.match(rows[0].error, /the process of the game ended/);
    assert.ok(existsSync(file));
    const left = Number(readFileSync(file, 'utf8'));
    const lives = () => { try { process.kill(left, 0); return true; } catch { return false; } };
    for (let i = 0; i < 40 && lives(); i++) await new Promise(resolve => { setTimeout(resolve, 50); });
    assert.equal(lives(), false);
});
