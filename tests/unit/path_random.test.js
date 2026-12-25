import { test } from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import { Planning } from '../../src/body/path/plan.js';
import { explore } from './helpers/path_explore.js';
import { checkRandomWorlds, randomWorld } from './helpers/path_random.js';

// More of them: PATH_SEEDS=1001-3000 node --test tests/unit/path_random.test.js
const [first, last] = (process.env.PATH_SEEDS ?? '1-300').split('-').map(Number);

test(`every move in the random worlds ${first} to ${last} can be made and does no harm`, t => {
    const { problems, statuses, types } = checkRandomWorlds(first, last);
    t.diagnostic(`${JSON.stringify(statuses)} ${JSON.stringify(types)}`);
    assert.deepEqual(problems, []);
    for (const type of ['walk', 'step', 'drop', 'jump', 'swim', 'climb', 'door']) assert.ok(types[type], `no ${type} was tried`);
});

const EXPLORED = 8;

test('exploring random worlds by sight always ends, and gives up only where there is no way on', () => {
    let arrived = 0;
    for (let seed = 2 * first; seed < 2 * first + 2 * EXPLORED; seed += 2) {
        const { world, from, goal } = randomWorld(seed);
        world.enclose();
        const { status, here } = explore({ world, from, goal });
        if (status === 'found') arrived++;
        else assert.equal(status + new Planning(world, here, goal).advance().status, 'nonenone', `seed ${seed}, at ${JSON.stringify(here)}`);
    }
    assert.ok(arrived >= EXPLORED / 3, `${arrived} arrived`);
});
