import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { footFirst } from '../../src/body/works/gate.js';
import { HAND, IRON, made, plan } from './helpers/works_world.js';

const worker = new Worker(new URL('../../src/body/works/worker.js', import.meta.url));
after(() => worker.terminate());

const SIZE = [81, 20, 40], START = { x: 40.5, y: 6, z: 8.5 }, GOAL = { x: 40.5, y: 6, z: 28.5, radius: 0.6 };
/** A ridge across the way from x 40 - half to 40 + half, uneven and two thick. */
const ridge = (half, seen = () => true) => (x, y, z) => seen(x, y, z) ? y < 6 ? 'grass_block' : z >= 14 && z <= 15 && Math.abs(x - 40) <= half && y < 9 + Math.abs(x % 2) ? 'stone' : 'air' : null;

const open = (name, start = START, goal = GOAL) => footFirst(plan(made(SIZE, name), start, goal, HAND, { idle: true }), start, goal).open;

test('the gate stays shut on open ground, up a slope and at a short way round', () => {
    assert.equal(open(ridge(-1)), false);
    assert.equal(open(ridge(3)), false);
    assert.equal(open((x, y, z) => y < 6 + Math.max(0, Math.min(5, z - 14)) ? 'grass_block' : 'air', START, { ...GOAL, y: 11 }), false);
    assert.equal(open(ridge(30), START, { ...GOAL, z: 13.5 }), false);
});

test('the gate opens at a long way round, also one that is not on the straight line, and at none', () => {
    assert.equal(open(ridge(25)), true);
    assert.equal(open(ridge(40)), true);
    assert.equal(open(ridge(40, (x, y, z) => z < 15)), true);
    assert.equal(open((x, y, z) => y < (z < 14 ? 12 : 6) ? 'stone' : 'air', { ...START, y: 12 }), true);
});

/** Begins with a world and gives a function that asks and waits for the answers. */
function mind(name, { id, table = IRON, low = { x: 100, y: 50, z: -200 } }) {
    const blocks = made(SIZE, name), size = { width: SIZE[0], height: SIZE[1], length: SIZE[2] }, there = (at) => ({ ...at, x: at.x + low.x, y: at.y + low.y, z: at.z + low.z });
    worker.postMessage({ what: 'begin', id, box: { low, size, cells: blocks.cells, stuff: blocks.stuff }, goal: there(GOAL), table });
    let question = 0;
    return (struck) => new Promise(resolve => {
        const number = ++question;
        const answer = (message) => {
            if (message.id !== id || message.question !== number) return;
            worker.off('message', answer);
            resolve(message);
        };
        worker.on('message', answer);
        worker.postMessage({ what: 'ask', id, question: number, at: there(START), struck });
    });
}

test('it answers with jobs in the numbers of the world, and what walking round takes', async () => {
    const ask = mind(ridge(38), { id: 1 }), { open: opened, plan: { ticks, jobs }, round, ms } = await ask();
    assert.ok(opened && ms > 0);
    assert.equal(jobs.length, 1);
    assert.deepEqual([jobs[0].stand[1], jobs[0].stand[2], jobs[0].exit[2]], [56, -187, -184]);
    assert.ok(jobs[0].stand[0] > 100 && jobs[0].cells.length === 4);
    assert.ok(round === null || round > ticks + 30);
    const other = await ask(jobs);
    assert.notDeepEqual(other.plan.jobs[0].stand, jobs[0].stand);
});

test('what is seen later changes the plan, and a job at what somebody built is not thought of', async () => {
    const ask = mind(ridge(38), { id: 2 }), { plan: { jobs: [{ stand }] } } = await ask();
    worker.postMessage({ what: 'seen', types: [{ name: 'torch' }], cells: [0, stand[0], stand[1], stand[2]] });
    const { plan: { jobs } } = await ask();
    assert.ok(!jobs.length || Math.abs(jobs[0].stand[0] - stand[0]) > 5);
});

test('it goes by what was seen a moment ago', async () => {
    const ask = mind(ridge(-1), { id: 4 });
    assert.equal((await ask()).open, false);
    const cells = [];
    for (let x = 0; x < SIZE[0]; x++) for (let y = 6; y < 10; y++) for (const z of [14, 15]) if (y < 9 + x % 2) cells.push(0, 100 + x, 50 + y, z - 200);
    worker.postMessage({ what: 'seen', types: [{ name: 'stone', top: 1 }], cells });
    const { open: opened, plan: { jobs } } = await ask();
    assert.ok(opened && jobs.length === 1);
});

test('with an open way it says so and looks for nothing to dig', async () => {
    const { open: opened, plan: none } = await mind(ridge(-1), { id: 3 })();
    assert.equal(opened, false);
    assert.equal(none, null);
});
