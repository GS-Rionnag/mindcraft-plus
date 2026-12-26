// The numbers behind a run: how fast it was and what it lost speed to, what its blows did, and what its hands did between
// blocks. For whoever trains the bot, and for the page. The time to the goal stays what decides (judge.js). These numbers explain it,
// and a candidate is never better for having better ones: it would learn to hop for the sake of speed.
//
// numbersOf works on the ticks of one run (ticks.js), tableOf and say on what it gave for one run or several. Nothing here needs node.
//
// Every tick is compared with the best that a person could do on such ground, and what is missing goes to exactly one cause.
// So the causes of one run add up to its time, less the time the same way takes at the best speed.
// It sees what happened and not why: a cause is a guess from the keys and what the body did just before.

import { ACTING, BREAK } from './motion.js';
import { turnBetween } from './limits.js';
import { KEY, STATE, TICK_S, keysText } from './ticks.js';
import { steadiness } from './view.js';

// blocks a second, computed from the rules of the game (26.1.2), and the same as in the Minecraft Wiki where that has them.
// Not measured in a running game
const WALK = 4.32;
const RUN = 5.61;
const SWIM = 5.61;
const WADE = 2.2;
const CLIMB = 2.35;
const CLIMB_DOWN = 3;
const SLOW_GROUND = 3.26; // soul sand, honey
// sprint-jumping with the key tapped on every landing, under a ceiling up to so many blocks above the ground
const JUMPING = [[1.9, 11.03], [2.1, 9.73], [2.6, 8.17], [2.9, 7.51], [3.1, 7.24], [Infinity, 7.13]];
const JUMPING_ON_ICE = [[1.9, 25.6], [2.1, 19.3], [Infinity, 9.24]];
const ICE = 0.9; // slipperiness from which it counts as ice
const HUNGRY = 6; // food at which nobody can sprint

const STANDING = 0.02; // blocks in a tick
const NEAR_BEST = 0.9; // of the best speed
const JUMP_TICKS = 12; // of a jump in the open: speed goes up and down within one, so it is averaged over so many
const PEAK_TICKS = 5;
const BEFORE_PEAK = 40; // ticks that are looked at for how it got so fast
const JUST = 3; // ticks
const DROP = 0.8; // of the speed of a moment ago, below which something slowed it
const TURN = 25; // degrees
const MOST_AFTER = 40; // ticks that it can take to get back up to speed
const AFTER_LANDING = 10;
const RHYTHM = 6; // ticks on the ground at most, between two jumps of a row
const THROWN = 10; // ticks after a blow
const FALLING = 0.3; // blocks in a tick

const REACH = 3; // blocks from the eye to the body
const CLOSE = 4;
const CHARGED = 0.9;
const NEXT_BLOCK = 5; // ticks the game itself waits after a block
const OTHER_WORK = 40; // ticks from which it did something else between two blocks
const TURNING = 0.7; // degrees in a tick

/** What time goes to. work: it is not lost as such, and the numbers for digging or fighting say more. */
export const CAUSES = {
    start: 'it does nothing at first',
    stand: 'it stands still with no key down',
    stand_landing: 'it stands still after a landing',
    blocked: 'it pushes against something and gets nowhere',
    bump: 'it runs into something',
    step: 'a step up stops it',
    turn: 'a turn slows it',
    let_go: 'it lets go of W',
    thrown: 'a blow or a shot throws it out of its way',
    landing: 'it lands and does not jump again',
    rhythm: 'its jumps do not follow each other at the best moment',
    run: 'it runs without jumping',
    walk: 'it walks and does not sprint',
    sneak: 'it sneaks',
    air: 'it falls, or jumps on the spot',
    water: 'it swims or wades slower than one can',
    climb: 'it climbs slower than one can',
    screen: 'a screen is open',
    use: 'it uses or places something',
    fight: 'it is slow or stands beside a foe',
    dig: 'it digs',
    unseen: 'it slows down, and the recording does not show why',
};
const WORK = new Set(['dig', 'use', 'fight', 'screen']);

