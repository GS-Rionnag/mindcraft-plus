import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL, BEHIND, arrived, going, ready, ridge } from './helpers/works_walks.js';

before(ready);

for (const [what, make] of Object.entries({
    'is told to change nothing': () => ({ world: ridge(), change: 'nothing' }),
    'finds planks beside the ridge': () => ({ world: ridge({ half: 12 }), put: Array.from({ length: 9 }, (_, i) => [i * 3 - 12, 64, 10, 'oak_planks']) }),
    'finds torches on it': () => ({ world: ridge({ half: 12 }), put: Array.from({ length: 9 }, (_, i) => [i * 3 - 12, 64 + 3 + Math.abs((i * 3 - 12) * 5 % 3), 8, 'torch']) }),
    'meets a thin even wall of dirt': () => ({ world: ridge({ half: 12, high: () => 3, thick: 1 }) }),
})) test(`it walks round and breaks nothing when it ${what}`, async () => {
    const { world, put = [], change } = make();
    for (const block of put) world.set(...block);
    const run = await going(world, BEHIND, { knows: ALL, change });
    arrived(run);
    assert.deepEqual(run.body.broken, []);
    assert.deepEqual(run.jobs, []);
});
