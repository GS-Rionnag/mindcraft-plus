import { test } from 'node:test';
import assert from 'node:assert/strict';
import { go } from './helpers/travel.js';
import { SimWorld } from './helpers/sim_body.js';
import { voxelize } from '../challenges/lib/cell.js';
import { courses } from '../client/courses/round/index.js';
import { headMotion } from '../client/courses/lib/motion.js';
import { CalmPlanner } from '../../src/body/calm/calm_planner.js';
import { UnsteadyMouse } from '../../src/body/calm/hands.js';
import { LIMITS } from '../../src/body/calm/limits.js';
import { random } from '../../src/body/calm/luck.js';
import { AIR, Blocks, FULL } from '../../src/body/calm/physics.js';

// The owner sees a head that goes down and up again, and has asked more than once that it does not.
const nods = (trace) => headMotion(trace.flatMap(({ yaw, pitch }) => [yaw, pitch, 0])).nods;

for (const seed of [1, 2, 3]) test(`the usual walk does not nod in winding tunnel ${seed}`, async () => {
    const course = courses([seed]).find(({ family }) => family === 'tunnel_run'), { grid } = voxelize(course), { start: [x, y, z], goal: { reach } } = course;
    const world = new SimWorld(() => -1);
    for (const [key, block] of grid) {
        const [bx, by, bz] = key.split(',').map(Number);
        world.set(bx, by + 64, bz, block);
    }
    const { reason, trace } = await go(world, [reach[0], reach[1] + 64, reach[2]], { radius: 1, start: { x: x + 0.5, y: y + 64, z: z + 0.5, yaw: -90, pitch: 0 } });
    assert.equal(reason, null);
    assert.equal(nods(trace), 0);
});

test('nor where it sets off on open ground that it has not seen', async () => {
    const { reason, trace } = await go(new SimWorld(() => 63), [3, 64, 30], { start: { y: 64, yaw: 0 } });
    assert.equal(reason, null);
    assert.equal(nods(trace.slice(0, 60)), 0);
});

/** How often the calm planner's head turns back while it wants to see one place, and where it ends. */
function headAt(question, roof) {
    const blocks = new Blocks(21, 12, 21);
    blocks.fill(0, 0, 0, 20, 11, 20, AIR);
    blocks.fill(0, 0, 0, 20, 5, 20, FULL);
    if (roof) blocks.fill(0, 8, 0, 20, 8, 20, FULL);
    const planner = new CalmPlanner(blocks, { start: { x: 5.5, y: 6, z: 5.5, yaw: 0, pitch: 10 }, goal: { x: 5.5, y: 6, z: 18.5 } });
    planner.way.question = () => question;
    planner.way.ignore = () => {};
    let turns = 0, way = 0;
    for (let i = 0; i < 60; i++) {
        const now = Math.sign(planner._lookUpOrDown());
        if (now && way && now !== way) turns++;
        way = now || way;
    }
    return { turns, pitch: planner.nod.yaw };
}

test('the head of the calm walk comes to rest where the game shows its steps now a tick early and now late', () => {
    const blocks = new Blocks(21, 12, 40);
    blocks.fill(0, 0, 0, 20, 11, 39, AIR);
    blocks.fill(0, 0, 0, 20, 5, 39, FULL);
    for (const lag of [0, 1, 2]) for (const seed of [1, 2, 3, 4]) {
        const luck = random(seed), state = { x: 5.5, y: 6, z: 5.5, yaw: 0, pitch: 20 };
        const planner = new CalmPlanner(blocks, { start: { ...state }, goal: { x: 5.5, y: 6, z: 35.5 } }, { seed, mouse: new UnsteadyMouse(random(seed)) });
        planner.way.plan(planner.now, 1e5);
        const pitches = [];
        const told = Array(lag).fill(0);
        let waiting = 0;
        for (let t = 0; t < 300; t++) {
            planner._sense(t, { ...state });
            planner.did.push({ keys: 0, really: 0, mouse: 0, before: null });
            planner._nod(planner._lookUpOrDown());
            // what two steps move shows in one tick, and now and then a step is lost
            told.push(luck() < 0.05 ? 0 : planner.out.down * LIMITS.degrees_per_step);
            waiting += told.shift();
            if (luck() < 0.6) [state.pitch, waiting] = [state.pitch + waiting, 0];
            pitches.push(state.pitch);
        }
        const after = pitches.slice(60), moves = after.filter((pitch, i) => i && Math.abs(pitch - after[i - 1]) > 0.3).length;
        assert.ok(moves < 20, `${lag} ticks late the head moved in ${moves} of ${after.length} ticks`);
    }
});

test('the calm walk looks down at a place once, and does not swing about it', () => {
    for (const roof of [false, true]) for (const far of [1, 1.5, 2, 3]) {
        const { turns, pitch } = headAt({ x: 5.5, y: 5.5, z: 5.5 + far }, roof), at = Math.atan2(2.12, far) * 180 / Math.PI;
        assert.ok(turns <= 1, `${turns} turns, ${far} blocks away`);
        assert.ok(at - pitch <= 32, `it looks ${pitch.toFixed()} degrees down for a place at ${at.toFixed()}`);
    }
});