const fmt = (value, digits = 1) => Number(value).toFixed(digits);
const seconds = (ticks) => Math.round(ticks * TICK_S * 100) / 100;
const sum = (list) => list.reduce((all, value) => all + value, 0);
const mean = (list) => list.length ? sum(list) / list.length : null;
const has = (tick, state) => !!((tick.state ?? 0) & state);
const down = (tick, key) => !!(tick.keys & KEY[key]);
const flat = (a, b) => Math.hypot(b.at[0] - a.at[0], b.at[2] - a.at[2]);
const place = (at) => at.map(value => fmt(value)).join(' ');
const within = (table, room) => table.find(([to]) => room <= to)[1];

/** The best speed in each tick, and what kind of way it is. The ground counts until the next landing, as a jump goes with it. */
function chances(ticks) {
    let [y, friction, slowness] = [ticks[0].at[1], 0.6, 1];
    return ticks.map(tick => {
        if (tick.ground) [y, friction, slowness] = [tick.at[1], tick.friction ?? 0.6, tick.slowness ?? 1];
        const room = tick.free >= 0 ? Math.round((tick.at[1] + tick.free - y) * 100) / 100 : Infinity;
        if (has(tick, STATE.climbing) && !tick.ground) return { way: 'ladder', best: CLIMB, room };
        if (has(tick, STATE.water)) return tick.ground ? { way: 'shallow water', best: WADE, room } : { way: 'water', best: SWIM, room };
        if (tick.food !== undefined && tick.food <= HUNGRY) return { way: 'hungry', best: WALK, room };
        if (slowness < 1) return { way: 'slow ground', best: SLOW_GROUND, room };
        if (friction >= ICE) return { way: 'ice', best: within(JUMPING_ON_ICE, room), room };
        return { way: room <= 3.1 ? 'low ceiling' : 'open', best: within(JUMPING, room), room };
    });
}

/** For each tick on the ground, how long it stood there before and whether a jump ended it. */
function landings(ticks) {
    const found = Array(ticks.length).fill(null);
    for (let i = 0; i < ticks.length; i++) {
        if (!ticks[i].ground) continue;
        let end = i;
        while (end + 1 < ticks.length && ticks[end + 1].ground) end++;
        const stay = { from: i, to: end, landed: i > 0, jumped: end + 1 < ticks.length && (down(ticks[end], 'jump') || down(ticks[end + 1], 'jump')) };
        for (let j = i; j <= end; j++) found[j] = stay;
        i = end;
    }
    return found;
}

/** Whether the way or the view went round a corner in the last ticks. */
function turned(ticks, i) {
    const from = Math.max(1, i - 5);
    if (Math.abs(sum(Array.from({ length: i - from }, (_, k) => turnBetween(ticks[from + k], ticks[from + k + 1])[0]))) > TURN) return true;
    const way = (k) => [ticks[k].at[0] - ticks[k - 1].at[0], ticks[k].at[2] - ticks[k - 1].at[2]];
    const [a, b] = [way(from), way(i)];
    const lengths = Math.hypot(...a) * Math.hypot(...b);
    return lengths > STANDING ** 2 && (a[0] * b[0] + a[1] * b[1]) / lengths < Math.cos(TURN * Math.PI / 180);
}

