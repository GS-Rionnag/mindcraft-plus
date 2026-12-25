// How the game moves a player, as far as jumps need it: walking and jumping along one line. Written from the game's
// own numbers and apart from the planner, so that the planner's idea of what can be jumped is checked against it.

const GROUND_ACCELERATION = 0.1 * 0.98;
const AIR_ACCELERATION = 0.02 * 0.98;
const SPRINT = 1.3;
const GROUND_DRAG = 0.6 * 0.91;
const AIR_DRAG = 0.91;
export const BODY_HALF = 0.3;

/**
 * One jump forward along a line. The takeoff block's middle is at 0.
 * @param {Object} jump
 * @param {number} jump.start - where the player stands still before it runs or jumps.
 * @param {number} jump.takeoff - it jumps in the first tick at or past this. The same as start for a standing jump.
 * @param {number} jump.rise - height of the landing over the takeoff.
 * @param {boolean} [jump.sprint]
 * @param {number} [jump.ceiling] - free height over the takeoff's floor.
 * @returns {{at: number, from: number, touch: number}} where the middle of the body is when the feet come down to the
 *   landing's height, where it left the ground, and where the feet were last still above that height.
 */
export function jumpAlong({ start, takeoff, rise, sprint = true, ceiling = Infinity }) {
    let x = start, y = 0, vx = 0, vy = 0, from = null, highest = 0;
    const boost = sprint ? SPRINT : 1;
    for (let tick = 0; tick < 200; tick++) {
        const grounded = from === null;
        if (grounded && x >= takeoff - 1e-9) {
            from = x;
            vy = 0.42;
            if (sprint) vx += 0.2;
        }
        vx += (grounded ? GROUND_ACCELERATION : AIR_ACCELERATION) * boost;
        const before = { x, y };
        x += vx;
        if (from !== null) {
            y += vy;
            if (y + 1.8 > ceiling) {
                y = ceiling - 1.8;
                vy = 0;
            }
            vy = (vy - 0.08) * 0.98;
            highest = Math.max(highest, y);
            // the feet pass the landing's height during this tick. Sideways movement comes after the landing, so x counts
            if (y <= rise && before.y >= rise && vy < 0) return { at: x, from, touch: before.x };
            if (y < rise && vy < 0 && highest < rise) return null; // never got that high
        }
        vx *= grounded ? GROUND_DRAG : AIR_DRAG;
    }
    return null;
}
