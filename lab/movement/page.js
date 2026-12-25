// Makes the page for the owner from everything in results/movement-lab. One file, no network.
//
// node lab/movement/page.js out.html

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { FLOOR, build } from './courses.js';
import { tryPlanner } from './corners.js';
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
    const races = ['low', 'high', 'open', 'zigzag', 'gaps', 'low_narrow', 'bends_1', 'bends_2'].flatMap(name => read(`race-${name}`) ?? []);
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
        corners: { held_out: table(read('corners_held_out')), others: table(read('corners_others')), replay: cornerData('bends_1') },
        races: [...new Set(races.map(run => run.course))].map(course => ({
            course, title: TITLES[course]?.[0] ?? { low_narrow: 'Narrow low corridor (never practised)', bends_1: 'Corners 1 (never practised)', bends_2: 'Corners 2 (never practised)' }[course],
            styles: Object.fromEntries(['plain', 'learned', 'plans'].filter(style => races.some(run => run.course === course && run.style === style)).map(style => {
                const runs = races.filter(run => run.course === course && run.style === style), good = runs.filter(run => run.arrived);
                return [style, { ...spread(good.map(run => round(run.ticks / 20))), tried: runs.length, promised: middle(runs.map(run => round(run.promised / 20))), hits: middle(runs.map(run => run.hits)), hurt: runs.reduce((sum, run) => sum + run.hurt, 0) }];
            })),
        })),
        compare: compare?.map(row => ({ course: row.course, tape: row.tape, ticks: row.ticks, worst: row.worst, own: row.own, turned: row.turned })) ?? [],
        claims: claims.filter(row => row.seed === 1),
    };
    const template = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'page.html'), 'utf8');
    writeFileSync(process.argv[2], template.replace('/*DATA*/null', () => JSON.stringify(data)));
    console.log(`${process.argv[2]}: ${Math.round(JSON.stringify(data).length / 1024)} KB of data`);
}

main();
