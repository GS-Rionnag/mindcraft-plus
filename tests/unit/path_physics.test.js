import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JUMPS } from '../../src/body/path/plan.js';
import { BODY_HALF, jumpAlong } from './helpers/path_physics.js';

const LAST = 0.7; // where a person still dares to jump: the feet are off the block from 0.8
const ON = 0.5 + BODY_HALF - 0.1; // landing this far from the middle of a block still holds, with a little to spare
const TICK = 0.29; // about what a sprinting player moves in a tick, so a spot this wide is hit at any timing

/** How wide the part of the takeoff block is from which a jump lands. */
function window(distance, rise, start, slack = 1) {
    let from = null, to = null;
    for (let takeoff = 0; takeoff <= LAST; takeoff += 0.01) {
        const landed = [true, false].some(sprint => {
            const jump = jumpAlong({ start: Math.min(start, takeoff), takeoff, rise, sprint });
            // too far is no trouble: one holds back in the air
            return jump && jump.from <= 0.5 + BODY_HALF && jump.at >= distance - ON * slack;
        });
        if (!landed) continue;
        from ??= takeoff;
        to = takeoff;
    }
    return from === null ? 0 : to - from;
}

test('every jump the planner offers can be made with room to spare', () => {
    for (const { distance, rise, run } of JUMPS.STRAIGHT_JUMPS)
        assert.ok(window(distance, rise, run ? -1 : -0.35) >= TICK, `${distance} on, ${rise} up: ${window(distance, rise, run ? -1 : -0.35)}`);
    for (const { at, rise } of JUMPS.SLANTED) {
        const length = Math.hypot(...at);
        assert.ok(window(length, rise, -0.35, length / Math.max(...at)) >= TICK, `${at}, ${rise} up`);
    }
});

test('a gap of four on the level is left out because it is too close to call', () => {
    assert.ok(window(5, 0, -1) < TICK);
});
