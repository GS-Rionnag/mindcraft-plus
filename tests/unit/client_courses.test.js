import assert from 'node:assert/strict';
import { test } from 'node:test';
import { voxelize } from '../challenges/lib/cell.js';
import { courses } from '../client/courses/basic/index.js';
import { errorOf } from '../client/courses/lib/play.js';
import { summarize } from '../client/courses/lib/report.js';
import { compareScores } from '../client/courses/lib/stats.js';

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
