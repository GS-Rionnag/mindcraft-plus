// Plays a tape or a rule on a course in the simulator, and times it.

import { FLOOR } from './courses.js';
import { LIMITS } from './limits.js';
import { arrival, newPlayer } from '../../src/body/calm/planner.js';

export { arrival, newPlayer };

const HURT = 40; // ticks a lost half heart counts for. Large: arriving hurt is no way to be fast

/**
 * @param {(t: number, player: Player) => {keys: number, mouse: number}} act - what the hands do in tick t. It may return the
 *   same object each time
 * @param {(player: Player, t: number) => void} [each] - called after every tick
 * @returns {{arrived: boolean, ticks: number, damage: number, fell: boolean, score: number}} ticks with the fraction of the
 *   last one; score is lower for better
 */
export function play(course, way, length, act, each) {
    const player = newPlayer(course);
    let fell = false;
    for (let t = 0; t < length; t++) {
        const { x, z } = player;
        const { keys, mouse } = act(t, player);
        player.tick(keys, mouse * LIMITS.degrees_per_step);
        each?.(player, t);
        const part = arrival(course.goal, x, z, player);
        // in the air counts too, as long as it is not on the way down into a hole
        if (part >= 0 && player.y > FLOOR - 0.01) {
            const ticks = t + part;
            return { arrived: true, ticks, damage: player.damage, fell, score: ticks + HURT * player.damage };
        }
        if (player.y < FLOOR - 1.5) {
            fell = true;
            break;
        }
    }
    // the only thing it is told besides the time: how far it still was. A fall counts from where it began to matter
    return { arrived: false, ticks: length, damage: player.damage, fell, score: length + 10 * way.left(player) + (fell ? 20 : 0) + HURT * player.damage };
}

export function playTape(course, way, tape, each) {
    const now = { keys: 0, mouse: 0 };
    return play(course, way, tape.keys.length, t => {
        now.keys = tape.keys[t];
        now.mouse = tape.mouse[t];
        return now;
    }, each);
}
