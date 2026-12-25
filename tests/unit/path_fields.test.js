// Exploring by sight to an answer in worlds too large for one call

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { explore } from './helpers/path_explore.js';
import { fieldOfWalls } from './helpers/path_large.js';
import { planAll } from './helpers/path_plan.js';

for (const seed of [7, 30]) test(`settles on an answer among walls it learns by sight, field ${seed}`, () => {
    for (const on_wall of [false, true]) {
        const field = fieldOfWalls(seed, on_wall);
        const { status, plans, turns, steps } = explore(field, { most: 150 });
        const known = planAll(field.world, field.from, field.goal).status;
        assert.equal(status, known);
        if (on_wall) assert.equal(known, 'none');
        assert.ok(turns <= 20, `${turns} turns in ${plans} plans`);
        assert.ok(steps <= 700, `${steps} steps`);
    }
});
