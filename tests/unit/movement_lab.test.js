import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLAN, tryPlanner } from '../../lab/movement/corners.js';
import { FLOOR, build } from '../../lab/movement/courses.js';
import { learn, random } from '../../lab/movement/learn.js';
import { LIMITS } from '../../lab/movement/limits.js';
import { Blocks, FULL, KEYS, Player } from '../../lab/movement/physics.js';
import { Fingers, Wrist } from '../../lab/movement/tape.js';
import { Way } from '../../lab/movement/way.js';

const RUN = KEYS.forward | KEYS.sprint;

/** Runs down a long corridor. */
function run(ceiling, keys, ticks = 200) {
    const blocks = new Blocks(3, 14, 400);
    blocks.fill(0, 0, 0, 2, 0, 399, FULL);
    if (ceiling) blocks.fill(0, 1 + ceiling, 0, 2, 1 + ceiling, 399, FULL);
    const player = new Player(blocks, { x: 1.5, y: 1, z: 1 }), jumps = [];
    let highest = 0, speed = 0;
    for (let t = 0; t < ticks; t++) {
        const { z } = player;
        player.tick(keys(t));
        speed = player.z - z;
        highest = Math.max(highest, player.y - 1);
        if (player.jumped) jumps.push(t);
    }
    return { speed, highest, jumps };
}

test('the simulator sprints and jumps by the known numbers of the game', () => {
    assert.ok(Math.abs(run(0, () => RUN).speed * 20 - 5.612) < 0.001);
    assert.ok(Math.abs(run(0, () => KEYS.forward).speed * 20 - 4.317) < 0.001);
    assert.ok(Math.abs(run(0, t => t === 0 ? KEYS.jump : 0).highest - 1.2522) < 0.0001);
});

test('under a low ceiling a jump key that stays down waits ten ticks, and one that is let go does not', () => {
    assert.equal(run(2, () => RUN | KEYS.jump).jumps[1], 10);
    assert.equal(run(2, t => t % 3 < 2 ? RUN | KEYS.jump : RUN).jumps[1], 3);
});

test('no wish makes the hands do more than hands can', () => {
    const chance = random(5), fingers = new Fingers(), wrist = new Wrist(0);
    let before = 0, speed = 0;
    const since = {}, presses = [];
    for (let t = 0; t < 3000; t++) {
        const now = fingers.tick(Math.floor(chance() * 128));
        for (const bit of Object.values(KEYS)) {
            if ((now & bit) === (before & bit)) continue;
            if (before & bit) assert.ok(t - since[bit] >= LIMITS.min_press_ticks);
            else presses.push([t, bit]);
            since[bit] = t;
        }
        assert.ok(presses.filter(([at, bit]) => at > t - 20 && bit === KEYS.jump).length <= LIMITS.max_presses_per_second);
        assert.ok(presses.filter(([at]) => at > t - 20).length <= LIMITS.max_all_presses_per_second);
        before = now;
        const turned = wrist.tick((chance() - 0.5) * 400) * LIMITS.degrees_per_step;
        assert.ok(Math.abs(turned) <= LIMITS.max_turn_speed / 20 + LIMITS.degrees_per_step);
        assert.ok(Math.abs(turned - speed) <= LIMITS.max_turn_acceleration / 400 + 2 * LIMITS.degrees_per_step);
        speed = turned;
    }
});

test('the way through a zigzag goes round its corners', () => {
    const course = build('zigzag'), way = new Way(course), { x, z } = course.start;
    const straight = Math.hypot(course.goal.x1 - x, course.goal.z1 - z);
    assert.ok(way.left(course.start) > straight);
    assert.ok(way.left(course.start) < 5 * 6 + 2);
    assert.equal(course.blocks.get(Math.floor(x), FLOOR, Math.floor(z)), 0);
});

test('the learner is the same for the same seed and gets better with more tries', () => {
    const course = build('open_b');
    const [a, b, more] = [500, 500, 4000].map(tries => learn(course, { seed: 3, tries }).best.result.score);
    assert.equal(a, b);
    assert.ok(more < a);
});

test('the learner that plans on the way finds a low ceiling useful by itself', () => {
    const course = build('low_short'), way = new Way(course);
    let hits = 0;
    const settings = { ...PLAN, tries: 60 };
    const free = tryPlanner(course, way, { seed: 1, settings }, player => { hits += player.hit_ceiling; });
    const no_jump = tryPlanner(course, way, { seed: 1, settings, allowed: 127 & ~KEYS.jump });
    assert.ok(free.arrived && no_jump.arrived);
    assert.ok(hits >= 5, `${hits} bumps`);
    assert.ok(free.ticks < 0.8 * no_jump.ticks);
});