/** The cause of each tick in which it was slower than the best. struck are the ticks in which it was hit. */
function causes(ticks, speed, chance, struck) {
    const stays = landings(ticks);
    const justLanded = (i) => !!stays[i]?.landed && i - stays[i].from <= JUST;
    const found = [null];
    let after = null; // what stopped or slowed it, until it is back up to speed
    let since = 0;
    let begun = false;
    for (let i = 1; i < ticks.length; i++) {
        const tick = ticks[i];
        const { best, way } = chance[i];
        const upright = tick.at[1] - ticks[i - 1].at[1];
        const stands = Math.hypot(speed[i] * TICK_S, upright) <= STANDING;
        const foe = tick.foe >= 0 && tick.foe <= CLOSE;
        const work = has(tick, STATE.screen) ? 'screen' : has(tick, STATE.using) || down(tick, 'use') ? 'use'
            : foe && speed[i] < best / 2 ? 'fight' : has(tick, STATE.digging) || down(tick, 'attack') && !foe ? 'dig' : null;
        if (!stands || work) begun = true;
        if (tick.flags & BREAK) [after, since] = [null, i];
        else if (work) [after, since] = [work, i];
        else if (!stands && struck.some(at => i >= at && i - at < THROWN)) [after, since] = ['thrown', i];
        else if (stands) {
            const is = !begun ? 'start' : ['W', 'A', 'S', 'D'].some(key => down(tick, key)) ? 'blocked' : justLanded(i) ? 'stand_landing' : 'stand';
            // as long as it stands it is the same standing, whatever it does with the keys
            if (!['start', 'stand', 'stand_landing', 'blocked'].includes(after) || speed[i - 1] * TICK_S > STANDING) after = is;
            since = i;
        } else {
            const usual = Math.min(best, has(tick, STATE.sprinting) ? RUN : WALK);
            if (after && (speed[i] >= NEAR_BEST * usual || i - since > MOST_AFTER)) after = null;
            const before = Math.max(...speed.slice(Math.max(1, i - JUST), i), 0);
            if (has(tick, STATE.bump)) {
                const higher = Math.max(...ticks.slice(i, i + AFTER_LANDING).map(({ at }) => at[1])) - tick.at[1] >= 0.4;
                [after, since] = [higher ? 'step' : 'bump', i];
            } else if (!after && before * TICK_S > STANDING && speed[i] < DROP * before && speed[i] < NEAR_BEST * usual) {
                const let_go = ticks.slice(Math.max(0, i - JUST), i + 1).some((one, k, all) => k && !down(one, 'W') && down(all[k - 1], 'W'));
                [after, since] = [turned(ticks, i) ? 'turn' : let_go ? 'let_go' : justLanded(i) ? 'landing' : 'unseen', i];
            }
        }
        const steady = () => {
            if (way === 'ladder') return 'climb';
            if (way.includes('water')) return 'water';
            if (!tick.ground && speed[i] < 1 && Math.abs(upright) > STANDING) return 'air';
            if (has(tick, STATE.sneaking)) return 'sneak';
            if (tick.state !== undefined && !has(tick, STATE.sprinting)) return 'walk';
            const stay = stays[i];
            if (!stay) return 'rhythm';
            if (!stay.landed) return 'run';
            if (stay.jumped && stay.to - stay.from < RHYTHM) return 'rhythm';
            return i - stay.from < AFTER_LANDING ? 'landing' : 'run';
        };
        found.push(!work && !stands && !tick.ground && upright < -FALLING && speed[i] < 1 && way !== 'ladder' ? 'air' : after ?? steady());
    }
    return found;
}

/** The fastest stretch, and what it did just before. */
function peakOf(ticks, speed, chance) {
    let [top, end] = [0, -1];
    for (let i = PEAK_TICKS; i < ticks.length; i++) {
        // thrown by a blow or put elsewhere is not running
        if (ticks.slice(i - PEAK_TICKS, i + 1).some(({ flags }) => flags & BREAK)) continue;
        const now = mean(speed.slice(i - PEAK_TICKS + 1, i + 1));
        if (now > top) [top, end] = [now, i];
    }
    if (end < 0) return null;
    const from = Math.max(0, end - BEFORE_PEAK);
    const jumps = [];
    for (let i = from + 1; i <= end; i++) if (ticks[i - 1].ground && !ticks[i].ground && (down(ticks[i], 'jump') || down(ticks[i - 1], 'jump'))) jumps.push(i);
    const keys = new Map();
    for (const tick of ticks.slice(from, end + 1)) keys.set(keysText(tick.keys), (keys.get(keysText(tick.keys)) ?? 0) + 1);
    return { speed: Math.round(top * 100) / 100, best: chance[end].best, at: ticks[end].at, time: seconds(end), way: chance[end].way,
        room: Number.isFinite(chance[end].room) ? chance[end].room : null, fell: Math.round(Math.max(0, ticks[from].at[1] - ticks[end].at[1]) * 10) / 10,
        jumps: jumps.length, between_jumps: jumps.slice(1).map((at, i) => at - jumps[i]),
        keys: [...keys].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([text, count]) => `${text} ${fmt(seconds(count), 2)} s`) };
}

