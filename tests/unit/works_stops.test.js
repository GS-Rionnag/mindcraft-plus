import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL, BEHIND, arrived, going, ready, ridge } from './helpers/works_walks.js';

before(ready);

test('lava that nobody knew of ends the job when it shows, and it does not go in there', async () => {
    const world = ridge({ half: 36, thick: 3, high: (x) => 5 + Math.abs(x * 5 % 3) });
    let there = false;
    const run = await going(world, BEHIND, { knows: ALL, each: () => {
        for (let x = -36; x <= 36 && !there; x++) world.set(x, 65, 9, 'lava');
        there = true;
    } });
    arrived(run);
    assert.ok(run.jobs.length >= 1 && run.jobs.every(({ end }) => /lava|runs in/.test(end)), JSON.stringify(run.jobs));
    assert.ok(run.body.broken.length <= run.jobs.length, `${run.body.broken}`);
    assert.ok(run.body.trace.every(({ x, z }) => Math.abs(x) > 36 || z < 8 || z > 11), 'it went into the opening');
});

test('a block that comes back ends all digging near there', async () => {
    const world = ridge({ half: 14 }), again = new Map();
    const run = await going(world, BEHIND, { knows: ALL, each: (body) => {
        for (const text of body.broken) if (!again.has(text)) again.set(text, body.trace.length);
        for (const [text, when] of again) if (body.trace.length === when + 6) {
            const [x, y, z, name] = text.split(',');
            world.set(+x, +y, +z, name);
        }
    } });
    arrived(run);
    assert.ok(run.jobs.length <= 1 && run.body.broken.length <= 2, JSON.stringify(run.jobs));
});
