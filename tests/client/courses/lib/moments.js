// Finds what is worth looking at in the runs of a course, so that nobody has to look at whole recordings.
//
// It sees what happened and not why. That a key was let go "without need" is a guess from how soon it was pressed again.

import { ACTING, BREAK } from './motion.js';
import { turnBetween } from './limits.js';
import { KEY, STATE, TICK_S, keysText } from './ticks.js';

const STANDING = 0.02; // blocks in a tick
const STOP = 8; // ticks
const LATE_START = 12;
const BACK_WITHIN = 15; // seconds, in a whole day. To come home is not to turn back
const LET_GO = 10; // ticks at most until the key is pressed again
const PRESSED = 3; // ticks at least before and after
const DEEP = 4; // blocks, from which a fall hurts
const JUMPS_SOON = 5;
const SAME_PLACE = 0.6;
const WAY_BACK = 3; // blocks walked between two times at the same place
const TURN = 10; // degrees
const TURNING = 0.7; // degrees in a tick, from which the view moves
const HALT = 10; // ticks at most between two parts of a turn
const STRETCHES = 8; // that the way is cut into, to see where time was lost
const LOST = 0.3; // seconds
const OFF_THE_WAY = 4; // blocks
const NEAR = 1.6; // blocks: what lies nearer to each other in two runs is the same moment

const fmt = (value, digits = 1) => Number(value).toFixed(digits);
const seconds = (count) => Math.round(count * TICK_S * 100) / 100;
const moved = (a, b) => Math.hypot(...a.at.map((value, axis) => b.at[axis] - value));

/** What the moments of each kind are called, and how much they matter: for each time, and for each second that they take. */
export const KINDS = {
    died: { name: 'died', each: 20, second: 0 },
    hurt: { name: 'hurt', each: 10, second: 0 },
    near_fall: { name: 'near fall', each: 5, second: 0 },
    back: { name: 'turned back', each: 2, second: 2 },
    stop: { name: 'stop', each: 1, second: 2 },
    slow_start: { name: 'slow start', each: 0, second: 2 },
    lost: { name: 'time lost', each: 0, second: 2 },
    let_go: { name: 'key let go', each: 1, second: 1 },
    head: { name: 'jerk of the head', each: 2, second: 0 },
};

/** While a question to the model is open, or a screen, a player stands still for a reason that can be seen. */
const busy = ({ waits, state }) => !!waits || !!(state & STATE.screen);

/** From tick to tick for as long as test holds: [[first, last], ...]. */
function stretches(count, test) {
    const found = [];
    for (let i = 0; i < count; i++) {
        if (!test(i)) continue;
        if (found.at(-1)?.[1] === i - 1) found.at(-1)[1] = i;
        else found.push([i, i]);
    }
    return found;
}

function stops(ticks) {
    const first = ticks.findIndex((tick, i) => i && moved(ticks[i - 1], tick) > STANDING || tick.flags & ACTING || busy(tick));
    const found = first >= LATE_START ? [{ kind: 'slow_start', from: 0, to: first, what: `did nothing for the first ${seconds(first)} s` }] : [];
    for (const [from, to] of stretches(ticks.length, i => i > first && first >= 0 && moved(ticks[i - 1], ticks[i]) <= STANDING && !(ticks[i].flags & (ACTING | BREAK)) && !busy(ticks[i]))) {
        if (to - from + 1 >= STOP) found.push({ kind: 'stop', from, to, what: `stood still for ${seconds(to - from + 1)} s with nothing dug or used` });
    }
    return found;
}

function letGo(ticks) {
    const found = [];
    for (const name of ['W', 'attack']) {
        const down = stretches(ticks.length, i => !!(ticks[i].keys & KEY[name]));
        for (let i = 1; i < down.length; i++) {
            const [from, to] = [down[i - 1][1] + 1, down[i][0] - 1];
            if (to - from + 1 > LET_GO || down[i - 1][1] - down[i - 1][0] + 1 < PRESSED || down[i][1] - down[i][0] + 1 < PRESSED) continue;
            if (ticks.slice(from, to + 1).some(tick => busy(tick) || tick.flags & BREAK)) continue;
            // the feet may stand while the hands work
            if (name === 'W' && ticks.slice(from, to + 1).some(({ flags }) => flags & ACTING)) continue;
            found.push({ kind: 'let_go', from, to, detail: name, what: `let go of ${name} for ${seconds(to - from + 1)} s and pressed it again` });
        }
    }
    return found;
}

