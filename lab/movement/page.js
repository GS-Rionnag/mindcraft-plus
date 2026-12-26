// Makes the page for the owner from everything in results/movement-lab. One file, no network.
//
// node lab/movement/page.js out.html

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { FLOOR, build } from './courses.js';
import { tryPlanner } from './corners.js';
import { added, rates } from './look.js';
import { readRule, tryRule } from './distil.js';
import { playTape } from './play.js';
import { RESULTS } from './train.js';
import { Way } from './way.js';

const read = (name) => existsSync(path.join(RESULTS, `${name}.json`)) ? JSON.parse(readFileSync(path.join(RESULTS, `${name}.json`), 'utf8')) : null;
const round = (value) => Math.round(value * 100) / 100;
const TITLES = {
    low: ['Low corridor', '40 blocks long, 2 blocks high'], high: ['Higher corridor', 'the same, but 3 blocks high'], open: ['Open ground', 'the goal is 32 blocks away, 27 degrees to the right'],
    zigzag: ['Zigzag', 'five turns between walls'], gaps: ['Gaps', 'holes of 2, 3 and 2 blocks'],
};

function walk(course, way, start) {
    const begin = way.left(course.start);
    const path = [[course.start.x, 0, course.start.z, 0, 0].map(round)];
    const result = start(player => path.push([player.x, player.y - FLOOR, player.z, begin - way.left(player), player.keys].map(round)));
    return { path, arrived: result.arrived, ticks: round(result.ticks) };
}

// blocks a second over the middle of the way, without the start and the end
function pace(path) {
    const from = path.findIndex(at => at[3] >= 10), to = path.findIndex(at => at[3] >= 35);
    return round((path[to][3] - path[from][3]) / (to - from) * 20);
}

function courseData(name, free, plain) {
    const course = build(name), way = new Way(course), { blocks } = course;
    const mine = free.filter(run => run.course === name), best = mine.reduce((a, b) => a.best.score <= b.best.score ? a : b).best;
    const tape = ({ keys, mouse }) => walk(course, way, each => playTape(course, way, { keys, mouse }, each));
    const { beats, settings } = readRule();
    const others = plain.filter(run => run.course === name).sort((a, b) => a.best.score - b.best.score);
    // on the gaps one has to jump, so plain sprinting there is the rule that jumps only over holes
    const sprint = others.length ? tape(others[0].best) : walk(course, way, each => tryRule(course, way, settings.plain, beats, 'plain', each));
    let ceiling = null;
    for (let up = 1; up < 6; up++) if (blocks.get(Math.floor(course.start.x), FLOOR + up, Math.floor(course.start.z))) { ceiling = up; break; }
    const holes = [];
    if (course.kind === 'gaps') for (let z = 0; z < blocks.length; z++) if (!blocks.get(2, FLOOR - 1, z)) holes.push(z - course.start.z);
    return {
        name, title: TITLES[name][0], about: TITLES[name][1], width: blocks.width, length: blocks.length, cells: course.kind === 'open' ? [] : walls(blocks), goal: course.goal, ceiling, holes,
        far: round(way.left(course.start)),
        first: walk(course, way, each => playTape(course, way, { keys: mine[0].first.keys.slice(0, 260), mouse: mine[0].first.mouse.slice(0, 260) }, each)),
        sprint, best: tape(best),
        curves: mine.map(run => run.curve.filter(([, , arrived]) => arrived).map(([tries, ticks]) => [tries, round(ticks / 20)])),
        plain_time: round(sprint.ticks / 20),
    };
}

// the zigzag and a held-out way with corners, as plain sprinting and the learner that plans on the way run them
function cornerData(name) {
    const course = build(name), way = new Way(course), { beats, settings } = readRule();
    return {
        name, width: course.blocks.width, length: course.blocks.length, cells: walls(course.blocks), goal: course.goal, far: round(way.left(course.start)),
        sprint: walk(course, way, each => tryRule(course, way, settings.plain, beats, 'plain', each)), best: walk(course, way, each => tryPlanner(course, way, { seed: 1 }, each)),
    };
}

