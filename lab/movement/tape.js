// A tape is what the hands do, tick by tick: the keys that are down and the steps the mouse moves. Wishes become a tape
// only through `legal`, which keeps to what a human hand can do.

import { Fingers, Wrist } from '../../src/body/calm/hands.js';
import { LIMITS } from '../../src/body/calm/limits.js';

export { Fingers, Unsteady, UnsteadyMouse, Wrist } from '../../src/body/calm/hands.js';

/**
 * @param {Uint8Array} keys - wished for in each tick
 * @param {Float32Array} yaw - direction wished for in each tick
 */
export function legal(keys, yaw, start_yaw, length = keys.length, limits = LIMITS) {
    const fingers = new Fingers(limits), wrist = new Wrist(start_yaw, limits);
    const tape = { keys: new Uint8Array(length), mouse: new Int16Array(length) };
    for (let t = 0; t < length; t++) {
        tape.keys[t] = fingers.tick(keys[t]);
        tape.mouse[t] = wrist.tick(yaw[t]);
    }
    return tape;
}
