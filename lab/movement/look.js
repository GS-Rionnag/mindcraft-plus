// How a run looks to somebody who watches it: how much the view turns and shakes, and how busy the fingers are. The planner
// was fast and jittered, and nothing in a time says so.

import { KEYS } from './physics.js';

const TICKS_A_SECOND = 20;
const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const SHAKE = 5; // ticks within which a turn the other way is a reversal
const BURST = 200; // degrees a second
const TURNING = 10; // degrees a second from which the view counts as turning, as people were measured
const DEEP = 3; // blocks one can fall without being hurt
const { forward, back, left, right, jump } = KEYS;
const WALK = forward | back | left | right;
const SUMS = ['ticks', 'blocks', 'degrees', 'turning', 'reversals', 'big_reversals', 'bursts', 'presses', 'jumps', 'walking', 'diagonal', 'falls', 'nods', 'tilt', 'turns', 'taken_back', 'small_back', 'longest', 'runs'];
const SECOND = 20, SMALL = 15; // ticks after which a turn the other way takes nothing back, and degrees
const APART = 2; // ticks of rest within one turn

/** @param {{x, y, z, yaw, pitch, keys, on_ground}[]} trace - one for each tick. @returns counts, which can be added up */
export function look(trace) {
    const sum = Object.fromEntries(SUMS.map(name => [name, 0]));
    const turns = { yaw: { way: 0, at: -100 }, pitch: { way: 0, at: -100 } };
    let fast = false, top = trace[0]?.y;
    for (let t = 1; t < trace.length; t++) {
        const now = trace[t], before = trace[t - 1], turn = wrap(now.yaw - before.yaw), tilt = (now.pitch ?? 0) - (before.pitch ?? 0);
        sum.ticks++;
        sum.blocks += Math.hypot(now.x - before.x, now.z - before.z);
        sum.degrees += Math.abs(turn);
        sum.tilt += Math.abs(tilt);
        if (Math.hypot(turn, tilt) * TICKS_A_SECOND > TURNING) sum.turning++;
        for (const [name, by, count] of [['yaw', turn, 'reversals'], ['pitch', tilt, 'nods']]) {
            if (Math.abs(by) < 0.01) continue;
            const last = turns[name], way = Math.sign(by);
            if (last.way && way !== last.way && t - last.at <= SHAKE) {
                sum[count]++;
                if (name === 'yaw' && Math.abs(by) >= 1) sum.big_reversals++;
            }
            turns[name] = { way, at: t };
        }
        const is_fast = Math.abs(turn) * TICKS_A_SECOND > BURST;
        if (is_fast && !fast) sum.bursts++;
        fast = is_fast;
        for (let down = now.keys & ~before.keys; down; down &= down - 1) sum.presses++;
        if (now.keys & ~before.keys & jump) sum.jumps++;
        if (now.keys & WALK) sum.walking++;
        if (now.keys & (forward | back) && now.keys & (left | right)) sum.diagonal++;
        if (now.on_ground) {
            if (!before.on_ground && top - now.y > DEEP) sum.falls++;
            top = now.y;
        } else top = Math.max(top, now.y);
    }
    return Object.assign(sum, turnsOf(trace));
}

/** The turns of the view one by one, as the owner's note asks for (heading-note.md): how many, and how many the next one takes back. */
function turnsOf(trace) {
    const list = [];
    let still = 0, longest = 0;
    for (let t = 1; t < trace.length; t++) {
        const by = wrap(trace[t].yaw - trace[t - 1].yaw), last = list.at(-1);
        still = Math.abs(by) * TICKS_A_SECOND > TURNING ? 0 : still + 1;
        longest = Math.max(longest, still);
        if (Math.abs(by) < 0.01) continue;
        if (last && Math.sign(by) === Math.sign(last.size) && t - last.end <= APART + 1) Object.assign(last, { size: last.size + by, end: t });
        else list.push({ size: by, start: t, end: t });
    }
    const back = list.filter((one, i) => i && Math.sign(one.size) !== Math.sign(list[i - 1].size) && one.start - list[i - 1].end <= SECOND);
    return { turns: list.length, taken_back: back.length, small_back: back.filter(one => Math.abs(one.size) < SMALL).length, longest, runs: 1 };
}

export function added(list) {
    return Object.fromEntries(SUMS.map(name => [name, list.reduce((all, one) => all + one[name], 0)]));
}

/** The counts as one can compare them: for 100 blocks, for a minute, or as a part of the time. */
export function rates(sum) {
    const by = (name) => sum[name] / sum.blocks * 100;
    return {
        reversals: by('reversals'), big_reversals: by('big_reversals'), bursts: by('bursts'), presses: by('presses'), jumps: by('jumps'), falls: by('falls'), nods: by('nods'), turns: by('turns'), taken_back: by('taken_back'), small_back: by('small_back'), still_seconds: sum.longest / sum.runs / TICKS_A_SECOND,
        degrees_a_minute: sum.degrees / sum.ticks * TICKS_A_SECOND * 60, turning: sum.turning / sum.ticks * 100, diagonal: sum.diagonal / Math.max(1, sum.walking) * 100,
    };
}

export const HEAD = 'reversals (>=1 deg)  bursts  presses  jumps  deg/min  turning  diagonal  nods  falls>3  turns  taken back (<15 deg)  longest still';
export function row(sum) {
    const one = rates(sum), text = (value, wide, after = 0) => value.toFixed(after).padStart(wide);
    return `${text(one.reversals, 9)} ${text(one.big_reversals, 9)} ${text(one.bursts, 7, 1)} ${text(one.presses, 8)} ${text(one.jumps, 6)} ${text(one.degrees_a_minute, 8)} ${text(one.turning, 7)}% ${text(one.diagonal, 8)}% ${text(one.nods, 5)} ${text(one.falls, 8, 2)} ${text(one.turns, 6)} ${text(one.taken_back, 11)} ${text(one.small_back, 9)} ${text(one.still_seconds, 10, 1)} s`;
}

/** Whether the view stays still on a straight line: how often it turns back by more than `least` degrees, and degrees between the furthest left and right. */
export function sway(run, least = 4) {
    let low = run[0].yaw, high = low, from = low, way = 0, back = 0;
    for (const { yaw } of run) {
        [low, high] = [Math.min(low, yaw), Math.max(high, yaw)];
        if (way ? (yaw - from) * way > 0 : Math.abs(yaw - from) > least) {
            way ||= Math.sign(yaw - from);
            from = yaw;
        } else if (way && Math.abs(yaw - from) > least) {
            back++;
            [way, from] = [-way, yaw];
        }
    }
    return { back, wide: high - low };
}