function nearFalls(ticks) {
    const hangs = (i) => ticks[i].ground && ticks[i].drop >= DEEP && !(ticks[i].keys & KEY.sneak)
        // the last step before a jump is meant to be at the edge
        && !ticks.slice(i, i + JUMPS_SOON).some(({ keys }) => keys & KEY.jump);
    return stretches(ticks.length, hangs).map(([from, to]) => ({ kind: 'near_fall', from, to,
        what: `stood with the middle of the feet over a drop of ${ticks[from].drop >= 9 ? '9 or more blocks, or over lava' : `${ticks[from].drop} blocks`}` }));
}

function harm(ticks) {
    const found = [];
    for (let i = 1; i < ticks.length; i++) {
        if (ticks[i].flags & BREAK && ticks[i - 1].flags & BREAK) continue; // still dead
        if (ticks[i].flags & BREAK) found.push({ kind: 'died', from: i - 1, to: i, what: 'died, or was put somewhere else' });
        else if (ticks[i].health < ticks[i - 1].health) found.push({ kind: 'hurt', from: i, to: i, what: `lost ${fmt(ticks[i - 1].health - ticks[i].health)} health, ${fmt(ticks[i].health)} left` });
    }
    return found;
}

function turningBack(ticks, tasks) {
    const found = [];
    const walked = [0];
    for (let i = 1; i < ticks.length; i++) walked.push(walked[i - 1] + (ticks[i].flags & BREAK ? 0 : moved(ticks[i - 1], ticks[i])));
    let since = 0;
    for (let i = 1; i < ticks.length; i++) {
        if (ticks[i].flags & BREAK || tasks?.has(i)) since = i;
        if (tasks) while ((i - since) * TICK_S > BACK_WITHIN) since++;
        for (let j = since; walked[i] - walked[j] >= WAY_BACK; j++) {
            if (moved(ticks[j], ticks[i]) > SAME_PLACE) continue;
            // the furthest point is where it turned round
            let far = j;
            for (let k = j; k <= i; k++) if (moved(ticks[j], ticks[k]) > moved(ticks[j], ticks[far])) far = k;
            found.push({ kind: 'back', from: j, to: i, middle: far, what: `went ${fmt(moved(ticks[j], ticks[far]))} blocks and came back to the same place, ${seconds(i - j)} s in all` });
            since = i;
            break;
        }
    }
    return found;
}

/** Turns with a halt in them, and turns that are taken back at once. */
function headJerks(ticks) {
    const turn = ticks.map((tick, i) => i && !(tick.flags & BREAK) ? turnBetween(ticks[i - 1], tick) : [0, 0]);
    const parts = stretches(ticks.length, i => Math.hypot(...turn[i]) > TURNING).map(([from, to]) => {
        const sum = [0, 1].map(axis => turn.slice(from, to + 1).reduce((all, one) => all + one[axis], 0));
        return { from, to, sum, size: Math.hypot(...sum) };
    }).filter(({ size }) => size >= TURN);
    const found = [];
    for (let i = 1; i < parts.length; i++) {
        const [a, b] = [parts[i - 1], parts[i]];
        const halt = b.from - a.to - 1;
        if (halt > HALT || ticks.slice(a.to, b.from + 1).some(({ flags }) => flags & ACTING)) continue;
        const along = (a.sum[0] * b.sum[0] + a.sum[1] * b.sum[1]) / (a.size * b.size);
        if (Math.abs(along) < 0.7) continue;
        found.push({ kind: 'head', from: a.from, to: b.to, detail: along > 0 ? 'steps' : 'back', what: along > 0
            ? `turned in steps: ${fmt(a.size, 0)}°, a halt of ${seconds(halt)} s, ${fmt(b.size, 0)}° more`
            : `looked ${fmt(a.size, 0)}° away and ${fmt(b.size, 0)}° back at once` });
    }
    return found;
}

/**
 * All moments of one run, by when they were.
 * @param {Object[]} [events] - of a recording of many tasks. Then turning back counts only within one, and only soon.
 */
export function findMoments(ticks, events) {
    const tasks = events && new Set(events.filter(({ kind }) => kind === 'task').map(({ n }) => n));
    if (!ticks.length) return [];
    return [...stops(ticks), ...letGo(ticks), ...nearFalls(ticks), ...harm(ticks), ...turningBack(ticks, tasks), ...headJerks(ticks)].sort((a, b) => a.from - b.from);
}

/**
 * Where a run took longer than the best one, on the same stretch of the way.
 * @returns moments, those of the most time first.
 */