function moving(ticks, goal, struck) {
    const chance = chances(ticks);
    const speed = ticks.map((tick, i) => {
        if (!i || tick.flags & BREAK) return 0;
        const upright = Math.abs(tick.at[1] - ticks[i - 1].at[1]);
        return (chance[i].way === 'ladder' ? upright : chance[i].way === 'water' ? Math.hypot(flat(ticks[i - 1], tick), upright) : flat(ticks[i - 1], tick)) / TICK_S;
    });
    for (let i = 1; i < ticks.length; i++) if (chance[i].way === 'ladder' && ticks[i].at[1] < ticks[i - 1].at[1]) chance[i].best = CLIMB_DOWN;
    const cause = causes(ticks, speed, chance, struck);
    const toGoal = goal ? ticks.map(({ at }) => Math.hypot(at[0] - goal[0] - 0.5, at[1] - goal[1], at[2] - goal[2] - 0.5)) : null;
    const to_goal = toGoal?.map((off, i) => i && !(ticks[i].flags & BREAK) ? (toGoal[i - 1] - off) / TICK_S : 0) ?? null;

    // each stretch of ticks with the same cause is one time
    const times = [];
    for (let i = 1; i < ticks.length; i++) {
        const lost = TICK_S * (1 - speed[i] / chance[i].best);
        if (cause[i] === cause[i - 1] && times.length) {
            times.at(-1).to = i;
            times.at(-1).lost += lost;
        } else times.push({ cause: cause[i], from: i, to: i, lost });
    }
    const by_cause = new Map();
    for (const one of times) by_cause.set(one.cause, [...by_cause.get(one.cause) ?? [], one]);
    const losses = [...by_cause].map(([name, list]) => {
        const worst = list.reduce((a, b) => b.lost > a.lost ? b : a);
        return { cause: name, lost: sum(list.map(({ lost }) => lost)), times: list.length, worst: { lost: worst.lost, time: seconds(worst.from), at: ticks[worst.from].at } };
    }).sort((a, b) => b.lost - a.lost);

    const moves = ticks.map((_, i) => i).filter(i => i && !WORK.has(cause[i]));
    const near = moves.filter(i => {
        const around = Array.from({ length: JUMP_TICKS }, (_, k) => i - JUMP_TICKS / 2 + k).filter(k => k > 0 && k < ticks.length);
        return mean(around.map(k => speed[k])) >= NEAR_BEST * mean(around.map(k => chance[k].best));
    });
    const ways = {};
    for (const i of moves) (ways[chance[i].way] ??= []).push(i);
    return {
        time: seconds(ticks.length - 1), length: sum(speed) * TICK_S, average: mean(moves.map(i => speed[i])), moving: seconds(moves.length), near_best: seconds(near.length),
        direct: toGoal ? toGoal[0] - toGoal.at(-1) : null, away: to_goal ? seconds(to_goal.filter(value => value < -1).length) : null,
        peak: peakOf(ticks, speed, chance), losses,
        ways: Object.entries(ways).map(([way, list]) => ({ way, time: seconds(list.length), average: mean(list.map(i => speed[i])), best: mean(list.map(i => chance[i].best)) })),
        // for a curve over the time
        by_tick: { speed: speed.map(value => Math.round(value * 100) / 100), best: chance.map(({ best }) => best), to_goal: to_goal?.map(value => Math.round(value * 100) / 100) ?? null, cause },
    };
}

const strengthOf = (charge) => 0.2 + 0.8 * Math.min(1, charge) ** 2;

