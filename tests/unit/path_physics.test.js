import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JUMPS } from '../../src/body/path/plan.js';
import { BODY_HALF, jumpAlong } from './helpers/path_physics.js';

const EDGE = 0.5 + BODY_HALF; // the feet are off a block this far from its middle
const ON = EDGE - 0.05; // landing this far from the middle of a block holds, with a little to spare
const TICK = 0.29; // about what a sprinting player moves in a tick

/** Whether a jump lands wherever in its run the ticks fall, when made in the first one past `takeoff`. */
function lands({ distance, rise, run, slack = 1 }, takeoff) {
    const start = run ? -1 : -0.35;
    for (let phase = 0; phase <= TICK; phase += 0.01) {
        const landed = [true, false].some(sprint => {
            const jump = jumpAlong({ start: Math.min(start + phase, takeoff), takeoff, rise, sprint });
            // The game moves down before it moves sideways, so the feet must be over the block before the tick they land in.
            // Too far is no trouble: one holds back in the air
            return jump && jump.from <= EDGE && jump.touch >= distance - ON * slack;
        });
        if (!landed) return false;
    }
    return true;
}

/** How many of the places to jump from, a hundredth of a block apart, are sure to land. */
function sure(jump) {
    let count = 0;
    for (let takeoff = 0; takeoff <= EDGE; takeoff += 0.01) if (lands(jump, takeoff)) count++;
    return count;
}

test('every jump the planner offers can be made, wherever the ticks fall', () => {
    for (const jump of JUMPS.STRAIGHT_JUMPS) assert.ok(sure(jump) > 0, `${jump.distance} on, ${jump.rise} up`);
    for (const { at, rise } of JUMPS.SLANTED) {
        const distance = Math.hypot(...at);
        assert.ok(sure({ distance, rise, slack: distance / Math.max(...at) }) > 0, `${at}, ${rise} up`);
    }
});

test('a gap of four on the level is left out because it is too close to call', () => {
    assert.equal(sure({ distance: 5, rise: 0, run: true }), 0);
});
