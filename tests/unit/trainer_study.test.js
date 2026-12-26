// What trainer-mod/study says of a recording, on small ones that are made here.

import assert from 'node:assert/strict';
import test from 'node:test';
import { dueTimes, viewAt } from '../../trainer-mod/study/playback.js';
import { putAt, runs, spread, turnsOf } from '../../trainer-mod/study/study.js';

/** The view 120 times a second: turns are [when, how long, how far], each as fast in its first half as in its second. */
function pictures(seconds, turns) {
    return Array.from({ length: seconds * 120 }, (_, i) => {
        const s = i / 120;
        return { s, pitch: 0, yaw: turns.reduce((yaw, [from, long, by]) => { const part = Math.min(1, Math.max(0, (s - from) / long)); return yaw + by * part * part * (3 - 2 * part); }, 0) };
    });
}

test('a turn of the view is told with its size, its time and its fastest point', () => {
    const [turn, ...more] = turnsOf(pictures(2, [[0.5, 0.4, 60]]));
    assert.equal(more.length, 0);
    assert.ok(Math.abs(turn.size - 60) < 1, `${turn.size}`);
    assert.ok(turn.long > 0.3 && turn.long < 0.45, `${turn.long}`);
    assert.ok(Math.abs(turn.peak - 225) < 10, `${turn.peak}`); // a turn like this is 1.5 times as fast in the middle as on the whole
    assert.ok(Math.abs(turn.early - 0.5) < 0.1, `${turn.early}`);
    assert.equal(turn.back, 0);
});

test('what is taken back at once is no turn to somewhere else', () => {
    const turns = turnsOf(pictures(4, [[0.5, 0.3, 50], [0.85, 0.15, -8], [2, 0.3, -40]]));
    assert.deepEqual(turns.map(({ way }) => way), [1, -1, -1]);
    assert.ok(Math.abs(turns[0].back - 8) < 1, `${turns[0].back}`);
    assert.deepEqual(turns.slice(1).map(({ back }) => back), [0, 0]);
});

test('a hand that lies still or trembles turns nothing', () => {
    assert.deepEqual(turnsOf(pictures(2, [])), []);
    assert.deepEqual(turnsOf(pictures(2, []).map((one, i) => ({ ...one, yaw: i % 40 < 20 ? 0 : 0.15 }))), []);
});

test('the time of a tick is when it was due, also after the game stood', () => {
    const late = [3000, 9000, 0, 5000], times = [...late.map((ms, i) => i * 50_000 + ms), ...late.map((ms, i) => 9_000_000 + i * 50_000 + ms)];
    assert.deepEqual(dueTimes(times), [0, 1, 2, 3].flatMap(i => i * 50_000).concat([0, 1, 2, 3].map(i => 9_000_000 + i * 50_000)));
});

test('the view between two pictures is on the line between them, and none is made up over a gap', () => {
    const list = [{ t: 0, yaw: 0, pitch: 0 }, { t: 8000, yaw: 4, pitch: 2 }, { t: 9_000_000, yaw: 90, pitch: 0 }];
    assert.deepEqual(viewAt(list, [0, 2000, 8000, 5_000_000, 9_000_000]), [[0, 0], [1, 0.5], [4, 2], [4, 2], [90, 0]]);
});

test('being put elsewhere is no walking', () => {
    const ticks = [0, 0.3, 0.6, 100, 100.3].map(x => ({ x, z: 0 }));
    assert.deepEqual(putAt(ticks), [3]);
    assert.deepEqual(putAt(ticks.slice(0, 3)), []);
});

test('pieces end at a gap, and a spread says how many there were', () => {
    const ticks = [0, 0.05, 0.1, 9, 9.05].map(s => ({ s }));
    assert.deepEqual(runs(ticks, () => true), [[0, 3], [3, 5]]);
    assert.deepEqual(runs(ticks, (_, i) => i !== 1), [[0, 1], [2, 3], [3, 5]]);
    assert.deepEqual(spread([]), { n: 0 });
    const { n, half, p10, p90 } = spread([4, 0, 1, 3, 2]);
    assert.deepEqual([n, half, p10, p90], [5, 2, 0.4, 3.6]);
});
