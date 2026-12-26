// Tells how often the judge calls one side better or worse by luck alone, and whether one side of a race has an advantage. It takes a race of
// the same code against itself:
//   node tests/client/courses/run.js --suite round --candidates a=.,b=. --repeats 32 --name same-code
//   node tests/client/courses/luck.js results/same-code [--races 1000] [--runs 3,4,8]
// The races it judges are drawn from those runs, with the sides given by chance. No game opens.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { seeded } from '../../challenges/lib/cell.js';
import { compareAll } from './lib/judge.js';
import { compareScores, mean } from './lib/stats.js';

/** One race drawn from the rows, each of which is used at most once. The sides are told to be other code, or the judge would know. */
export function drawRace({ rows, courses, options }, runs, rng) {
    const drawn = courses.flatMap(course => {
        const of = rows.filter(row => row.course === course && !row.error);
        for (let i = of.length - 1; i > 0; i--) {
            const k = rng.int(0, i);
            [of[i], of[k]] = [of[k], of[i]];
        }
        return of.slice(0, 2 * runs).map((row, i) => ({ ...row, candidate: 'ab'[i % 2], repeat: i >> 1 }));
    });
    return { rows: drawn, courses, options, candidates: ['a', 'b'].map(name => ({ name, src: name, mod: '', rest: '' })) };
}

/** @returns {Object} how many of the races ended in each kind of verdict of judge.js. */
export function countLuck(run, runs, races, seed = 1) {
    const rng = seeded(seed), counts = {};
    for (let i = 0; i < races; i++) {
        const [{ kind }] = compareAll(drawRace(run, runs, rng));
        counts[kind] = (counts[kind] ?? 0) + 1;
    }
    return counts;
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
    const argv = yargs(hideBin(process.argv)).option('races', { type: 'number', default: 1000 }).option('runs', { type: 'string', default: '3,4,8' }).option('seed', { type: 'number', default: 1 }).demandCommand(1).strict().parse();
    const run = JSON.parse(readFileSync(path.join(path.resolve(String(argv._[0])), 'results.json'), 'utf8'));
    const valid = run.rows.filter(row => !row.error);
    const [first, second] = run.candidates.map(({ name }) => name);
    const of = (name, course, key) => valid.filter(row => row.candidate === name && row.course === course && (key !== 'time' || row.success)).map(row => row[key]);
    console.log(`${valid.length} runs. ${second} less ${first}:`);
    for (const key of ['time', 'damage']) {
        for (const course of run.courses) {
            const pair = [of(first, course, key), of(second, course, key)];
            const told = compareScores([pair]);
            if (told) console.log(`  ${key} ${course.padEnd(16)} ${mean(pair[0]).toFixed(2)} and ${mean(pair[1]).toFixed(2)}, ${told.difference.toFixed(3)} (${told.low.toFixed(3)} to ${told.high.toFixed(3)}), by luck ${told.p.toFixed(3)}`);
        }
        const all = compareScores(run.courses.map(course => [of(first, course, key), of(second, course, key)]));
        if (all) console.log(`  ${key} on all courses  ${all.difference.toFixed(3)} (${all.low.toFixed(3)} to ${all.high.toFixed(3)}), by luck ${all.p.toFixed(3)}`);
    }
    console.log(`  went wrong: ${[first, second].map(name => `${name} ${valid.filter(row => row.candidate === name && !row.success).length}`).join(', ')}`);
    for (const runs of argv.runs.split(',').map(Number)) {
        const counts = countLuck(run, runs, argv.races, argv.seed);
        const share = (kind) => `${kind} ${(100 * (counts[kind] ?? 0) / argv.races).toFixed(1)}`;
        console.log(`${runs} runs a side, of 100 races: ${share('better')}, ${share('worse')}, both ${(100 * ((counts.better ?? 0) + (counts.worse ?? 0)) / argv.races).toFixed(1)}. All: ${JSON.stringify(counts)}`);
    }
}