function fighting(ticks, happenings, indexOf) {
    const aims = happenings.filter(({ kind }) => kind === 'aim');
    const blows = happenings.filter(({ kind }) => kind === 'blow').map(blow => {
        // the client aims and the world deals the blow, a tick or two later
        const at = aims.findIndex(aim => aim.id === blow.id && Math.abs(aim.tick - blow.tick) <= 5);
        const aim = at < 0 ? null : aims.splice(at, 1)[0];
        const { kind: _, tick, ...rest } = blow;
        return { ...rest, time: seconds(indexOf(tick)), distance: aim?.distance ?? null, height: aim?.height ?? null };
    });
    const harm = happenings.filter(({ kind }) => kind === 'harm').map(({ kind: _, tick, ...rest }) => ({ ...rest, time: seconds(indexOf(tick)) }));
    if (!blows.length && !harm.length && !ticks.some(({ foe }) => foe >= 0 && foe <= REACH)) return null;

    const struck = new Set(happenings.filter(({ kind }) => kind === 'blow').map(({ tick }) => indexOf(tick)));
    const possible = ticks.map((_, i) => i).filter(i => ticks[i].foe >= 0 && ticks[i].foe <= REACH && ticks[i].charge > CHARGED && !struck.has(i));
    const foes = [...new Set(blows.map(({ id }) => id))].map(id => {
        const on = blows.filter(blow => blow.id === id);
        const first = on[0];
        // what armour and the like left of a blow, from those that did not end it
        const left = on.filter(({ damage, killed }) => damage > 0 && !killed).map(({ damage, strength, charge, critical }) => damage / (strength * strengthOf(charge) * (critical ? 1.5 : 1)));
        const share = left.length ? Math.min(1, Math.max(...left)) : 1;
        return { id, foe: first.foe, killed: on.some(({ killed }) => killed), blows: on.length, least: Math.max(1, Math.ceil(first.health / (first.strength * 1.5 * share) - 1e-3)), delay: 1 / first.speed };
    });
    const dealt = sum(blows.map(({ damage }) => damage));
    const all = [...blows, ...harm].map(({ time }) => time);
    const long = all.length ? Math.max(...all) - Math.min(...all) : 0;
    return { blows, harm, foes, dealt, taken: sum(harm.map(({ damage }) => damage)), a_second: long >= 1 ? dealt / long : null,
        possible: possible.length, possible_aimed: possible.filter(i => has(ticks[i], STATE.aimed)).length,
        critical: blows.filter(({ critical }) => critical).length, weak: blows.filter(({ charge }) => charge <= CHARGED).length, nothing: blows.filter(({ damage }) => !damage).length };
}

function hands(ticks, happenings, indexOf) {
    const presses = (key) => ticks.filter((tick, i) => down(tick, key) && !(i && down(ticks[i - 1], key))).length;
    const broken = happenings.filter(({ kind }) => kind === 'broke').map(({ tick }) => indexOf(tick)).sort((a, b) => a - b);
    const digs = (tick) => has(tick, STATE.digging);
    // from a block until the next is begun. A soft one goes in the tick it is begun, and is never seen being dug
    const gaps = broken.slice(0, -1).map((at, k) => {
        let i = at + 1;
        while (i < broken[k + 1] && !digs(ticks[i])) i++;
        return i - at;
    });
    const between = gaps.filter(gap => gap <= OTHER_WORK);
    const [first, last] = [ticks.findIndex(digs), ticks.findLastIndex(digs)];
    const turn = ticks.map((tick, i) => i && !(tick.flags & BREAK) ? Math.hypot(...turnBetween(ticks[i - 1], tick)) : 0);
    const idle = ticks.filter((tick, i) => i && !(tick.flags & (ACTING | BREAK)) && !has(tick, STATE.digging | STATE.using | STATE.screen)
        && Math.hypot(flat(ticks[i - 1], tick), tick.at[1] - ticks[i - 1].at[1]) <= STANDING && turn[i] <= TURNING);
    return { broken: ticks[0].state === undefined ? null : broken.length, between: mean(between), waited: seconds(sum(between.map(gap => Math.max(0, gap - NEXT_BLOCK)))), other_work: gaps.length - between.length,
        digging: seconds(ticks.filter(digs).length), attack_presses: presses('attack'), use_presses: presses('use'), turned: sum(turn),
        turned_digging: first < 0 ? 0 : sum(turn.slice(first, last + 1)), idle: seconds(idle.length) };
}

/**
 * The numbers of one run.
 * @param {Object[]} ticks - as readTicks gives them, up to the goal. Those of recordings made before there were numbers will do, but
 *   say nothing of ceilings, ice, sprinting and fights.
 * @param {Object[]} [happenings] - blows, harm and broken blocks, see Happenings.java.
 * @param {{goal?: number[] | null}} [options] - goal is the block it had to get to, in the coordinates of the ticks.
 * @returns {{moving, view, fighting, hands} | null} fighting is null when there was nothing to fight, and view (view.js) when it hardly walked. Null for a run without ticks.
 */
