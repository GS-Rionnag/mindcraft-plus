// Turns the rows of a run into a summary to read. Runs with an error are listed and counted, and are in no mean.

import { compareScores, deviation, mean } from './stats.js';

const fmt = (value, digits = 1) => value === null || value === undefined ? '-' : Number(value).toFixed(digits);
const signed = (value) => (value > 0 ? '+' : '') + fmt(value);

function table(header, rows) {
    const line = (cells) => `| ${cells.map(cell => String(cell).replaceAll('|', '/')).join(' | ')} |`;
    return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}

/** The scores of two candidates, a pair for each course. */
export function scoresBy(rows, courses, first, second) {
    const of = (candidate, course) => rows.filter(row => !row.error && row.candidate === candidate && row.course === course).map(row => row.score);
    return courses.map(course => [of(first, course), of(second, course)]);
}

/** @param {Object} run - what results.json holds: {when, suite, courses, candidates, options, minutes, rows}. */
export function summarize({ when, suite, courses, candidates, options, minutes, rows }) {
    const names = candidates.map(({ name }) => name);
    const valid = rows.filter(row => !row.error);
    const of = (name, course) => valid.filter(row => row.candidate === name && (!course || row.course === course));
    const text = [`# ${suite}, ${when}`, ''];
    for (const { name, from, commit, changed, src, mod } of candidates)
        text.push(`- **${name}**: ${from}, commit ${commit ?? 'unknown'}${changed?.length ? ` with ${changed.length} changed files` : ''} (src ${src}, mod ${mod})`);
    text.push('', `${rows.length} runs in ${fmt(minutes)} minutes, ${fmt(rows.length / minutes * 60, 0)} an hour. Tick rate ${options.tick_rate}${options.tick_rate === 20 ? '' : ', so not to be compared with runs at 20'}, ` +
        `${options.patience ? `giving up after ${options.patience} tries that ended alike` : 'never giving up'}.`, '');

    text.push(table(['candidate', 'runs', 'errors', 'success', 'score', 'deaths', 'damage/run', 'still s/run', 'time s of successes'], names.map(name => {
        const mine = of(name);
        const wins = mine.filter(row => row.success);
        return [name, mine.length, rows.filter(row => row.candidate === name && row.error).length, mine.length ? `${wins.length}/${mine.length}` : '-',
            // each course counts the same, however many of its runs had errors
            mine.length ? fmt(mean(courses.filter(course => of(name, course).length).map(course => mean(of(name, course).map(row => row.score))))) : '-',
            mine.reduce((sum, row) => sum + row.deaths, 0), fmt(mean(mine.map(row => row.damage))), fmt(mean(mine.map(row => row.still))),
            wins.length ? fmt(mean(wins.map(row => row.time))) : '-'];
    })), '');

    if (names.length > 1) {
        const [first, ...others] = names;
        const limit = 0.05 / others.length; // the more that are tried, the sooner one of them is lucky
        text.push(`## Compared with ${first}`, '',
            table(['candidate', 'score difference', '95% interval', 'chance by luck alone', 'verdict'], others.map(name => {
                const result = compareScores(scoresBy(rows, courses, first, name), limit);
                if (!result) return [name, '-', '-', '-', 'no course was run by both'];
                return [name, signed(result.difference), `${signed(result.low)} to ${signed(result.high)}`, result.p < 0.001 ? 'under 0.001' : fmt(result.p, 3), `**${result.verdict}**`];
            })), '',
            'The verdict is on the score alone. "No difference shown" does not mean that there is none. "Too few runs" means that not even the clearest result could have been told from luck.', '');
    }

    text.push('## Per course', '', 'Successes of runs, the mean score ± standard deviation, and the mean time of the successes or how near the failures got.', '',
        table(['course', ...names], courses.map(course => [course, ...names.map(name => {
            const mine = of(name, course);
            if (!mine.length) return '-';
            const wins = mine.filter(row => row.success);
            const scores = mine.map(row => row.score);
            const detail = wins.length ? `${fmt(mean(wins.map(row => row.time)))} s` : mine[0].items_wanted ? `${fmt(mean(mine.map(row => row.items)))} of ${mine[0].items_wanted} items`
                : mine[0].closest === null ? '' : `${fmt(mean(mine.map(row => row.closest)))} of ${mine[0].start_distance} blocks left`;
            const deaths = mine.reduce((sum, row) => sum + row.deaths, 0);
            return `${wins.length}/${mine.length}, ${fmt(mean(scores))} ± ${fmt(deviation(scores))}${detail && ', '}${detail}${deaths ? `, ${deaths} deaths` : ''}`;
        })])), '');

    const errors = rows.filter(row => row.error);
    if (errors.length) text.push('## Errors', '', 'Runs that say nothing about how well a candidate plays, though a crash may well be its own fault.', '',
        table(['candidate', 'course', 'repeat', 'what went wrong'], errors.map(row => [row.candidate, row.course, row.repeat + 1, row.error])), '');

    const failures = [];
    for (const name of names) for (const course of courses) {
        const lost = of(name, course).filter(row => !row.success);
        if (lost.length) failures.push([name, course, `${lost.length}`, (lost[0].note || '-').replace(/\s+/g, ' ').slice(0, 220)]);
    }
    if (failures.length) text.push('## Failed runs', '', table(['candidate', 'course', 'runs', 'what the first of them ended with'], failures), '');
    return text.join('\n');
}
