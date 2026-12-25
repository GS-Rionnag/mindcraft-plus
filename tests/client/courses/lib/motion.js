// How the head moved during a run. The owner wants it to move only for a reason a person would have.

export const NOD = 15; // degrees up and down from which a person watching is bothered
export const ACTING = 1; // something was dug, placed, used or hit in this tick
export const BREAK = 2; // the player was moved or came back to life: what the view does here is not the bot's doing

const SMALL = 2; // degrees: a move back and forth of less is a hand that shakes, and not a look elsewhere

const radians = (degrees) => degrees * Math.PI / 180;
const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

/** Where the pitch turns round after NOD degrees or more: the indexes of these points, the first and last included. */
function turningPoints(pitches) {
    const points = [0];
    let far = 0; // the furthest since the last turning point
    let way = 0; // 1 down, -1 up, 0 not known yet
    let low = 0;
    let high = 0;
    for (let i = 1; i < pitches.length; i++) {
        if (way === 0) {
            if (pitches[i] < pitches[low]) low = i;
            if (pitches[i] > pitches[high]) high = i;
            if (pitches[i] - pitches[low] >= NOD) [way, points[0], far] = [1, low, i];
            else if (pitches[high] - pitches[i] >= NOD) [way, points[0], far] = [-1, high, i];
        } else if ((pitches[i] - pitches[far]) * way >= 0) {
            far = i;
        } else if ((pitches[far] - pitches[i]) * way >= NOD) {
            points.push(far);
            way = -way;
            far = i;
        }
    }
    if (way) points.push(far);
    return points;
}

/**
 * @param {number[]} samples - yaw, pitch and flags of every tick, one after the other. See DevDriver.java, op motion.
 * @returns {{turned: number, nods: number}} turned is how far the view moved in all, in degrees. nods is how often it went
 *   down and up again, or up and down, by NOD degrees or more, with nothing done where it turned round.
 */
export function headMotion(samples) {
    let turned = 0;
    let nods = 0;
    let part = [];
    const endPart = () => {
        const pitches = part.map(([, pitch]) => pitch);
        for (let i = 1; i < part.length; i++) {
            const [yaw, pitch] = part[i];
            const [last_yaw, last_pitch] = part[i - 1];
            // turning round while looking at one's feet hardly moves the view
            turned += Math.hypot(wrap(yaw - last_yaw) * Math.cos(radians((pitch + last_pitch) / 2)), pitch - last_pitch);
        }
        const points = turningPoints(pitches);
        // there and back is one nod, so the way back is not the beginning of the next
        for (let i = 1; i < points.length - 1; i += 2) {
            const there = (n) => Math.abs(pitches[n] - pitches[points[i]]) < NOD;
            let [from, to] = [points[i], points[i]];
            while (from > 0 && there(from - 1)) from--;
            while (to < part.length - 1 && there(to + 1)) to++;
            if (!part.slice(from, to + 1).some(([, , flags]) => flags & ACTING)) nods++;
        }
        part = [];
    };
    for (let i = 0; i + 2 < samples.length; i += 3) {
        if (samples[i + 2] & BREAK) endPart();
        part.push(samples.slice(i, i + 3));
    }
    if (part.length) endPart();
    return { turned: Math.round(turned), nods };
}

/**
 * How much the view shakes on the spot.
 * @param {number[]} frames - milliseconds, yaw and pitch of every frame, one after the other.
 * @returns {number} how often in a second the yaw or the pitch turned back, with less than SMALL degrees both before and after.
 */
export function jitter(frames) {
    const count = frames.length / 3;
    if (count < 2) return 0;
    let small = 0;
    for (const axis of [1, 2]) {
        let before = Infinity; // how far it went the other way, before the last time it turned back
        let going = 0; // how far it went since, with its sign
        for (let i = 1; i < count; i++) {
            const move = wrap(frames[3 * i + axis] - frames[3 * (i - 1) + axis]);
            if (move === 0) continue;
            if (move * going >= 0) {
                going += move;
                continue;
            }
            if (before < SMALL && Math.abs(going) < SMALL) small++;
            before = Math.abs(going);
            going = move;
        }
        if (before < SMALL && Math.abs(going) < SMALL) small++;
    }
    const seconds = (frames[3 * (count - 1)] - frames[0]) / 1000;
    return seconds > 0 ? Math.round(small / seconds * 10) / 10 : 0;
}
