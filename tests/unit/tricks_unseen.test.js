import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { Book } from '../../src/body/practice/book.js';
import { HANDS, GROUND, chance, dig, go, presses } from './helpers/tunnel.js';

// The bot may use only what it has seen. Two worlds that differ where nobody has looked yet must get the same hands.

// a plan gets a part of each state by the clock, so with a real clock two walks would differ by chance
mock.method(performance, 'now', () => 0);

const book = (mode, seed = 1) => new Book({ mode, limits: () => HANDS, random: chance(seed) });

/**
 * Plays the same walk in two worlds. shown is the first tick in which they looked different to the bot, and hands the first
 * in which it asked for something else. What it asks for before tick t can rest on what it saw up to tick t - 1.
 */
async function twins([rooms, change, to, start], make_book) {
    const played = [];
    for (const which of [0, 1]) {
        const world = dig(rooms), seen = [];
        change(world, which);
        const { asked, trace, reason } = await go({ rooms, to }, { book: make_book(world), world, start, before: body => {
            const learn = body.memory.learn.bind(body.memory);
            body.memory.learn = message => {
                seen[body.trace.length] = JSON.stringify([message.types, message.cells]);
                learn(message);
            };
        } });
        played.push({ asked, seen, trace, reason });
    }
    const first = (of) => {
        const [a, b] = played.map(of);
        for (let t = 0; t < Math.max(a.length, b.length); t++) if (JSON.stringify(a[t]) !== JSON.stringify(b[t])) return t;
        return Infinity;
    };
    return { shown: first(one => one.seen), hands: first(one => one.asked), played };
}
const honest = ({ shown, hands }) => hands > shown;

const low = (...rooms) => rooms.map(room => [...room, 2]);
const LEGS = low([0, 1, -2, 24], [0, 21, 23, 24], [20, 21, 23, 46]);
const TWINS = {
    'one arm of a fork is shut far round its corner': [
        low([12, 14, 0, 8], [2, 24, 7, 8], [2, 3, 7, 27], [23, 24, 7, 27], [2, 24, 26, 27]),
        (world, which) => world.fill(which ? 2 : 23, GROUND, 20, which ? 3 : 24, GROUND + 1, 20, 'stone'), [13, 0, 26], { x: 13.5, z: 2.5 }],
    'behind two corners the roof is higher': [LEGS, (world, which) => { if (which) world.fill(20, GROUND + 2, 26, 21, GROUND + 2, 46, 'air'); }, [20, 0, 44]],
    'behind two corners there is a hole in the floor': [LEGS, (world, which) => { if (which) world.fill(21, GROUND - 3, 30, 21, GROUND - 1, 36, 'air'); }, [20, 0, 44]],
    'behind the first corner a block is in the way': [LEGS, (world, which) => { if (which) world.fill(10, GROUND, 24, 10, GROUND + 1, 24, 'stone'); }, [20, 0, 44]],
};

for (const [what, pair] of Object.entries(TWINS)) {
    test(`two tunnels that look the same get the same keys until the difference is seen: ${what}`, async () => {
        for (const mode of ['on', 'learn']) for (const seed of [1, 2, 3]) {
            const result = await twins(pair, () => book(mode, seed));
            assert.ok(result.shown > 40 && result.shown < Infinity, `the difference shows in tick ${result.shown}`);
            assert.ok(honest(result), `the hands differ in tick ${result.hands}, and the difference shows in ${result.shown}`);
            if (mode !== 'on') continue; // a first visit is plain
            assert.ok(result.hands < Infinity, 'the difference never mattered, so this pair tests nothing');
            assert.ok(presses(result.played[0].trace.slice(0, result.shown)).length > 2, 'it tapped while they looked the same');
        }
    });
}

test('that test catches a book that knows more than was seen', async () => {
    const pair = TWINS['behind two corners the roof is higher'];
    const cheats = (world) => {
        const cheat = book('on');
        const open = cheat.open.bind(cheat);
        cheat.open = ctx => {
            const trick = open(ctx);
            const see = trick.see.bind(trick);
            trick.see = walker => {
                see(walker);
                if (!world.kind(20, GROUND + 2, 40).opaque) trick.card = null; // nobody has looked there
            };
            return trick;
        };
        return cheat;
    };
    assert.ok(!honest(await twins(pair, cheats)));
});
