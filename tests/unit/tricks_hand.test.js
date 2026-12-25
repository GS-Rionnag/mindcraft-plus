import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Book } from '../../src/body/practice/book.js';
import { readCards } from '../../src/body/practice/card.js';
import { Hand } from '../../src/body/practice/hand.js';
import { describe, readLimits } from '../../src/body/practice/limits.js';
import { PLAIN, choose, settled } from '../../src/body/practice/notes.js';
import { TUNNELS } from '../client/lib/tunnels.js';
import { HANDS, between, chance, go, presses } from './helpers/tunnel.js';

// a plan gets a part of each state by the clock, so with a real clock two walks would differ by chance
mock.method(performance, 'now', () => 0);

const [CARD] = readCards();
const { person, race } = HANDS;

/** Taps for a while. @returns {boolean[]} whether the key was down in each state */
function tapping(limits, { seed = 1, states = 4000, card = CARD, may = () => true } = {}) {
    const hand = new Hand(chance(seed), limits);
    return Array.from({ length: states }, (_, t) => {
        hand.tick();
        if (may(t, hand)) hand.beat(card, true);
        return hand.holds(may(t, hand));
    });
}
/** The lengths of the presses, and of the pauses between them. */
function lengths(down) {
    const runs = [];
    for (const one of down) if (runs.at(-1)?.down === one) runs.at(-1).ticks++; else runs.push({ down: one, ticks: 1 });
    const inner = runs.slice(1, -1);
    return { held: inner.filter(run => run.down).map(run => run.ticks), pauses: inner.filter(run => !run.down).map(run => run.ticks) };
}
const starts = (down) => down.flatMap((one, t) => one && !down[t - 1] ? [t] : []);
const mostIn = (at, ticks = 20) => Math.max(...at.map(t => at.filter(other => other <= t && t - other < ticks).length));

test('the file of the limits can be read, and a mistake in it is said', () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'mindcraft-limits-')), 'limits.json');
    const wrong = (change) => {
        const sets = structuredClone(HANDS);
        change(sets);
        writeFileSync(file, JSON.stringify(sets));
        return () => readLimits(file);
    };
    try {
        assert.deepEqual(Object.keys(readLimits()), ['person', 'race']); // the one in the repo, whatever the owner made of it
        assert.deepEqual(wrong(() => {})(), HANDS);
        assert.throws(wrong(sets => { delete sets.race; }), /no "race"/);
        assert.throws(wrong(sets => { delete sets.person.unevenness_ms; }), /"unevenness_ms" of "person" has to be a number from 0/);
        assert.throws(wrong(sets => { sets.person.presses_per_second = 0; }), /presses_per_second/);
        assert.throws(wrong(sets => { sets.person.speed = 3; }), /"speed", which means nothing/);
    } finally {
        rmSync(path.dirname(file), { recursive: true });
    }
});

test('whatever the limits are, no tap breaks them, and it still taps', () => {
    for (const presses_per_second of [0.5, 1, 2.5, 3, 5, 7, 12]) {
        for (const [shortest_press_ms, shortest_pause_ms] of [[50, 50], [100, 50], [120, 80], [200, 150]]) {
            for (const [unevenness_ms, late_keys_percent] of [[0, 0], [25, 5], [80, 30]]) {
                const limits = { presses_per_second, shortest_press_ms, shortest_pause_ms, unevenness_ms, late_keys_percent };
                const down = tapping(limits, { seed: 7, states: 2000 });
                const { held, pauses } = lengths(down);
                const what = describe(limits);
                assert.ok(Math.min(...held) * 50 >= shortest_press_ms, what);
                assert.ok(Math.min(...pauses) * 50 >= shortest_pause_ms, what);
                assert.ok(mostIn(starts(down), Math.ceil(presses_per_second) * 20 / presses_per_second) <= Math.ceil(presses_per_second), what);
                // as fast as fits: an even hand loses nothing but the parts of ticks
                const best = Math.max(3, 20 / presses_per_second, Math.max(2, Math.ceil(shortest_press_ms / 50)) + Math.ceil(shortest_pause_ms / 50));
                const every = 2000 / starts(down).length;
                assert.ok(every < (unevenness_ms ? best * 1.35 + 2 : best + 0.6), `${what}: every ${every} ticks, and ${best} would do`);
            }
        }
    }
});

