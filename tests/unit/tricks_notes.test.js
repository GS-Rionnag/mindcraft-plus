import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Book } from '../../src/body/practice/book.js';
import { readCards } from '../../src/body/practice/card.js';
import { describe } from '../../src/body/practice/limits.js';
import { Notes, PLAIN, choose, settled } from '../../src/body/practice/notes.js';
import { HANDS, chance, go, presses } from './helpers/tunnel.js';

// a plan gets a part of each state by the clock, so with a real clock two walks would differ by chance
mock.method(performance, 'now', () => 0);

const CARDS = readCards();
const TAP = CARDS[0].name;
const PLANTED = readCards(path.join(path.dirname(fileURLToPath(import.meta.url)), '../client/lib/planted'));
const DUCK = PLANTED.find(card => card.key === 'sneak').name;
const book = (mode, seed = 1, more = {}) => new Book({ mode, limits: () => HANDS, random: chance(seed), ...more });

const SHORT = { rooms: [[-1, 1, -2, 5, 4], [-1, 1, 6, 24, 2], [-1, 1, 25, 30, 4]], to: [0, 0, 28] };
const HIGH = { rooms: [[-1, 1, -2, 5, 5], [-1, 1, 6, 24, 3], [-1, 1, 25, 30, 5]], to: [0, 0, 28] };
const temporary = () => mkdtempSync(path.join(tmpdir(), 'mindcraft-notes-'));
const only = (one) => {
    const { stretches } = one.notes.place('sim', 'overworld');
    assert.equal(stretches.length, 1, JSON.stringify(stretches.map(({ from, to }) => [from, to])));
    return stretches[0];
};

