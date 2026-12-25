import assert from 'node:assert/strict';
import { test } from 'node:test';
import { voxelize } from '../challenges/lib/cell.js';
import { courses } from '../client/courses/basic/index.js';
import { Candidate } from '../client/courses/lib/candidate.js';
import { ACTING, BREAK, headMotion, jitter } from '../client/courses/lib/motion.js';
import { errorOf, summarize } from '../client/courses/lib/report.js';
import { compareScores } from '../client/courses/lib/stats.js';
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
    assert.match(run([]), /\*\*better\*\* \| -10\.0 s .*faster/);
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
        score: (candidate === 'a' ? 90 : 60) + repeat, time: 9, deaths: 0, damage: 0, still: 0, note: '', error: null, turned: 80, nods: 1, jitter: 0 })))).flat();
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
    assert.match(run({ turned: null, nods: null, jitter: null }), /\*\*better\*\*, but how it moves its head is not known .*\| not known \|/);
    assert.match(run({ turned: 80, nods: 1, jitter: 0 }), /\*\*better\*\* \|.*\| nods no more, the rest not known \|/);
    assert.match(run({ turned: 80, nods: 1, jitter: 0 }, 2), /\| not known \|/);
});

test('a bot has given up only when its tries gain nothing', () => {
    const tries = (has) => {
        const candidate = new Candidate({ name: 'a', where: 'base' }, 0, { patience: 5 });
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
    assert.match(run(0, 105), /\*\*better\*\*.*faster \| no worse/);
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