export function numbersOf(ticks, happenings = [], { goal = null } = {}) {
    if (ticks.length < 2) return null;
    const indexOf = (tick) => {
        const i = ticks.findIndex(one => one.tick >= tick);
        return i < 0 ? ticks.length - 1 : i;
    };
    const inside = happenings.filter(({ tick }) => tick >= ticks[0].tick && tick <= ticks.at(-1).tick);
    return { moving: moving(ticks, goal, inside.filter(({ kind, damage }) => kind === 'harm' && damage > 0).map(({ tick }) => indexOf(tick))), view: steadiness(ticks), fighting: fighting(ticks, inside, indexOf), hands: hands(ticks, inside, indexOf) };
}

const average = (runs, get) => mean(runs.map(get).filter(value => value !== null && value !== undefined));
const show = (value, unit = '', digits = 1) => value === null ? '-' : `${fmt(value, digits)}${unit}`;

/** What cost the most time over all runs, for each run. Those of moving add up. The others lie within them, or beside them. */
export function lossesOf(all) {
    const runs = all.filter(run => run);
    const of = runs.length;
    const found = Object.keys(CAUSES).map(cause => {
        const mine = runs.map(({ moving }, run) => ({ run, ...moving.losses.find(loss => loss.cause === cause) })).filter(({ lost }) => lost !== undefined);
        const worst = mine.reduce((a, b) => !a || b.worst.lost > a.worst.lost ? { run: b.run, ...b } : a, null);
        const times = sum(mine.map(one => one.times));
        return { area: 'moving', cause, what: CAUSES[cause], work: WORK.has(cause), lost: sum(mine.map(({ lost }) => lost)) / of, times: times / of, each: times ? sum(mine.map(({ lost }) => lost)) / times : 0,
            worst: worst && { run: worst.run, ...worst.worst } };
    });
    const fights = runs.map(({ fighting }) => fighting).filter(fight => fight);
    if (fights.length) {
        const possible = sum(fights.map(fight => fight.possible));
        found.push({ area: 'fighting', cause: 'possible', lost: possible * TICK_S / of, what: `a blow was possible and none came, in ${fmt(possible / of, 0)} ticks, in ${fmt(sum(fights.map(fight => fight.possible_aimed)) / of, 0)} of them with the crosshair on the foe` });
        const killed = fights.flatMap(({ foes }) => foes).filter(foe => foe.killed);
        const more = killed.filter(({ blows, least }) => blows > least);
        const blows = fights.flatMap(fight => fight.blows);
        if (more.length) found.push({ area: 'fighting', cause: 'more_blows', lost: sum(more.map(foe => (foe.blows - foe.least) * foe.delay)) / of,
            what: `it needed ${sum(more.map(foe => foe.blows))} blows for ${more.length} foes, and ${sum(more.map(({ least }) => least))} fully charged critical ones would do. ` +
                `Of all ${blows.length} blows ${blows.filter(({ critical }) => critical).length} were critical, ${blows.filter(({ charge }) => charge <= CHARGED).length} were not charged, and ${blows.filter(({ damage }) => !damage).length} did nothing` });
    }
    const waited = average(runs, run => run.hands.waited);
    if (waited > 0) found.push({ area: 'hands', cause: 'between_blocks', lost: waited, what: `the hands wait between two blocks, ${fmt(average(runs, run => run.hands.between) ?? 0)} ticks each time, where the game asks for ${NEXT_BLOCK}` });
    return found.sort((a, b) => b.lost - a.lost);
}

