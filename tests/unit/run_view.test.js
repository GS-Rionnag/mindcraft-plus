import test from 'node:test';
import assert from 'node:assert/strict';
import { runView } from '../../src/body/skills/run_view.js';

test('the eyes stay near the horizon while it runs, and go down only for a reason', () => {
    const hands = { run_view_up: 0, run_view_down: 10, run_view_slope: 22 };
    assert.deepEqual(runView(hands, false, false), [0, 10]);
    assert.deepEqual(runView(hands, false, true), [22, 32]);
    assert.deepEqual(runView(hands, false, true, false), [22, 24]);
    assert.ok(runView(hands, true, true)[0] < 0); // up a hill, along the slope
});
