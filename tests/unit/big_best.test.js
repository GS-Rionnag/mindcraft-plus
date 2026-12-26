// Which version of the bot plays the big run best: tests/client/courses/big/best.js. The recordings are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judge, middleOf, rowOf } from '../client/courses/big/best.js';
import { KEY } from '../client/courses/lib/ticks.js';

const limits = { turn_speed: 400, presses_per_second: 7 };
const RUN = 0.2; // blocks in a tick

/** A straight way at a run, with a stretch of thinking in the middle. lets_go: every second it lets go of W and stands for a moment. */
function recording({ src = 'x', seconds = 20, thinks = 5, alone = 'hill', world = 'a', result = alone ? 'went on to mine' : 'home', lets_go = false, more = {} } = {}) {
    const rows = [];
    let x = 0;
    const add = (row) => rows.push({ n: rows.length, tick: rows.length, ms: 50 * rows.length, wall: 50 * rows.length, at: [x, 64, 0], yaw: -90, pitch: 5, flags: 0, keys: KEY.W, health: 20, drop: 0, ground: true, state: 0, waits: 0, ...row });
    for (let i = 0; i < 20 * seconds; i++) {
        if (i === 100) for (let k = 0; k < 20 * thinks; k++) add({ keys: 0, waits: 1 });
        x += RUN;
        add({});
        if (lets_go && i % 20 === 19) for (let k = 0; k < 5; k++) add({ keys: 0 });
    }
    const chapters = [{ id: alone ?? 'house', from: 0, to: rows.length - 1 }];
    return { dir: `/r/${seconds}`, run: { world, scenario: alone ? `The big run, only ${alone}` : 'The big run', result, clean: true, film: alone ? null : {}, chapters, code: { src, mod: '', rest: '' }, ...more }, rows, events: [] };
}
/** Eight chapters alone and four days on a land or two, which take a little more or less time by luck. */
const version = (how, lands = ['a']) => [...Array.from({ length: 8 }, (_, i) => recording({ seconds: 18 + i / 2 * 1.1, ...how })),
    ...lands.flatMap(world => Array.from({ length: 4 }, (_, i) => recording({ seconds: 30 + i, ...how, alone: null, world })))];

test('a run becomes a row without its thinking, and a chapter ends where the next begins', () => {
    const one = recording({ seconds: 10, thinks: 7 });
    assert.equal(rowOf(one, 'best', 0).time, 10);
    assert.equal(rowOf(one, 'best', 0).course, 'a hill');
    one.run.chapters = [{ id: 'hill', from: 0, to: 199 }, { id: 'mine', from: 200, to: 339 }];
    one.rows[250].health = 10;
    one.events = [{ kind: 'died', n: 260 }];
    const { success, time, deaths, damage } = rowOf(one, 'best', 0);
    assert.deepEqual([success, time, deaths, damage], [true, 5, 0, 0]);
    assert.equal(rowOf(recording({ result: 'stuck' }), 'best', 0).success, false);
    assert.equal(rowOf(recording({ result: 'the game went down' }), 'best', 0).error, 'the game went down');
    assert.ok(rowOf(recording({ result: null }), 'best', 0).error);
});

test('the same code twice is no better, and neither is another one that plays the same', () => {
    assert.match(judge(version(), version(), limits).says[0], /the same code/);
    const { better, says } = judge(version(), version({ src: 'y' }), limits);
    assert.equal(better, false);
    assert.match(says[0], /no difference shown/);
});

test('a version that lets go of its key between blocks is worse, and the one without that is better than it', () => {
    const worse = judge(version(), version({ src: 'y', lets_go: true }), limits);
    assert.equal(worse.better, false);
    assert.match(worse.says[0], /worse.*lets go of keys more/);
    assert.equal(judge(version({ lets_go: true }), version({ src: 'y' }), limits).better, true);
});

test('better in the chapters is not best when a whole day got worse on another land, or was never played', () => {
    const old = version({ lets_go: true }, ['a', 'b']);
    const good = version({ src: 'y' }, ['a', 'b']);
    assert.equal(judge(old, good, limits).better, true);
    const lost = good.map(one => one.run.world === 'b' ? recording({ src: 'y', alone: null, world: 'b', result: 'died twice' }) : one);
    assert.equal(judge(old, lost, limits).better, false);
    assert.equal(judge(old, good.filter(({ run }) => run.world === 'a'), limits).better, false);
    assert.equal(judge(old.slice(0, 8), good.slice(0, 8), limits).better, false);
    assert.throws(() => judge(old, [...good, recording({ src: 'z' })], limits), /2 different versions/);
});

test('the film of the best is the middle one of its clean days that came home', () => {
    const days = [12, 40, 25, 31].map(seconds => recording({ seconds, alone: null }));
    assert.equal(middleOf(days).dir, '/r/25');
    assert.equal(middleOf([...days, recording({ seconds: 50, alone: null, more: { clean: false } })]).dir, '/r/25');
    days[2].run.result = 'stuck';
    assert.equal(middleOf(days).dir, '/r/31');
    assert.equal(middleOf([recording()]), undefined);
});