/** Goes ten times, with everything closed and started again before each trip after the sixth. */
async function tenTrips(tunnel, cards) {
    const folder = temporary();
    const make = (seed) => book('learn', seed, { cards, folder });
    let one = make(1);
    const trips = [];
    try {
        for (let i = 1; i <= 10; i++) {
            if (i > 6) one = make(i);
            const { trace, reason } = await go(tunnel, { book: one });
            assert.equal(reason, null);
            trips.push({ ticks: trace.length, keys: ['jump', 'sneak'].filter(key => presses(trace, key).length > 1).join() });
        }
        return { trips, stretch: one.notes.place('sim', 'overworld').stretches[0], one };
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}

test('ten trips under a low roof: turns, then the trick, also after a restart', async () => {
    const { trips, one } = await tenTrips(SHORT, PLANTED);
    assert.deepEqual(trips.map(({ keys }) => keys), ['', 'jump', '', 'jump', '', 'jump', 'jump', 'jump', 'jump', 'jump']);
    const stretch = only(one);
    assert.equal(settled(stretch), TAP);
    const plain = Math.min(...[0, 2, 4].map(i => trips[i].ticks));
    assert.ok(trips.slice(6).every(({ ticks }) => ticks < plain * 0.85), JSON.stringify(trips));
});

test('ten trips with a trick that is really slower: plain walking stays', async () => {
    const { trips, one } = await tenTrips(HIGH, PLANTED);
    assert.deepEqual(trips.map(({ keys }) => keys), ['', 'sneak', '', 'sneak', '', 'sneak', '', '', '', '']);
    assert.equal(settled(only(one)), PLAIN);
    assert.ok(one.notes.place('sim', 'overworld').stretches[0].runs.some(run => run.way === DUCK));
});

test('where no card fits there is nothing to choose, and it walks plainly', async () => {
    const { trips, stretch } = await tenTrips(HIGH, CARDS);
    assert.ok(trips.every(({ keys }) => keys === ''));
    assert.equal(stretch, undefined);
});

test('there and back are two stretches', async () => {
    const one = book('learn');
    const there = await go(SHORT, { book: one });
    await go(SHORT, { book: one, memory: there.body.memory, start: { x: 0.5, z: 28.5, yaw: 180 }, to: [0, 0, 0] });
    assert.deepEqual(one.notes.place('sim', 'overworld').stretches.map(({ sign }) => sign), [1, -1]);
});

test('a run that a mob, an open chat or the owner disturbed is marked and not counted', async () => {
    const one = book('learn');
    await go(SHORT, { book: one });
    const middle = (body) => body.state.z > 14 && body.state.z < 15;
    const disturb = {
        'a mob was near': body => { if (middle(body)) body.memory.learn({ world: 'sim', dimension: 'overworld', types: [], cells: [], entities: [{ id: 1, type: 'cow', x: body.state.x, y: body.state.y, z: body.state.z + 1.5, height: 1.4 }] }); },
        'it was stopped': body => { if (middle(body)) body.has_control = false; },
        'a chat or menu was open': (body, ctx) => { if (middle(body)) ctx.waited++; },
    };
    for (const [why, on_tick] of Object.entries(disturb)) {
        await go(SHORT, { book: one, on_tick });
        const { runs } = only(one);
        assert.equal(runs.at(-1).disturbed, why);
        assert.equal(runs.at(-1).way, TAP);
        assert.equal(choose(only(one), [PLAIN, TAP], describe(HANDS.person)), TAP, 'the same way is still due');
    }
    await go(SHORT, { book: one });
    assert.equal(only(one).runs.at(-1).disturbed, undefined);
    assert.equal(choose(only(one), [PLAIN, TAP], describe(HANDS.person)), PLAIN);
});

test('a trick that hurt it is not used there again', async () => {
    const one = book('learn');
    await go(SHORT, { book: one });
    let health = 20;
    await go(SHORT, { book: one, on_tick: body => {
        if (body.state.z > 14) health = 17;
        body.state.health = health;
    } });
    assert.deepEqual(only(one).out, [TAP]);
    const { trace } = await go(SHORT, { book: one });
    assert.equal(presses(trace).length, 0);
});

test('the choice: turns first, then the faster, and now and then another try', () => {
    const stretch = { out: [], runs: [] };
    const time = { plain: 100, trick: 80 };
    const ways = Array.from({ length: 50 }, () => {
        const way = choose(stretch, [PLAIN, 'trick']);
        stretch.runs.push({ way, ticks: time[way] });
        return way;
    });
    assert.deepEqual(ways.slice(0, 6), [PLAIN, 'trick', PLAIN, 'trick', PLAIN, 'trick']);
    assert.equal(ways.slice(6).filter(way => way === PLAIN).length, 2);
    // hardly faster is not worth it
    const even = { out: [], runs: [PLAIN, 'trick', PLAIN, 'trick', PLAIN, 'trick'].map(way => ({ way, ticks: way === PLAIN ? 100 : 99 })) };
    assert.equal(choose(even, [PLAIN, 'trick']), PLAIN);
    // one lucky run does not turn it
    const lucky = { out: [], runs: [[PLAIN, 100], ['trick', 60], [PLAIN, 101], ['trick', 120], [PLAIN, 99], ['trick', 121]].map(([way, ticks]) => ({ way, ticks })) };
    assert.equal(choose(lucky, [PLAIN, 'trick']), PLAIN);
});

test('notes about a server are not kept, since each visit is another world', () => {
    const folder = temporary();
    try {
        for (const world of ['server:play.example#1', 'single:home#2']) {
            const notes = new Notes(folder);
            const place = notes.place(world, 'overworld');
            notes.write(notes.add(place, { axis: 'z', sign: 1, from: 0, to: 10, side: 0, y: 64 }), { way: PLAIN, ticks: 30 });
            notes.save(place);
        }
        assert.equal(readdirSync(folder).length, 1);
        assert.equal(new Notes(folder).place('single:home#2', 'overworld').stretches[0].runs.length, 1);
        assert.equal(new Notes(folder).place('server:play.example#1', 'overworld').stretches.length, 0);
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
});
