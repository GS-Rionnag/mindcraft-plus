// How somebody goes from one place to another, by a recording: what is walking and what is searching, and for the walking how the view turns, what
// line the feet take, and the rhythm of the keys. A person and the bot are measured by the same code, stretch by stretch.
//   node trainer-mod/study/study.js <out.json> <name>=<recording.mctr>[,<recording.mctr>...] [<name>=...]
// Each value is a spread: how many cases, a tenth, a quarter, half, three quarters and nine tenths of them below it. halves are the same for the first
// and the second half of the walking, to see whether they agree.

import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { measure } from '../../tests/client/go_to/measure.js';
import { HELD, bits, parts } from './read.js';

const TICKS = 20; // a second
export const KEY = Object.fromEntries(HELD.map((name, i) => [name, 1 << i]));
const GROUND = 1, SPRINTING = 2, WATER = 8, UNDER = 16;
const SIDES = KEY.left | KEY.right, WALKS = SIDES | KEY.forward | KEY.back;
const TO_DEGREES = 180 / Math.PI;

const NEAR_S = 1; // to each side of a moment, by which its way and its slope are told
const FAR_S = 3; // the same for whether it gets anywhere
const GOES = 2.6; // blocks a second from here to there in that time, below which it is not under way: sneaking is 1.3 and walking 4.3
const STRAIGHT = 0.62; // of the blocks it went, how far it got. Below it wanders about
const SHORTEST = 15; // ticks of walking or of searching between two of the other that count as the other
const SLOPE = 0.12; // blocks up for one ahead
const TURNS = 12; // degrees a second from which on the view turns, a step of the mouse is 0.15 and a trembling hand makes a few
const PAUSE = 0.07; // seconds of rest within one turn
const STILL = 0.5; // degrees a tick below which the view rests
const LEAST = 2; // degrees of a turn that is counted
const AWAY = 25; // degrees off the way from which on it looks at something else
const ROUND = 5; // ticks before and after such a look, in which the view goes there and comes back
const RISES = 0.1; // blocks in the first tick of a jump. Under a roof two high it is 0.2, else 0.42
const FLAT = 0.6; // blocks that a jump may end higher or lower and still be one on flat ground

const PUT = 4; // blocks in one tick that nobody walks: something put it there

export const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

/** The parts of the land that the study sets apart, by the task. What is in none is open ground. */
const LAND = {
    'three-bells': ({ x, z }) => x > 283.5 && x < 315 && Math.abs(z + 137.5) < 2 ? 'tunnel' : x > -75 && x < 25 && z > -95 && z < -28 ? 'village' : x > 5 && x < 205 && z < -140 ? 'wood' : null,
};

export function spread(list) {
    const sorted = list.filter(value => Number.isFinite(value)).sort((a, b) => a - b), n = sorted.length;
    if (!n) return { n };
    const at = (part) => { const i = part * (n - 1), low = Math.floor(i); return Math.round((sorted[low] + (sorted[Math.min(n - 1, low + 1)] - sorted[low]) * (i - low)) * 1000) / 1000; };
    return { n, p10: at(0.1), p25: at(0.25), half: at(0.5), p75: at(0.75), p90: at(0.9), mean: Math.round(sorted.reduce((a, b) => a + b, 0) / n * 1000) / 1000 };
}

/** Where somebody was put elsewhere, as the bot is after a way that it did not find: the ticks in which it stood there. */
export const putAt = (ticks) => ticks.flatMap((tick, i) => i && Math.hypot(tick.x - ticks[i - 1].x, tick.z - ticks[i - 1].z) > PUT ? [i] : []);