/** Lines for a table: {area, name, value}, the values as text and averaged over the runs. */
export function tableOf(all) {
    const runs = all.filter(run => run);
    if (!runs.length) return [];
    const lines = [];
    const add = (area, name, value) => lines.push({ area, name, value });
    const of = (get, unit, digits) => show(average(runs, get), unit, digits);
    const best = runs.map(({ moving }) => moving.peak).filter(peak => peak).reduce((a, b) => !a || b.speed > a.speed ? b : a, null);
    add('moving', 'average speed while on the way', of(run => run.moving.average, ' blocks/s', 2));
    add('moving', 'highest speed', best ? `${fmt(best.speed, 2)} blocks/s, where ${fmt(best.best, 2)} is the best` : '-');
    add('moving', 'near the best speed', `${of(run => run.moving.near_best, ' s')} of ${of(run => run.moving.moving, ' s')}`);
    add('moving', 'way gone', `${of(run => run.moving.length)} blocks${runs.some(run => run.moving.direct !== null) ? `, ${of(run => run.moving.direct)} nearer to the goal` : ''}`);
    if (runs.some(run => run.moving.away !== null)) add('moving', 'going away from the goal', of(run => run.moving.away, ' s'));
    for (const way of [...new Set(runs.flatMap(run => run.moving.ways.map(one => one.way)))]) {
        const mine = runs.flatMap(run => run.moving.ways.filter(one => one.way === way));
        add('moving', `on the way: ${way}`, `${fmt(sum(mine.map(({ time }) => time)) / runs.length)} s at ${show(average(mine, one => one.average), '', 2)} of ${show(average(mine, one => one.best), ' blocks/s', 2)}`);
    }
    const views = runs.map(({ view }) => view).filter(view => view);
    if (views.length) {
        const view = (key, unit, digits) => show(average(views, one => one[key]), unit, digits);
        add('view', 'turns taken back within a second, for 100 blocks', `${view('taken_back')}, ${view('taken_back_small')} of them under 15°`);
        add('view', 'turns for 100 blocks', view('turns'));
        add('view', 'part of the walking time in which it moves', `${view('view_moves', '', 2)}, people 0.47`);
        add('view', 'longest time held still while walking', view('view_still', ' s'));
        add('view', 'below the horizon while walking', `${view('looks_down', '°')} in the middle, more than 20° for ${view('looks_low', '', 2)} of the time`);
    }
    const fights = runs.map(({ fighting }) => fighting).filter(fight => fight);
    if (fights.length) {
        const blows = fights.flatMap(fight => fight.blows);
        add('fighting', 'blows', `${blows.length}, ${blows.filter(({ critical }) => critical).length} critical, ${blows.filter(({ charge }) => charge <= CHARGED).length} not charged, ${blows.filter(({ damage }) => !damage).length} for nothing`);
        add('fighting', 'charge, distance, height on the body', `${show(average(blows, ({ charge }) => charge), '', 2)}, ${show(average(blows, ({ distance }) => distance), ' blocks', 2)}, ${show(average(blows, ({ height }) => height), '', 2)} (0 feet, 1 head)`);
        add('fighting', 'damage done and taken', `${fmt(sum(fights.map(({ dealt }) => dealt)) / fights.length)}, ${fmt(sum(fights.map(({ taken }) => taken)) / fights.length)}`);
        add('fighting', 'damage a second', show(average(fights, fight => fight.a_second)));
        add('fighting', 'ticks with a blow possible and none made', fmt(sum(fights.map(({ possible }) => possible)) / fights.length, 0));
        const killed = fights.flatMap(({ foes }) => foes).filter(foe => foe.killed);
        if (killed.length) add('fighting', 'blows to kill', `${fmt(mean(killed.map(foe => foe.blows)))}, at least ${fmt(mean(killed.map(({ least }) => least)))}`);
    }
    add('hands', 'blocks dug', of(run => run.hands.broken));
    if (runs.some(run => run.hands.between !== null)) add('hands', 'ticks between blocks', `${of(run => run.hands.between)}, the game asks for ${NEXT_BLOCK}`);
    add('hands', 'presses of attack and use', `${of(run => run.hands.attack_presses, '', 0)}, ${of(run => run.hands.use_presses, '', 0)}`);
    add('hands', 'degrees turned, while digging', `${of(run => run.hands.turned, '', 0)}, ${of(run => run.hands.turned_digging, '', 0)}`);
    add('hands', 'nothing to do', of(run => run.hands.idle, ' s'));
    return lines;
}

const LEAST = 0.1; // seconds, below which a loss is not worth a line

function sayPeak({ speed, best, at, time, way, room, fell, jumps, between_jumps, keys }, run, of) {
    const how = [`the keys in the ${BEFORE_PEAK * TICK_S} s before were ${keys.join(', ')}`];
    if (jumps) how.push(`${jumps} jumps${between_jumps.length ? `, ${between_jumps.join(', ')} ticks apart` : ''}`);
    if (fell >= 1) how.push(`it had come down ${fmt(fell)} blocks`);
    return `It was fastest ${of > 1 ? `in run ${run + 1} ` : ''}at ${fmt(time)} s, at ${place(at)}: ${fmt(speed, 2)} blocks a second, where ${fmt(best, 2)} is the best (${way}${room !== null && way === 'low ceiling' ? `, ${fmt(room, 2)} high` : ''}). ${how.join('; ').replace(/^t/, 'T')}.`;
}

