// Following plans to the end, where one call is too short to plan the way

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Planning } from '../../src/body/path/plan.js';
import { checkMoves } from './helpers/path_check.js';
import { largeWorld, wallAcross, wideWall } from './helpers/path_large.js';
import { planAll } from './helpers/path_plan.js';

/**
 * Goes a few moves of each plan and plans again, as one does who learns on the way. A turn back is a move to a place it
 * has been before.
 */
function follow({ world, from, goal }, few) {
    const been = new Set([[from.x, from.y, from.z].map(Math.floor).join()]);
    let here = from, previous, turns = 0, steps = 0;
    for (let plans = 1; plans <= 200; plans++) {
        const plan = planAll(world, here, goal, { previous });
        previous = plan.look;
        checkMoves(world, here, plan.moves);
        if (plan.status === 'none' || !plan.moves.length) return { status: plan.status, plans, turns, steps };
        for (const { to } of plan.moves.slice(0, few)) {
            if (been.has(to.join())) turns++;
            been.add(to.join());
            steps++;
            here = { x: to[0] + 0.5, y: to[1], z: to[2] + 0.5 };
        }
        if (plan.moves.length <= few && plan.status === 'found') return { status: 'found', plans, turns, steps };
    }
    return { status: 'endless', turns, steps };
}

for (const wide of [60, 80, 90]) test(`goes round a known wall ${wide} wide`, () => {
    for (const before of [5, 20]) for (const few of [10, Infinity]) {
        const { status, turns, steps } = follow(wideWall(wide, before), few);
        assert.equal(status, 'found', `${before} before it`);
        assert.equal(turns, 0, `${before} before it`);
        assert.ok(steps <= wide + 30, `${steps} steps`);
    }
});

test('follows its plans through a large maze and over large hills without turning back', () => {
    const maze = follow(wallAcross(), 60);
    assert.equal(maze.status, 'found');
    assert.equal(maze.turns, 0);
    const { world, ground } = largeWorld(1);
    const spot = (x, z) => ({ x: x + 0.5, y: ground(x, z) + 1, z: z + 0.5 });
    const hills = follow({ world, from: spot(2, 2), goal: { ...spot(97, 97), radius: 1 } }, 15);
    assert.equal(hills.status, 'found');
    assert.equal(hills.turns, 0);
});

// ---- one search over several calls ----

test('a search over many short calls finds the same way as one long call', () => {
    const { world, from, goal } = wideWall(90, 5);
    const planning = new Planning(world, from, goal);
    let calls = 0, plan = null;
    while (!plan) {
        const asked = world.asked;
        plan = planning.advance({ max_nodes: 500 });
        assert.ok(world.asked - asked < 8000, `${world.asked - asked} blocks in one call`);
        calls++;
    }
    assert.ok(calls > 3 && calls < 60, `${calls} calls`);
    assert.deepEqual(plan, planAll(world, from, goal));
});

test('nothing is kept between plans: a new one sees what changed', () => {
    const { world, from, goal } = wideWall(90, 5);
    assert.equal(new Planning(world, from, goal).advance({ max_nodes: 500 }), null);
    const [x, y, z] = planAll(world, from, goal).moves.at(-5).to;
    world.set(x, y - 1, z, 'lava');
    const { status, moves } = planAll(world, from, goal);
    assert.equal(status, 'found');
    assert.ok(moves.every(({ to }) => to.join() !== [x, y, z].join()));
    checkMoves(world, from, moves);
});