/** The ticks of a recording with what they mean: the way it goes at that moment, how fast, on what ground, and what it is doing. */
export function readWalk(file) {
    const all = [...parts(readFileSync(file))], task = all.find(part => part.what === 'about').task;
    const ticks = all.filter(part => part.what === 'tick').map(tick => ({ ...tick, s: tick.t / 1e6 }));
    const pictures = all.filter(part => part.what === 'picture' && !Number.isNaN(part.yaw)).map(({ t, yaw, pitch }) => ({ s: t / 1e6, yaw, pitch }));
    const n = ticks.length, near = (i) => ticks[Math.max(0, Math.min(n - 1, i))];
    const put = putAt(ticks);
    let path = 0;
    ticks.forEach((tick, i) => {
        const before = near(i - 1);
        tick.moved = i && tick.s - before.s < 0.5 && !put.includes(i) ? Math.hypot(tick.x - before.x, tick.z - before.z) : 0;
        tick.path = path += tick.moved;
        tick.still = Math.abs(tick.yaw - before.yaw) + Math.abs(tick.pitch - before.pitch) < STILL;
        tick.ground = (tick.state & GROUND) !== 0;
        tick.jumps = i > 0 && near(i - 1).ground && !tick.ground && tick.y - before.y > RISES && (tick.held & KEY.jump) !== 0;
    });
    const between = (i, seconds) => [near(i - seconds * TICKS), near(i + seconds * TICKS)];
    ticks.forEach((tick, i) => {
        const [a, b] = between(i, NEAR_S), [c, d] = between(i, 0.25), [e, f] = between(i, FAR_S), blocks = Math.hypot(b.x - a.x, b.z - a.z);
        tick.way = Math.hypot(d.x - c.x, d.z - c.z) > 0.8 ? Math.atan2(-(d.x - c.x), d.z - c.z) * TO_DEGREES : null; // where the feet go
        tick.off = tick.way === null ? null : wrap(tick.yaw - tick.way); // the view beside it, to the right above 0
        tick.slope = blocks > 2 ? (b.y - a.y) / blocks : 0;
        tick.speed_there = blocks / (2 * NEAR_S);
        tick.straight = Math.hypot(f.x - e.x, f.z - e.z) / Math.max(0.1, f.path - e.path);
        tick.land = (tick.state & (WATER | UNDER)) !== 0 && !/tunnel/.test(LAND[task]?.(tick)) ? 'river' : LAND[task]?.(tick) ?? 'open';
        tick.steep = tick.slope > SLOPE ? 'up' : tick.slope < -SLOPE ? 'down' : 'flat';
    });
    for (const [from, to] of runs(ticks, ({ off }) => off !== null && Math.abs(off) > AWAY)) for (let i = Math.max(0, from - ROUND); i < Math.min(n, to + ROUND); i++) ticks[i].looks = true;
    // what it does
    ticks.forEach((tick, i) => {
        const slow = tick.speed_there < GOES;
        const hands = ticks.slice(Math.max(0, i - 10), i + 11).some(({ held }) => held & (KEY.attack | KEY.use));
        const reads = slow && tick.moved < 0.12 && [tick.crosshair?.block, tick.look.far < 5 && tick.look.at].some(name => /sign/.test(name || ''));
        tick.does = reads ? 'reads' : hands && slow ? 'uses' : slow && tick.land !== 'river' || tick.straight < STRAIGHT ? 'searches' : 'walks';
    });
    for (let from = 0; from < n;) {
        let to = from + 1;
        while (to < n && ticks[to].does === ticks[from].does) to++;
        const before = ticks[from - 1]?.does, after = ticks[to]?.does;
        if (to - from < SHORTEST && before && before === after && ['walks', 'searches'].includes(before) && ['walks', 'searches'].includes(ticks[from].does)) for (let i = from; i < to; i++) ticks[i].does = before;
        from = to;
    }
    // what is told by the ticks before and after is not true near such a place
    for (const at of put) for (let i = Math.max(0, at - FAR_S * TICKS); i < Math.min(n, at + FAR_S * TICKS); i++) ticks[i].does = 'is put elsewhere';
    return { file, task, ticks, pictures };
}

