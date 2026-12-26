// What went wrong in a set of days, by chapter, and in how many of the days. The first of the list are what to work on next.
//   node tests/client/courses/big/faults.js results/<name>/recordings [--most 15]

import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { list, readRecording } from '../../recording/store.js';
import { KINDS, findMoments } from '../lib/moments.js';
import { CHAPTERS } from './index.js';

const FAILED = /^(You (cannot|could not|looked around and see no |looked all around and (do not )?see |do not see any )|There is no |Crafting \w+ takes |The \w+ is in your inventory and not in your hotbar|\w+ is not a command|\w+ has no param |Param |The command )/;
const WEIGHTS = { died: 400, stuck: 300, ended: 200, failed: 20 }; // of what an odd moment is not. Theirs are 1 to 10

/** What a report says went wrong, without the numbers and names, so that two of the same fault are the same text. Null when it went well. */
export function failureOf(report) {
    const all = report.replace(/^SYSTEM: /, '').replace(/^Action output:\s*/, '').trim();
    // of several steps only the last can have failed
    const said = all.startsWith('What came of your ') ? all.match(/^\d+\. .*?FAILED\. (.*)/m)?.[1] ?? '' : all;
    if (!FAILED.test(said)) return null;
    // a recipe is told first, and then what was wrong
    const [first, second] = said.split(/(?<=[.:]) /);
    return (/^Crafting/.test(first) && second ? second : first).replace(/\(?-?\d+(\.\d+)?(, -?\d+(\.\d+)?)*\)?/g, '#').replace(/[.:]$/, '');
}

/** @param {{run, rows, events}[]} days - as readRecording gives them. @returns {{chapter, kind, what, days, times, weight, example: {id, n}}[]} the worst first */
export function faultsOf(days) {
    const groups = new Map();
    const add = ({ run }, n, kind, what, weight) => {
        const chapter = run.chapters.findLast(({ from }) => from <= n)?.id ?? 'house';
        const key = [chapter, kind, what].join('|');
        const group = groups.get(key) ?? { chapter, kind, what, seen: new Set(), times: 0, weight: 0, example: { id: run.id, n } };
        group.seen.add(run.id);
        group.times++;
        group.weight += weight;
        groups.set(key, group);
    };
    for (const day of days) {
        const { run, rows, events } = day;
        for (const { kind, n, text } of events) {
            if (kind === 'died') add(day, n, 'died', 'died', WEIGHTS.died);
            if (kind === 'stuck') add(day, n, 'stuck', text, WEIGHTS.stuck);
            const failure = kind === 'report' && failureOf(text);
            if (failure) add(day, n, 'failed', failure, WEIGHTS.failed);
        }
        // died twice and stuck are there already
        if (!/^(home$|went on to |stuck$|died twice$)/.test(run.result)) add(day, rows.length - 1, 'ended', run.result, WEIGHTS.ended);
        for (const { kind, from, to } of findMoments(rows, events)) {
            const { name, each, second } = KINDS[kind];
            if (kind !== 'died') add(day, from, kind, name, each + second * (to - from + 1) / 20); // which the events have
        }
    }
    // in every day a little is worse than much in one
    return [...groups.values()].map(({ seen, weight, ...group }) => ({ ...group, days: seen.size, weight: weight / days.length * seen.size / days.length })).sort((a, b) => b.weight - a.weight);
}

/** The chapters that came in none of the days. */
export const neverCame = (days) => CHAPTERS.map(({ id }) => id).filter(id => !days.some(({ run }) => run.chapters.some(chapter => chapter.id === id)));

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
    const argv = yargs(hideBin(process.argv)).option('most', { type: 'number', default: 15 }).demandCommand(1).strict().parse();
    const left_out = [];
    const days = list(path.resolve(String(argv._[0]))).flatMap(dir => {
        // without chapters all its faults would be of the first, and without rows there is nothing to read
        try {
            const day = readRecording(dir);
            if (day.run.ended !== null && day.rows.length) return [day];
        } catch (error) {
            console.error(`${path.basename(dir)}: ${error.message}`);
        }
        left_out.push(path.basename(dir));
        return [];
    });
    if (left_out.length) console.log(`Left out, as they broke off: ${left_out.join(', ')}`);
    console.log(`${days.length} days: ${days.map(({ run }) => run.result).join(', ')}`);
    for (const { chapter, what, days: in_days, times, example } of faultsOf(days).slice(0, argv.most)) console.log(`  ${chapter.padEnd(8)} in ${in_days} of ${days.length} days, ${String(times).padStart(3)} times: ${what} (${example.id}, row ${example.n})`);
    console.log(`Never came: ${neverCame(days).join(', ') || 'nothing'}`);
}
