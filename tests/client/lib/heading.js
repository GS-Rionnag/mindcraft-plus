// How a walk looks to somebody who watches it: people keep one direction, look ahead, and turn for a reason.

const TICKS = 20; // a second
const STILL = 0.5; // degrees in a tick, below which the view counts as still
const TURN = 1; // degrees, from which it is a turn
const SMALL = 15;
const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

/** @param {{x, y, z, yaw, pitch}[]} states - one a tick, from setting off to arriving. @returns counts, which can be added up */
export function heading(states) {
    const sum = { ticks: 0, blocks: 0, turns: 0, back: 0, back_small: 0, moving: 0, still: 0, pitches: [] };
    let turn = null, last = null, still = 0;
    const ended = () => {
        if (turn && Math.abs(turn.by) >= TURN) {
            sum.turns++;
            if (last && Math.sign(last.by) !== Math.sign(turn.by) && turn.from - last.to <= TICKS) {
                sum.back++;
                if (Math.min(Math.abs(last.by), Math.abs(turn.by)) < SMALL) sum.back_small++;
            }
            last = turn;
        }
        turn = null;
    };
    for (let i = 1; i < states.length; i++) {
        const now = states[i], before = states[i - 1], by = wrap(now.yaw - before.yaw), tilt = now.pitch - before.pitch;
        sum.ticks++;
        sum.blocks += Math.hypot(now.x - before.x, now.z - before.z);
        sum.pitches.push(Math.round(now.pitch));
        const moves = Math.hypot(by, tilt) > STILL;
        if (moves) sum.moving++;
        still = moves ? 0 : still + 1;
        sum.still = Math.max(sum.still, still);
        if (Math.abs(by) < 0.05) ended();
        else {
            if (turn && Math.sign(by) !== Math.sign(turn.by)) ended();
            turn ??= { from: i, by: 0 };
            turn.by += by;
            turn.to = i;
        }
    }
    ended();
    return sum;
}

export const added = (sums) => ({
    ...Object.fromEntries(['ticks', 'blocks', 'turns', 'back', 'back_small', 'moving'].map(name => [name, sums.reduce((all, one) => all + one[name], 0)])),
    still: Math.max(...sums.map(({ still }) => still)),
    pitches: sums.flatMap(({ pitches }) => pitches),
});

/** For 100 blocks, as parts of the time, and in degrees below the horizon. */
export function headingText({ ticks, blocks, turns, back, back_small, moving, still, pitches }) {
    const by = (count) => (count / blocks * 100).toFixed(1);
    const down = pitches.toSorted((a, b) => a - b);
    return `in 100 blocks ${by(turns)} turns, ${by(back)} taken back within a second (${by(back_small)} of them small). The view moves ${(moving / ticks * 100).toFixed(0)}% of the time, ` +
        `rests ${(still / TICKS).toFixed(1)} s at the longest, ${down[down.length >> 1]} degrees down in the middle, ${(down.filter(pitch => pitch > 20).length / ticks * 100).toFixed(0)}% of the time more than 20`;
}