function walls(blocks) {
    const cells = [];
    for (let x = 0; x < blocks.width; x++) for (let z = 0; z < blocks.length; z++) {
        const kind = blocks.get(x, FLOOR, z) ? 1 : blocks.get(x, FLOOR - 1, z) ? 0 : 2;
        if (kind) cells.push([x, z, kind]);
    }
    return cells;
}

const EIGHT = ['zigzag_tight', 'zigzag_long', 'zigzag_wide', 'bends_1', 'bends_2', 'bends_3', 'bends_4', 'bends_5'];

/** person.json as {course: {style: {'exact fast': {middle, count, ...}}}}. */
function hands(rows) {
    const found = {};
    for (const { course, style, hands: how, tapping, runs } of rows) {
        const times = runs.filter(run => run.arrived).map(run => round(run.ticks / 20));
        ((found[course] ??= {})[style] ??= {})[`${how} ${tapping}`] = { ...spread(times), tried: runs.length };
    }
    found.eight = {};
    for (const style of Object.keys(found[EIGHT[0]])) {
        found.eight[style] = {};
        for (const how of Object.keys(found[EIGHT[0]][style])) {
            const all = EIGHT.map(name => found[name][style][how]);
            found.eight[style][how] = { middle: round(all.reduce((sum, one) => sum + (one.middle ?? 0), 0)), count: all.reduce((sum, one) => sum + (one.count ?? 0), 0), tried: all.reduce((sum, one) => sum + one.tried, 0) };
        }
    }
    return found;
}

/** Every race in the real client: by course, then by style and hands. plans1 is the planner before it learned to turn round. */
function realRaces() {
    const list = readdirSync(RESULTS).filter(file => /^race-.*json$/.test(file)).flatMap(file => JSON.parse(readFileSync(path.join(RESULTS, file), 'utf8')));
    const found = {};
    for (const run of list) ((found[run.course] ??= {})[`${run.style === 'plans' && !run.hands ? 'plans1' : run.style} ${run.hands ?? 'exact'} ${run.tapping ?? 'fast'}`] ??= []).push(run);
    for (const styles of Object.values(found)) for (const [key, runs] of Object.entries(styles)) {
        const good = runs.filter(run => run.arrived);
        styles[key] = { ...spread(good.map(run => round(run.ticks / 20))), tried: runs.length, promised: middle(runs.filter(run => run.promised).map(run => round(run.promised / 20))), hits: middle(runs.map(run => run.hits)) };
    }
    return found;
}

function natural(rows) {
    if (!rows) return null;
    return [...new Set(rows.map(row => row.course))].map(course => {
        const mine = rows.filter(row => row.course === course);
        return { course, straight: Math.round(mine[0].runs[0].straight), styles: Object.fromEntries(mine.map(({ style, runs }) => [style, { ...spread(runs.filter(run => run.arrived).map(run => round(run.ticks / 20))), tried: runs.length, damage: Math.max(...runs.map(run => run.damage)), hits: middle(runs.map(run => run.hits)) }])) };
    });
}

/** The races by sight in the real client, over ground kept apart: [{course, styles: {walker: [seconds or null], sight: [...]}}]. */
function groundRaces() {
    const list = readdirSync(RESULTS).filter(file => /^race_ground-(7-|2\d).*json$/.test(file)).flatMap(file => JSON.parse(readFileSync(path.join(RESULTS, file), 'utf8')));
    return [...new Set(list.map(run => run.course))].map(course => ({
        course, styles: Object.fromEntries(['walker', 'sight'].map(style => [style, list.filter(run => run.course === course && run.style === style).map(run => ({ seconds: run.arrived ? round(run.ticks / 20) : null, hurt: Math.round(run.hurt), hits: run.hits }))])),
    }));
}

const CALM_STYLES = ['walker', 'hop', 'sight', 'easy', 'dangers'];