/** The same in plain sentences, for an agent that looks for ideas: the largest loss first. runs are numbered from 1. */
export function say(all) {
    const numbered = all.map((numbers, run) => ({ numbers, run })).filter(({ numbers }) => numbers);
    const runs = numbered.map(({ numbers }) => numbers);
    if (!runs.length) return 'Nothing was recorded.';
    const of = runs.length;
    const time = average(runs, run => run.moving.time);
    const losses = lossesOf(runs);
    const missing = sum(losses.filter(({ area }) => area === 'moving').map(({ lost }) => lost));
    const text = [`${of > 1 ? `${of} runs, ${fmt(time, 2)} s on average` : `${fmt(time, 2)} s`}. The same way at the best speed the ground allows would take ${fmt(time - missing, 2)} s. Where the rest went:`, ''];
    const shown = losses.filter(({ lost }) => lost >= LEAST);
    for (const { area, what, lost, work, times, each, worst } of shown) {
        if (area !== 'moving') text.push(`- **${fmt(lost)} s** (${area}, also counted above or below): ${what}.`);
        else text.push(`- **${fmt(lost)} s** ${work ? 'of work' : 'lost'}: ${what}, ${of > 1 ? `${fmt(times)} times a run` : `${times} times`}, ${fmt(each, 2)} s each. ` +
            `Longest ${of > 1 ? `in run ${numbered[worst.run].run + 1} ` : ''}at ${fmt(worst.time)} s, at ${place(worst.at)}: ${fmt(worst.lost, 2)} s.`);
    }
    if (!shown.length) text.push('- nowhere: it was as fast as the ground allows.');
    text.push('');
    const peaks = numbered.filter(({ numbers }) => numbers.moving.peak);
    if (peaks.length) {
        const { numbers, run } = peaks.reduce((a, b) => b.numbers.moving.peak.speed > a.numbers.moving.peak.speed ? b : a);
        text.push(sayPeak(numbers.moving.peak, run, of));
    }
    const near = average(runs, run => run.moving.near_best);
    const moves = average(runs, run => run.moving.moving);
    if (moves > 0) text.push(`It was near the best speed for ${fmt(near)} of the ${fmt(moves)} s it was on the way.`);
    const views = runs.map(({ view }) => view).filter(view => view);
    const viewed = (key) => average(views, view => view[key]);
    if (views.length) text.push(`For 100 blocks it turned its view ${fmt(viewed('turns'))} times, and took ${fmt(viewed('taken_back'))} of these turns back within a second, ${fmt(viewed('taken_back_small'))} of them under 15 degrees. ` +
        `Its view moved in ${fmt(100 * viewed('view_moves'), 0)} of 100 parts of the walking time, and people's does in about 47. The longest it was held still while walking was ${fmt(viewed('view_still'))} s. ` +
        `${viewed('looks_down') === null ? '' : `While walking it looked ${fmt(viewed('looks_down'), 0)} degrees below the horizon as a middle value, and more than 20 for ${fmt(100 * viewed('looks_low'), 0)} of 100 parts of the time. People look at where they are going, 0 to 10 degrees below it. `}A version that is worse in these does not win, however fast it is.`);
    const fights = runs.map(({ fighting }) => fighting).filter(fight => fight);
    const harm = new Map();
    for (const one of fights.flatMap(fight => fight.harm)) harm.set(one.by ?? one.cause, (harm.get(one.by ?? one.cause) ?? 0) + one.damage);
    if (harm.size) text.push(`It lost ${[...harm].sort((a, b) => b[1] - a[1]).map(([by, damage]) => `${fmt(damage / of)} health to ${by}`).join(', ')}${of > 1 ? ' a run' : ''}.`);
    const stronger = fights.flatMap(fight => fight.blows).find(blow => blow.stronger);
    if (stronger) text.push(`It struck with ${stronger.weapon} (${stronger.strength} damage), and had ${stronger.stronger} (${stronger.stronger_strength}) in its hotbar.`);
    return text.join('\n');
}