/** Pieces of a walk without a gap in which something is so. @returns {number[][]} from and to, the second is not in it */
export function runs(ticks, is) {
    const list = [];
    for (let i = 0; i < ticks.length; i++) {
        if (!is(ticks[i], i)) continue;
        if (list.at(-1)?.[1] === i && ticks[i].s - ticks[i - 1].s < 0.5) list.at(-1)[1]++;
        else list.push([i, i + 1]);
    }
    return list;
}

/**
 * Every turn of the view, by the pictures. A turn is over when the mouse rests or goes back. overshoot: degrees that the next turn, at once
 * after it, takes back, if that is less than half of it.
 */
export function turnsOf(pictures) {
    const list = [];
    let at = null;
    for (let i = 1; i < pictures.length; i++) {
        const a = pictures[i - 1], b = pictures[i], dt = b.s - a.s;
        if (dt <= 0.0005 || dt > 0.3) { at = null; continue; }
        // over two pictures, for a mouse that tells its movements unevenly
        const c = pictures[Math.max(0, i - 2)], speed = Math.abs(b.yaw - c.yaw) / Math.max(0.004, b.s - c.s), by = b.yaw - a.yaw;
        if (at && (by && Math.sign(by) !== at.way || b.s - at.end > PAUSE)) at = null;
        if (speed < TURNS || !by) continue;
        if (!at) list.push(at = { way: Math.sign(by), start: a.s, end: b.s, from: a.yaw, to: b.yaw, peak: 0, peak_at: a.s });
        Object.assign(at, { end: b.s, to: b.yaw });
        if (speed > at.peak) Object.assign(at, { peak: speed, peak_at: b.s });
    }
    const turns = list.map(one => ({ ...one, size: Math.abs(one.to - one.from), long: one.end - one.start })).filter(({ size }) => size >= LEAST);
    turns.forEach((one, i) => {
        const next = turns[i + 1];
        one.back = next && next.way !== one.way && next.start - one.end < 0.25 && next.size < one.size / 2 ? next.size : 0;
        one.early = (one.peak_at - one.start) / Math.max(0.01, one.long);
    });
    return turns;
}

/** How long a key was down each time, and how long until the next. */
function presses(ticks, key) {
    return runs(ticks, ({ held }) => (held & key) !== 0).map(([from, to]) => ({ from, to, long: (to - from) / TICKS }));
}

const sum = (list, of) => list.reduce((all, one) => all + of(one), 0);
const share = (list, is) => list.length ? Math.round(sum(list, one => is(one) ? 1 : 0) / list.length * 1000) / 1000 : null;

