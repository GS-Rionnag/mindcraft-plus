// Keeps the record of the rounds in which one thing was trained: rounds/<thing>.md, which goes into git. Every race adds a
// section with what was tried and how it did. What was learnt is written by whoever ran the round.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { signed } from './judge.js';

const LEARNT = '**Learnt:** _not written yet_';

const begin = (thing) => `# ${thing}: what was tried

Read this before a round, and write in it after one. The tables come from \`run.js --round ${thing}\`. The rest is by hand.

## What is known

_Nothing yet. Keep here, in a few lines, what the next round has to know: what works, what was tried in vain and why, and what
nobody has tried._
`;

const cell = (text) => String(text ?? '-').replaceAll('|', '/').replace(/\s+/g, ' ');
// this goes into git, so no folders of somebody's PC
const place = (from) => cell(/[\\/]/.test(from) && /^([a-z]:|[\\/.])/i.test(from) ? from.split(/[\\/]/).filter(part => part).at(-1) : from);
const plain = (text) => text.replaceAll('*', '');

/**
 * The section of a race.
 * @param {Object} run - what results.json holds, and compared, as compareAll gives it.
 * @param {Object | null} exam - the same of the exam, if there was one.
 */
export function roundText(number, run, exam) {
    const [first] = run.candidates;
    const compared = new Map(run.compared.map(one => [one.name, one]));
    const examined = new Map(exam ? exam.compared.map(one => [one.name, one]) : []);
    const code = ({ from, commit, changed, src, mod }) => `${from === 'base' ? '' : `${place(from)}, `}commit ${commit ?? 'unknown'}${changed?.length ? ` and ${changed.length} changed files` : ''}, src ${src}, mod ${mod}`;
    const rows = run.candidates.slice(1).map(candidate => {
        const { verdict, time } = compared.get(candidate.name);
        const tested = examined.get(candidate.name);
        return [candidate.name, candidate.by, candidate.idea, plain(verdict), time ? `${signed(time.difference, 2)} s` : '-', tested ? plain(tested.verdict) : '-', code(candidate)];
    });
    const line = (cells) => `| ${cells.map(cell).join(' | ')} |`;
    const errors = run.rows.filter(row => row.error).length;
    return [`## Round ${number}, ${run.when.slice(0, 10)}`, '',
        `Against ${first.name} (${code(first)}). ${run.courses.join(', ')}; ${run.rows.length} runs, ${errors} with an error.` +
        `${exam ? ` The exam was ${exam.courses.join(', ')}, made after the candidates were frozen.` : ' No exam.'}`, '',
        line(['idea', 'by', 'what it does', 'verdict', 'time', 'exam', 'code']), line(Array(7).fill('---')), ...rows.map(line), '', LEARNT, ''].join('\n');
}

/** Adds a race to the record of a thing, and says which round it is. */
export function addRound(file, thing, run, exam) {
    const text = existsSync(file) ? readFileSync(file, 'utf8').replaceAll('\r\n', '\n') : begin(thing);
    const number = (text.match(/^## Round \d+/gm) ?? []).length + 1;
    writeFileSync(file, `${text.trimEnd()}\n\n${roundText(number, run, exam)}`);
    return number;
}
