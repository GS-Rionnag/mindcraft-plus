// Following plans to the end, where one call is too short to plan the way

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planPath } from '../../src/body/path/plan.js';
import { checkMoves } from './helpers/path_check.js';
import { largeWorld, wallAcross, wideWall } from './helpers/path_large.js';
import { planAll } from './helpers/path_plan.js';

/**
 * Goes a few moves of each plan and plans again, as one does who learns on the way. A turn back is a move to a place it
 * has been before.
 */
function follow({ world, from, goal }, few) {
    const been = new Set([[from.x, from.y, from.z].map(Math.floor).join()]);
    let here = from, previous, turns = 0, steps = 0, calls = 0;
    for (let plans = 1; plans <= 200; plans++) {
        const plan = planAll(world, here, goal, { previous });
        calls += plan.calls;
        previous = plan.look;
        checkMoves(world, here, plan.moves);
        if (plan.status === 'none' || !plan.moves.length) return { status: plan.status, plans, turns, steps, calls };
        for (const { to } of plan.moves.slice(0, few)) {
            if (been.has(to.join())) turns++;
            been.add(to.join());
            steps++;
            here = { x: to[0] + 0.5, y: to[1], z: to[2] + 0.5 };
        }
        if (plan.moves.length <= few && plan.status === 'found') return { status: 'found', plans, turns, steps, calls };
    }
    return { status: 'endless', turns, steps, calls };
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

test('a call that runs out says so, and the next goes on where it was', () => {
    const { world, from, goal } = wideWall(90, 5);
    const first = planPath(world, from, goal, { max_nodes: 500 });
    assert.deepEqual([first.status, first.unfinished, first.moves.length], ['partial', true, 0]);
    let calls = 1, plan = first;
    for (; plan.unfinished; calls++) {
        const asked = world.asked;
        plan = planPath(world, from, goal, { max_nodes: 500, previous: plan.look });
        assert.ok(world.asked - asked < 8000, `${world.asked - asked} blocks in one call`);
    }
    assert.ok(calls > 3 && calls < 60, `${calls} calls`);
    assert.deepEqual(plan.moves, planAll(world, from, goal).moves, 'the same way in smaller pieces');
});

test('a search is not gone on with from another place or for another goal', () => {
    const { world, from, goal } = wideWall(90, 5);
    planPath(world, from, goal, { max_nodes: 500 });
    const near = { ...from, z: from.z - 3 };
    assert.equal(planPath(world, from, { ...near, radius: 0.4 }).status, 'found');
    planPath(world, from, goal, { max_nodes: 500 });
    const there = planAll(world, near, goal);
    assert.equal(there.status, 'found');
    checkMoves(world, near, there.moves);
});

test('planning to somebody who walks on comes to an end', () => {
    const { world, from, goal } = wideWall(90, 5);
    let plan, calls = 0;
    do plan = planPath(world, from, { ...goal, z: goal.z + 0.25 * calls++ }, { previous: plan?.look });
    while (plan.unfinished && calls < 100);
    assert.ok(plan.moves.length > 40, `${plan.status} after ${calls} calls`);
    checkMoves(world, from, plan.moves);
});