/** All there is to say of some of the ticks of some walks. @param {function(Object, Object): boolean} is - whether a tick belongs to it */
export function describe(walks, is) {
    const all = [], turns = [], glances = [], jumps = [], gaps = [], quiet = [], still = [], sprint_starts = [], left_right = [], w = [], space = [], line = [], bends = [], curves = [], measured = [], nods = { degrees: 0, blocks: 0 }, level = [], aslant = [], steering = { degrees: 0, blocks: 0 }, looking = { degrees: 0, blocks: 0 };
    for (const walk of walks) {
        const { ticks, pictures } = walk, pieces = runs(ticks, tick => is(tick, walk)), inside = (i) => is(ticks[i], walk);
        const at = (s) => { let low = 0, high = ticks.length - 1; while (low < high) { const middle = (low + high) >> 1; if (ticks[middle].s < s) low = middle + 1; else high = middle; } return low; };
        turns.push(...(walk.turns ??= turnsOf(pictures)).filter(({ start }) => inside(at(start))));
        for (const [name, list] of [['forward', w], ['jump', space]]) for (const one of presses(ticks, KEY[name])) if (inside(one.from)) list.push(one.long);
        for (const name of ['left', 'right']) for (const one of presses(ticks, KEY[name])) if (inside(one.from)) {
            const by = ticks[Math.min(ticks.length - 1, one.to)].yaw - ticks[Math.max(0, one.from - 2)].yaw, right = name === 'right' ? 1 : -1;
            left_right.push({ long: one.long, with: by * right > 8, against: by * right < -8, air: !ticks[one.from].ground, forward: (ticks[one.from].held & KEY.forward) !== 0 });
        }
        for (const one of presses(ticks, KEY.forward)) {
            if (!inside(one.from)) continue;
            const starts = ticks.slice(one.from, one.to).findIndex(({ state }) => state & SPRINTING);
            if (starts >= 0) sprint_starts.push(starts / TICKS);
        }
        let last = null;
        ticks.forEach((tick, i) => {
            if (!tick.jumps) return;
            if (inside(i)) {
                let down = i;
                while (down < ticks.length - 1 && !ticks[down].ground && !(ticks[down].state & WATER)) down++;
                const flat = Math.abs(ticks[down].y - ticks[i - 1].y) < FLAT;
                jumps.push({ flat, sprint: (tick.state & SPRINTING) !== 0, side: (tick.held & SIDES) !== 0, low: tick.headroom !== null && tick.headroom < 2.6, up: ticks[down].y - ticks[i - 1].y > FLAT, before: last === null ? null : i - last });
                if (last !== null && i - last < 3 * TICKS) gaps.push((i - last) / TICKS);
            }
            last = i;
        });
        for (const [from, to] of pieces) {
            const piece = ticks.slice(from, to);
            all.push(...piece);
            for (let i = 1; i < piece.length; i++) {
                const into = piece[i].looks ? looking : steering;
                into.degrees += Math.abs(piece[i].yaw - piece[i - 1].yaw);
                into.blocks += piece[i].moved;
                nods.degrees += Math.abs(piece[i].pitch - piece[i - 1].pitch);
                nods.blocks += piece[i].moved;
                if (i >= TICKS) level.push(Math.abs(piece[i].pitch - piece[i - TICKS].pitch) < STILL);
            }
            for (const [a, b] of runs(piece, ({ off }) => off !== null && Math.abs(off) > AWAY)) {
                const most = piece.slice(a, b).reduce((x, y) => Math.abs(y.off) > Math.abs(x.off) ? y : x);
                // the head may have gone there, or the way went aside under a view that lay still
                const near = ticks.slice(Math.max(0, from + a - ROUND), from + b + ROUND).map(({ yaw }) => yaw);
                glances.push({ s: piece[a].s, by_view: Math.max(...near) - Math.min(...near) > AWAY, long: (b - a) / TICKS, most: Math.abs(most.off), right: most.off > 0, air: share(piece.slice(a, b), ({ ground }) => !ground), forward: share(piece.slice(a, b), ({ held }) => held & KEY.forward), other_side: piece.slice(a, b).some(({ held }) => held & (most.off > 0 ? KEY.left : KEY.right)) });
            }
            still.push(...runs(piece, tick => tick.still).map(([a, b]) => (b - a) / TICKS));
            quiet.push(...runs(piece, (tick, i) => i > 0 && tick.still && tick.held === piece[i - 1].held).map(([a, b]) => (b - a) / TICKS));
            aslant.push(...runs(piece, tick => tick.still && tick.off !== null && Math.abs(tick.off) > AWAY).map(([a, b]) => (b - a) / TICKS));
            // the line against the straight one from where it is two seconds before to where it is two seconds after
            for (let i = 40; i < piece.length - 40; i++) {
                const a = piece[i - 40], b = piece[i + 40], long = Math.hypot(b.x - a.x, b.z - a.z);
                if (long > 8) piece[i].beside = ((piece[i].x - a.x) * (b.z - a.z) - (piece[i].z - a.z) * (b.x - a.x)) / long;
            }
            const beside = piece.filter(one => one.beside !== undefined);
            line.push(...beside.map(one => Math.abs(one.beside)));
            const sides = runs(piece, ({ beside: by }) => by > 0.15).length + runs(piece, ({ beside: by }) => by < -0.15).length;
            if (beside.length) curves.push({ sides, blocks: sum(beside, ({ moved }) => moved) });
            // what bends the way: the view or the feet
            for (let i = 10; i < piece.length - 10; i += 10) {
                if (piece[i - 10].way === null || piece[i + 10].way === null) continue;
                const way = wrap(piece[i + 10].way - piece[i - 10].way), view = piece[i + 10].yaw - piece[i - 10].yaw;
                if (Math.abs(way) > 12) bends.push({ way: Math.abs(way), view: Math.sign(way) * view > Math.abs(way) / 2, feet: piece.slice(i - 10, i + 10).filter(({ held }) => held & (way > 0 ? KEY.right : KEY.left)).length >= 4 });
            }
            const blocks = sum(piece, ({ moved }) => moved);
            if (piece.length > 20 && blocks > 5) measured.push({ blocks, ticks: piece.length, ...measure(piece.map(({ x, y, z, yaw, pitch, held, ground, health }) => ({ at: [x, y, z], yaw, pitch, keys: held, ground, health })), [1e6, 0, 1e6]) });
        }
    }
    const blocks = sum(all, ({ moved }) => moved), hundred = blocks / 100, seconds = all.length / TICKS;
    if (blocks < 5) return { seconds, blocks: Math.round(blocks) };
    const by_blocks = (name) => Math.round(sum(measured, one => one[name] * one.blocks) / sum(measured, one => one.blocks) * 10) / 10;
    const by_ticks = (name) => Math.round(sum(measured, one => one[name] * one.ticks) / sum(measured, one => one.ticks) * 10) / 10;
    const per = (count) => Math.round(count / hundred * 10) / 10, turned = sum(turns, ({ size }) => size), big = turns.filter(({ size }) => size >= 45);
    const held = (key) => share(all, one => one.held & key);
    return {
        seconds: Math.round(seconds * 10) / 10, blocks: Math.round(blocks), blocks_a_second: Math.round(blocks / seconds * 100) / 100,
        // by measure.js of the go-to agent
        go_to: { turning: by_blocks('turning'), swings: by_blocks('swings'), jumps: by_blocks('jumps'), presses: by_blocks('presses'), small: by_ticks('small'), eyes: by_ticks('eyes'), halts: sum(measured, one => one.halts) },
        view: {
            turned_in_100: Math.round(turned / hundred), of_it_in_turns_of_45_and_more: Math.round(sum(big, ({ size }) => size) / turned * 100) / 100, turns_in_100: per(turns.length), big_in_100: per(big.length),
            // apart: while it looks at something beside the way, and all the rest, which is steering
            steering_in_100: Math.round(steering.degrees / Math.max(1, steering.blocks) * 100), looking_of_all: Math.round(looking.degrees / Math.max(1, looking.degrees + steering.degrees) * 100) / 100,
            size: spread(turns.map(({ size }) => size)), long: spread(turns.map(({ long }) => long)), peak: spread(turns.map(({ peak }) => peak)), fastest_at: spread(turns.filter(({ size }) => size > 8).map(({ early }) => early)),
            by_size: Object.fromEntries([[2, 5], [5, 15], [15, 45], [45, 400]].map(([low, high]) => {
                const some = turns.filter(({ size }) => size >= low && size < high);
                return [`${low} to ${high}`, { long: spread(some.map(({ long }) => long)), peak: spread(some.map(({ peak }) => peak)), taken_back: share(some, ({ back }) => back > 0), back: spread(some.filter(({ back }) => back > 0).map(({ back, size }) => back / size)) }];
            })),
            still_part: share(all, ({ still: rests }) => rests), still: spread(still),
        },
        side: { still_and_away_part: Math.round(sum(aslant, one => one) / seconds * 1000) / 1000, still_and_away: spread(aslant.filter(long => long >= 0.4)), off: spread(all.filter(({ off }) => off !== null).map(({ off }) => Math.abs(off))), away_part: share(all, ({ off }) => off !== null && Math.abs(off) > AWAY), away_in_100: per(glances.length), away_by_view_in_100: per(glances.filter(one => one.by_view).length), away_most: spread(glances.map(({ most }) => most)), away_long: spread(glances.map(({ long }) => long)), away_in_the_air: spread(glances.map(({ air }) => air)), away_right: share(glances, ({ right }) => right), away_with_key_of_the_other_side: share(glances, one => one.other_side), glances },
        // up and down in 100 blocks, and how often it is where it was a second before
        eyes: { turning_in_100: Math.round(nods.degrees / Math.max(1, nods.blocks) * 100), level_part: share(level, one => one), all: spread(all.map(({ pitch }) => pitch)), ...Object.fromEntries(['flat', 'up', 'down'].map(steep => [steep, spread(all.filter(one => one.steep === steep).map(({ pitch }) => pitch))])) },
        line: { beside: spread(line), sides_in_100: Math.round(sum(curves, ({ sides }) => sides) / Math.max(0.01, sum(curves, one => one.blocks) / 100) * 10) / 10, bends: { n: bends.length, by_view: share(bends, one => one.view && !one.feet), by_feet: share(bends, one => one.feet && !one.view), by_both: share(bends, one => one.feet && one.view), by_neither: share(bends, one => !one.feet && !one.view) } },
        keys: {
            w_part: held(KEY.forward), w: spread(w), sprint_part: share(all, ({ state }) => state & SPRINTING), sprint_key_part: held(KEY.sprint), sprint_after_w: spread(sprint_starts), side_part: held(SIDES), back_part: held(KEY.back), sides_in_100: per(left_right.length), side: spread(left_right.map(({ long }) => long)),
            side_while_view_goes_there: share(left_right, one => one.with), side_while_view_goes_the_other_way: share(left_right, one => one.against), side_with_w: share(left_right, one => one.forward), side_begins_in_the_air: share(left_right, one => one.air), none_part: share(all, one => !(one.held & WALKS)),
        },
        jumps: { in_100: per(jumps.length), n: jumps.length, air_part: share(all, ({ ground }) => !ground), flat: share(jumps, one => one.flat), up: share(jumps, one => one.up), sprint: share(jumps, one => one.sprint), with_side: share(jumps, one => one.side), under_a_roof: share(jumps, one => one.low), between: spread(gaps), space: spread(space), space_part: held(KEY.jump) },
        at_once: Object.fromEntries([['run and jump', KEY.forward | KEY.jump], ['run and side', KEY.forward]].map(([name, keys]) => [name, share(all, one => (one.held & keys) === keys && (name !== 'run and side' || one.held & SIDES))])),
        nothing_new: spread(quiet), nothing_new_part: Math.round(sum(quiet, one => one) / seconds * 100) / 100,
    };
}