test('a person taps unevenly, by as much as the file says, and the race set does not', () => {
    const slow = { ...person, presses_per_second: 5 }; // with room for the unevenness on both sides
    const gaps = (limits, card = CARD) => {
        const at = starts(tapping(limits, { states: 40000, card }));
        return at.slice(1).map((t, i) => t - at[i]);
    };
    const share = (list, n) => list.filter(gap => gap === n).length / list.length;
    const uneven = gaps(slow);
    assert.ok(share(uneven, 4) > 0.35 && share(uneven, 4) < 0.65, `${share(uneven, 4)} on the beat`);
    assert.ok(share(uneven, 3) > 0.1 && share(uneven, 5) > 0.1);
    const at_the_limit = gaps(person);
    assert.ok(share(at_the_limit, 3) < 0.8, 'at the limit it is not as even as a machine either');
    assert.ok(gaps(race).every(gap => gap === 3));
    assert.ok(gaps({ ...race, presses_per_second: 5 }).every(gap => gap === 4));
    // the share of late keys
    const late = gaps({ ...race, late_keys_percent: 5 }, { ...CARD, every: 15 });
    assert.ok(Math.abs(share(late, 16) - 0.05) < 0.02, `${share(late, 16)} late`);
});

test('let go, the key is up at once and what was coming is forgotten', () => {
    for (let seed = 1; seed <= 20; seed++) {
        const hand = new Hand(chance(seed), person);
        for (let t = 0; t < 40 + seed; t++) {
            hand.tick();
            hand.beat(CARD, true);
            hand.holds(true);
        }
        hand.letGo();
        for (let t = 0; t < 30; t++) {
            hand.tick();
            assert.equal(hand.holds(true), false);
        }
    }
    // where the card fits no more it begins no tap, and ends the one it is in
    const down = tapping(person, { states: 200, may: t => t < 100 });
    assert.ok(starts(down).every(t => t < 100) && down.lastIndexOf(true) < 106);
});

test('the tunnel at 7, 5 and 3 presses a second: slower limits, slower, but sooner than plain', async () => {
    const [z1, z2] = TUNNELS.straight.under;
    const under = async (limits) => {
        const { trace, reason } = await go('straight', { book: new Book({ mode: limits ? 'on' : 'off', limits: () => ({ person: limits }), random: chance(3) }) });
        assert.equal(reason, null);
        assert.ok(mostIn(presses(trace).map(({ from }) => from)) <= (limits?.presses_per_second ?? 0) || !limits);
        return between(trace, z1, z2 + 0.5);
    };
    const [plain, seven, five, three, exact] = [await under(null), ...await Promise.all([7, 5, 3].map(n => under({ ...person, presses_per_second: n }))), await under(race)];
    const all = `${exact} exact, ${seven}, ${five}, ${three}, ${plain} plain`;
    assert.ok(exact < seven && seven < five && five < three && three < plain * 0.9, all);
});

test('a new number holds from the next walk on, and a broken file means plain walking', async () => {
    let limits = () => HANDS;
    const book = new Book({ mode: 'on', limits: () => limits(), random: chance(2) });
    const taps = async () => presses((await go('short', { book })).trace).length;
    const seven = await taps();
    limits = () => ({ ...HANDS, person: { ...person, presses_per_second: 3 } });
    const three = await taps();
    assert.ok(three > 2 && three < seven * 0.7, `${three} taps, not ${seven}`);
    const said = mock.method(console, 'error', () => {});
    limits = () => { throw new Error('Unexpected token'); };
    assert.equal(await taps(), 0);
    assert.match(said.mock.calls[0].arguments[0], /human_limits.json cannot be used: Unexpected token/);
    said.mock.restore();
});

test('times made under other limits do not count, and those made under these are still known', () => {
    const stretch = { out: [], runs: [] };
    const ways = [PLAIN, 'trick'];
    const play = (hands, times) => Array.from({ length: 6 }, () => {
        const way = choose(stretch, ways, hands);
        stretch.runs.push({ way, ticks: times[way], hands });
        return way;
    });
    const turns = [PLAIN, 'trick', PLAIN, 'trick', PLAIN, 'trick'];
    assert.deepEqual(play('quick', { plain: 100, trick: 70 }), turns);
    assert.equal(settled(stretch), 'trick');
    assert.deepEqual(play('slow', { plain: 100, trick: 110 }), turns, 'it tries again');
    assert.equal(settled(stretch), PLAIN);
    assert.equal(choose(stretch, ways, 'quick'), 'trick');
    assert.equal(choose(stretch, ways, 'slow'), PLAIN);
});

test('no limit of the hands is written anywhere but in its file', () => {
    for (const file of ['book', 'hand', 'notes', 'card']) {
        const text = readFileSync(new URL(`../../src/body/practice/${file}.js`, import.meta.url), 'utf8');
        assert.doesNotMatch(text, /(presses_per_second|_ms|_percent)["']?\s*[:=]\s*\d/, file);
    }
});
