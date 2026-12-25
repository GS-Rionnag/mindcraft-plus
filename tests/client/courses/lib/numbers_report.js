// Writes the numbers behind the runs of a race: a page for each course to read, and a file for a page or a program.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readRun, recordedOf } from './moments_report.js';
import { lossesOf, numbersOf, say, tableOf } from './numbers.js';

const cell = (text) => String(text).replaceAll('|', '/');

/**
 * Writes numbers/<course>.md with a text for each candidate, the largest loss first, and a table of all of them. numbers/<course>.json
 * holds the same for a program, without the curves: numbersOf makes those again from the recording.
 * @param {string} out - the folder of the results.
 * @param {Object} run - what results.json holds.
 */
export function writeNumbers(out, { candidates, courses, rows }) {
    const recorded = recordedOf(out);
    const dir = path.join(out, 'numbers');
    mkdirSync(dir, { recursive: true });
    for (const course of courses) {
        const all = candidates.map(({ name }) => {
            const mine = rows.filter(row => row.course === course && row.candidate === name && !row.error && recorded(row));
            // how a run went that did not get there says little about speed, so those are only read when there are no others
            const wins = mine.filter(row => row.success);
            const runs = (wins.length ? wins : mine).map(row => {
                const { ticks, happenings, goal } = readRun(out, row);
                return { repeat: row.repeat, numbers: numbersOf(ticks, happenings, { goal }) };
            }).filter(({ numbers }) => numbers);
            return { name, failed: !wins.length, of: mine.length, runs };
        }).filter(({ runs }) => runs.length);
        if (!all.length) continue;
        const text = [`# ${course}: the numbers`, '',
            'The time to the goal decides which version is better. These numbers say where it went, and what is worth trying. A cause is a guess from the keys and what the body did just before.', ''];
        for (const { name, failed, of, runs } of all) {
            text.push(`## ${name}`, '');
            if (failed) text.push(`None of ${of} runs got there, so this is about how far they came.`, '');
            else if (runs.length < of) text.push(`About the ${runs.length} of ${of} runs that got there.`, '');
            text.push(say(runs.map(({ numbers }) => numbers)), '');
        }
        const tables = all.map(({ runs }) => new Map(tableOf(runs.map(({ numbers }) => numbers)).map(({ area, name, value }) => [`${area} | ${name}`, value])));
        const lines = [...new Set(tables.flatMap(table => [...table.keys()]))].sort((a, b) => a.split(' | ')[0] < b.split(' | ')[0] ? -1 : a.split(' | ')[0] > b.split(' | ')[0] ? 1 : 0);
        text.push('## All numbers', '', `| | | ${all.map(({ name }) => name).join(' | ')} |`, `| ${Array(all.length + 2).fill('---').join(' | ')} |`,
            ...lines.map(line => `| ${line} | ${tables.map(table => cell(table.get(line) ?? '-')).join(' | ')} |`), '');
        writeFileSync(path.join(dir, `${course}.md`), text.join('\n'));
        writeFileSync(path.join(dir, `${course}.json`), JSON.stringify(all.map(({ name, runs }) => ({ candidate: name, table: tableOf(runs.map(({ numbers }) => numbers)), losses: lossesOf(runs.map(({ numbers }) => numbers)),
            runs: runs.map(({ repeat, numbers: { moving: { by_tick: _, ...moving }, ...rest } }) => ({ repeat, moving, ...rest })) }))));
    }
}