export function study(files) {
    const walks = files.map(readWalk), walking = (one) => one.does === 'walks', dry = (one) => walking(one) && one.land !== 'river';
    const said = { walking: describe(walks, dry) };
    for (const steep of ['flat', 'up', 'down']) said[`open, ${steep}`] = describe(walks, one => dry(one) && one.land === 'open' && one.steep === steep);
    for (const land of ['village', 'wood', 'tunnel', 'river']) said[land] = describe(walks, one => walking(one) && one.land === land);
    said.searching = describe(walks, one => one.does === 'searches');
    const half = (walk) => { walk.middle ??= (() => { const all = walk.ticks.filter(dry); return all[all.length >> 1]?.s ?? 0; })(); return walk.middle; };
    const does = Object.fromEntries(['walks', 'searches', 'reads', 'uses'].map(name => [name, sum(walks, ({ ticks }) => ticks.filter(one => one.does === name).length) / TICKS]));
    return { recordings: files.length, does, stretches: said, halves: [describe(walks, (one, walk) => dry(one) && one.s < half(walk)), describe(walks, (one, walk) => dry(one) && one.s >= half(walk))], walks };
}

function main() {
    const [out, ...names] = process.argv.slice(2), all = {};
    for (const word of names) {
        const at = word.indexOf('='), said = study(word.slice(at + 1).split(','));
        delete said.walks;
        all[word.slice(0, at)] = said;
    }
    writeFileSync(out, JSON.stringify(all, null, 1));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