export function timeLost(ticks, best) {
    const way = [0];
    for (let i = 1; i < best.length; i++) way.push(way[i - 1] + moved(best[i - 1], best[i]));
    if (ticks === best || !(way.at(-1) >= STRETCHES)) return [];
    // when each passed the ends of the stretches: the first tick after the last end that is nearest to it
    const found = [];
    let [last_best, last] = [0, 0];
    for (let part = 1; part <= STRETCHES; part++) {
        const end = way.findIndex(length => length >= way.at(-1) * part / STRETCHES - 1e-6);
        let nearest = -1;
        for (let i = last; i < ticks.length; i++) {
            const off = moved(ticks[i], best[end]);
            if (off <= OFF_THE_WAY && (nearest < 0 || off < moved(ticks[nearest], best[end]) - 0.05)) nearest = i;
            // it has passed it, and what comes near later is another time round
            if (nearest >= 0 && off > OFF_THE_WAY) break;
        }
        if (nearest < 0) break; // it went another way, or no further
        const more = seconds(nearest - last - (end - last_best));
        if (more >= LOST) found.push({ kind: 'lost', from: last, to: nearest, lost: more,
            what: `took ${fmt(seconds(nearest - last), 2)} s for a stretch that the best run did in ${fmt(seconds(end - last_best), 2)} s` });
        [last_best, last] = [end, nearest];
    }
    return found.sort((a, b) => b.lost - a.lost);
}

const middleOf = (moment) => moment.middle ?? (['hurt', 'died', 'back'].includes(moment.kind) ? moment.to : moment.from);

/** Which keys were down, one after the other, from half a second before to half a second after. */
export function keysAround(ticks, { from, to }) {
    const parts = [];
    for (const { keys } of ticks.slice(Math.max(0, from - 10), to + 11)) {
        const text = keysText(keys);
        if (parts.at(-1)?.text === text) parts.at(-1).ticks++;
        else parts.push({ text, ticks: 1 });
    }
    const shown = parts.length > 9 ? [...parts.slice(0, 4), { text: `... ${parts.length - 8} changes ...`, ticks: 0 }, ...parts.slice(-4)] : parts;
    return shown.map(({ text, ticks }) => ticks ? `${text} ${fmt(seconds(ticks), 2)} s` : text).join(', ');
}

/** The state in one line. */
export function stateText(ticks, moment) {
    const i = middleOf(moment);
    const { at, yaw, pitch, health, ground, drop } = ticks[i];
    const speed = i ? moved(ticks[i - 1], ticks[i]) / TICK_S : 0;
    return `at ${at.map(value => fmt(value)).join(' ')}, ${fmt(speed)} blocks a second, looking ${fmt((yaw % 360 + 360) % 360, 0)}° and ${fmt(Math.abs(pitch), 0)}° ${pitch < 0 ? 'up' : 'down'}, ` +
        `health ${fmt(health, 0)}, ${ground ? 'on the ground' : 'in the air'}${drop >= DEEP ? `, ${drop} blocks of nothing below` : ''}`;
}

/**
 * Puts what happened at the same place in several runs together.
 * @param {Array<{ticks, moments, repeat}>} runs - of one candidate on one course.
 * @returns {Array<{kind, runs, times, moment, run, weight}>} what matters most first. moment and run are the example to show.
 */
export function groupMoments(runs) {
    const groups = [];
    for (const run of runs) for (const moment of run.moments) {
        const { at } = run.ticks[middleOf(moment)];
        const cost = KINDS[moment.kind].each + KINDS[moment.kind].second * (moment.lost ?? seconds(moment.to - moment.from + 1));
        let group = groups.find(({ kind, detail, place }) => kind === moment.kind && detail === moment.detail && Math.hypot(...place.map((value, axis) => value - at[axis])) <= NEAR);
        if (!group) groups.push(group = { kind: moment.kind, detail: moment.detail, place: at, seen: new Set(), times: 0, weight: 0, worst: -1 });
        group.seen.add(run.repeat);
        group.times++;
        group.weight += cost / runs.length;
        if (cost > group.worst) Object.assign(group, { worst: cost, moment, run });
    }
    return groups.map(({ seen, ...group }) => ({ ...group, runs: seen.size })).sort((a, b) => b.weight - a.weight);
}

/** How often each kind of oddity that can be seen from outside was in a run. */
export function countOdd(moments) {
    const count = (kind) => moments.filter(moment => moment.kind === kind).length;
    return { stops: count('stop'), backs: count('back'), let_go: count('let_go'), near_falls: count('near_fall'), jerks: count('head') };
}

/** The ticks of the world that pictures are wanted of. */
export const picturesOf = (ticks, moment) => [-10, 0, 10].map(off => {
    const i = Math.max(0, Math.min(ticks.length - 1, (off > 0 ? moment.to : middleOf(moment)) + off));
    return ticks[i].tick;
});