/** The runs over the ground that was copied last, and what they looked like: from the simulator, and from the real game. */
function calm() {
    const rows = ['second_natural', 'second_ridges'].flatMap(name => read(name) ?? []);
    const real = readdirSync(RESULTS).filter(file => /^race_calm-.*json$/.test(file)).flatMap(file => JSON.parse(readFileSync(path.join(RESULTS, file), 'utf8'))).filter(run => /^(29-|tunnel 4)/.test(run.course));
    const looks = (list) => Object.fromEntries(CALM_STYLES.map(style => [style, list.filter(run => run.style === style).map(run => run.look)]).filter(([, all]) => all.length).map(([style, all]) => [style, rates(added(all))]));
    const table = (list) => [...new Set(list.map(run => run.course))].map(course => ({ course, styles: Object.fromEntries(CALM_STYLES.map(style => {
        const mine = list.filter(run => run.course === course && run.style === style);
        const times = mine.filter(run => run.arrived).map(run => run.ticks / 20).sort((a, b) => a - b), n = times.length;
        return [style, { ...spread(times), middle: n ? (times[(n - 1) >> 1] + times[n >> 1]) / 2 : undefined, tried: mine.length, hurt: mine.filter(run => (run.damage ?? run.hurt) > 0).length }];
    })) }));
    const natural = rows.filter(run => !run.course.startsWith('tunnel')), ridges = rows.filter(run => run.course.startsWith('tunnel'));
    return { natural: table(natural), ridges: table(ridges), looks: { natural: looks(natural), ridges: looks(ridges), real: looks(real) }, real: table(real) };
}

const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const spread = (list) => list.length ? { middle: middle(list), low: Math.min(...list), high: Math.max(...list), count: list.length } : null;

/** One line for each course, with the spread of every way to play it. */
function table(rows) {
    return [...new Set(rows.map(row => row.course))].map(course => ({
        course, styles: Object.fromEntries(rows.filter(row => row.course === course).map(row => [row.style, { ...spread(row.runs.filter(run => run.arrived).map(run => round(run.ticks / 20))), tried: row.runs.length }])),
    }));
}

function main() {
    const [free, plain, advice, slow, held_out, compare, claims] = ['free', 'plain', 'advice', 'slow_fingers', 'held_out', 'compare', 'claims'].map(read);
    const needed = (told) => advice.filter(run => run.told === told).map(run => run.curve.find(([, ticks, arrived]) => arrived && ticks <= 95)?.[0] ?? null);
    const data = {
        courses: ['low', 'high', 'open', 'zigzag', 'gaps'].map(name => courseData(name, free, plain)),
        advice: { without: needed(false), told: needed(true) },
        pace: (() => {
            const course = build('low'), way = new Way(course), { beats, settings } = readRule();
            const tape = (runs) => pace(walk(course, way, each => playTape(course, way, runs.filter(run => run.course === 'low').sort((a, b) => a.best.score - b.best.score)[0].best, each)).path);
            return { limit: tape(free), slow: tape(slow), plain: pace(walk(course, way, each => tryRule(course, way, settings.plain, beats, 'plain', each)).path) };
        })(),
        slow: round(middle(slow.map(run => run.best.ticks)) / 20),
        held_out: table(held_out),
        corners: { held_out: table(read('corners_held_out')), others: table(read('corners_others')), replay: cornerData('bends_1'), behind: cornerData('open_behind') },
        races: realRaces(),
        hands: hands(read('person')),
        natural: natural(read('natural_held_out')),
        ground_tapes: read('compare_ground_11')?.map(({ place, what, ticks, own, climbed }) => ({ place, what, ticks, own, climbed })) ?? [],
        ground_races: groundRaces(),
        calm: calm(),
        compare: compare?.map(row => ({ course: row.course, tape: row.tape, ticks: row.ticks, worst: row.worst, own: row.own, turned: row.turned })) ?? [],
        claims: claims.filter(row => row.seed === 1),
    };
    const template = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'page.html'), 'utf8');
    writeFileSync(process.argv[2], template.replace('/*DATA*/null', () => JSON.stringify(data)));
    console.log(`${process.argv[2]}: ${Math.round(JSON.stringify(data).length / 1024)} KB of data`);
}

main();
