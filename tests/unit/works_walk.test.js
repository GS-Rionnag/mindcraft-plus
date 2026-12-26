import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { SimWorld } from './helpers/sim_body.js';
import { ALL, BEHIND, arrived, going, ready, ridge } from './helpers/works_walks.js';

before(ready);

test('it opens a ridge that it knows from both sides, with one press of the button, and goes through', async () => {
    const run = await going(ridge(), BEHIND, { knows: ALL });
    arrived(run);
    assert.equal(run.jobs.length, 1, JSON.stringify([run.jobs, run.thoughts]));
    assert.equal(run.jobs[0].end, 'done');
    assert.equal(run.body.broken.length, 4);
    assert.equal(run.body.presses, 1);
    assert.deepEqual(run.result.dug.map(({ at, name }) => [...at, name].join()), run.body.broken);
    assert.deepEqual(run.body.keys, []);
});

test('it cuts a step into a wide bank whose top it has not seen', async () => {
    const run = await going(new SimWorld((x, z) => z >= 8 ? 65 : 63), { x: 0.5, y: 66, z: 18.5 });
    arrived(run, { x: 0.5, y: 66, z: 18.5 });
    assert.deepEqual(run.jobs.map(({ kind, end }) => [kind, end]), [['cut', 'done']]);
    assert.equal(run.body.broken.length, 1);
});
