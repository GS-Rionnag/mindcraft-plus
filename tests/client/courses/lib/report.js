// Turns the rows of a run into a summary to read. Runs with an error are listed and counted, and are in no mean.

import { compareScores, deviation, mean } from './stats.js';

const fmt = (value, digits = 1) => value === null || value === undefined ? '-' : Number(value).toFixed(digits);
export const NORMAL_RATE = 20; // ticks in a second
const LEAST_FPS = 20;
const MORE_NODS = 0.5; // a run
const MORE_JITTER = 0.5; // a second
const MORE_TURNING = 0.1; // of what the first turns
const signed = (value) => (value > 0 ? '+' : '') + fmt(value);

/**
 * Why a run says nothing about the candidate's playing, or null when it does.
 * @param {Object} row - the result of runJob.
 * @param {Object} seen - what else happened: connections (lost and made again), touched (by someone at the computer),
 *   fps, mspt (how long the world took for a tick) and rate (ticks a second it should do).
 */
export function errorOf(row, { connections = 0, touched = null, fps = 60, mspt = 0, rate = NORMAL_RATE }) {
    if (/agent process restarted|agent not in game/.test(row.note)) return 'the bot crashed';
    if (connections > 0) return 'the bot lost its connection';
    if (/build problems/.test(row.note)) return row.note.slice(0, 200);
    if (touched) return `someone used the game's window (${touched})`;
    if (mspt > 0.9 * 1000 / rate) return `the PC was too slow: ${mspt.toFixed(0)} ms for a tick`;
    if (fps < LEAST_FPS) return `the PC was too slow: ${fps.toFixed(0)} frames a second`;
    return null;
}

/** The mean of what the rows have under a key. */
function average(rows, key, digits = 1) {
    const known = rows.map(row => row[key]).filter(value => value !== null && value !== undefined);
    return known.length ? fmt(mean(known), digits) : '-';
}

function table(header, rows) {
    const line = (cells) => `| ${cells.map(cell => String(cell).replaceAll('|', '/')).join(' | ')} |`;
    return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}

/** What a row has under a key, for two candidates: a pair of lists for each course. */
function pairs(rows, courses, first, second, key) {
    const of = (candidate, course) => rows.filter(row => row.candidate === candidate && row.course === course).map(row => row[key]);
    return courses.map(course => [of(first, course), of(second, course)]);
}

const chance = (p) => p < 0.001 ? 'under 0.001' : fmt(p, 3);
const interval = ({ low, high }) => `${signed(low)} to ${signed(high)}`;

/**
 * How a candidate moves its head beside the first, where both get there.
 * @returns {{problem: string | null, says: string, known: boolean}} problem is in what way it moves it more. known is
 *   false when there is too little to tell that it does not nod more.
 */
function headBeside(rows, courses, first, name, limit) {
    const known = rows.filter(row => row.nods !== null && row.nods !== undefined);
    const bad = (problem) => ({ problem, says: problem, known: true });
    const told = (result) => !!result && result.verdict !== 'too few runs';
    const compare = (key) => compareScores(pairs(known.filter(row => row.success), courses, first, name, key), limit);
    // with no course that both pass, all the runs have to do for the nods. How far it turned says nothing then
    const nods = compare('nods') ?? compareScores(pairs(known, courses, first, name, 'nods'), limit);
    if (nods && (nods.difference >= MORE_NODS || nods.verdict === 'better')) return bad(`it nods more, ${signed(nods.difference)} a run`);
    const turned = compare('turned');
    if (turned?.verdict === 'better' && turned.difference > MORE_TURNING * mean(known.filter(row => row.candidate === first && row.success).map(row => row.turned)))
        return bad(`it turns its head more, ${signed(turned.difference)}° a run`);
    const shaking = compare('jitter');
    if (shaking?.verdict === 'better' && shaking.difference > MORE_JITTER) return bad(`its view jitters more, ${signed(shaking.difference)} a second`);
    if (!told(nods)) return { problem: null, says: 'not known', known: false };
    return { problem: null, says: told(turned) && told(shaking) ? 'no worse' : 'nods no more, the rest not known', known: true };
}

/** One row of the comparison: a candidate against the first. */
function comparison(rows, courses, first, name, limit) {
    const valid = rows.filter(row => !row.error);
    const score = compareScores(pairs(valid, courses, first, name, 'score'), limit);
    if (!score) return [name, '-', '-', '-', 'no course was run by both', '-', '-'];
    // runs with an error are in no mean, so who has them where it is hard would look good for it. Whose fault they are cannot
    // be told: a mod can bring the game down, slow the PC, or take its own input for the owner's
    // and course by course, as errors of the first elsewhere do not make up for those on the hard one
    const errors = (candidate, course) => rows.filter(row => row.candidate === candidate && row.course === course && row.error).length;
    const erring = (one, other) => courses.filter(course => errors(one, course) > errors(other, course))
        .map(course => `${errors(one, course)} on ${course}, where ${other} had ${errors(other, course)}`).join('; ');
    const more = erring(name, first), fewer = erring(first, name);
    const has = (candidate, course) => valid.some(row => row.candidate === candidate && row.course === course);
    const missing = courses.filter(course => has(first, course) && !has(name, course));
    let verdict = `**${score.verdict}**`;
    const unsettled = more ? `it had more errors: ${more}` : missing.length ? `it has no valid run of ${missing.join(', ')}` : null;
    if (score.verdict !== 'worse' && unsettled) verdict = `**not settled: ${unsettled}** (${score.verdict} otherwise)`;
    if (score.verdict === 'worse' && fewer && !more) verdict = `**not settled: ${first} had more errors: ${fewer}** (worse otherwise)`;
    const time = compareScores(pairs(valid.filter(row => row.success), courses, first, name, 'time'), limit);
    const head = headBeside(valid, courses, first, name, limit);
    if (score.verdict === 'better' && !unsettled) {
        if (head.problem) verdict = `**not better: ${head.problem}** (better otherwise)`;
        else if (!head.known) verdict += ', but how it moves its head is not known';
    }
    const but = head.problem ?? unsettled;
    const faster = !time ? '-' : `${signed(time.difference)} s (${interval(time)}), ${{ better: 'slower', worse: 'faster' }[time.verdict] ?? time.verdict}${time.verdict === 'worse' && but ? `, but ${but}` : ''}`;
    return [name, signed(score.difference), interval(score), chance(score.p), verdict, faster, head.says];
}

/** @param {Object} run - what results.json holds: {when, suite, courses, candidates, options, minutes, rows}. */
export function summarize({ when, suite, courses, candidates, options, minutes, rows }) {
    const names = candidates.map(({ name }) => name);
    const valid = rows.filter(row => !row.error);
    const of = (name, course) => valid.filter(row => row.candidate === name && (!course || row.course === course));
    const text = [`# ${suite}, ${when}`, ''];
    for (const { name, from, commit, changed, src, mod } of candidates)
        text.push(`- **${name}**: ${from}, commit ${commit ?? 'unknown'}${changed?.length ? ` with ${changed.length} changed files` : ''} (src ${src}, mod ${mod})`);
    text.push('', `${rows.length} runs in ${fmt(minutes)} minutes, ${fmt(rows.length / minutes * 60, 0)} an hour. Tick rate ${options.tick_rate}${options.tick_rate === NORMAL_RATE ? '' : ', so not to be compared with runs at 20'}, ` +
        `${options.patience ? `giving up after ${options.patience} tries that ended alike` : 'never giving up'}.`, '');

    text.push(table(['candidate', 'runs', 'errors', 'success', 'score', 'deaths', 'damage/run', 'still s/run', 'time s of successes', 'turned °/run', 'nods/run', 'jitter/s'], names.map(name => {
        const mine = of(name);
        const wins = mine.filter(row => row.success);
        return [name, mine.length, rows.filter(row => row.candidate === name && row.error).length, mine.length ? `${wins.length}/${mine.length}` : '-',
            // each course counts the same, however many of its runs had errors
            mine.length ? fmt(mean(courses.filter(course => of(name, course).length).map(course => mean(of(name, course).map(row => row.score))))) : '-',
            mine.reduce((sum, row) => sum + row.deaths, 0), fmt(mean(mine.map(row => row.damage))), fmt(mean(mine.map(row => row.still))),
            wins.length ? fmt(mean(wins.map(row => row.time))) : '-', average(mine, 'turned', 0), average(mine, 'nods'), average(mine, 'jitter')];
    })), '');

    if (names.length > 1) {
        const [first, ...others] = names;
        const limit = 0.05 / others.length; // the more that are tried, the sooner one of them is lucky
        text.push(`## Compared with ${first}`, '',
            table(['candidate', 'score difference', 'rough interval', 'chance by luck alone', 'verdict', 'time of successes', 'head'],
                others.map(name => comparison(rows, courses, first, name, limit))), '',
            `The verdict is on the score, over the courses both have runs of. A candidate with more errors of any kind than ${first} on any course, or without a valid run of a course that ${first} has, is not called better. "No difference shown" does not mean that there is none. "Too few runs" means that not even the clearest result could have been told from luck. The real difference lies outside the interval in about 15 of 100 comparisons with 4 runs of one course, and in 8 with 8 runs of three.`, '',
            'A candidate that nods more is not called better, nor one that turns its head clearly more, or whose view clearly jitters more, on the courses both pass.', '');
    }

    text.push('## Per course', '', 'Successes of runs, the mean score ± standard deviation, and the mean time of the successes or how near the failures got. A nod is the view going down and up again, or up and down, by 15° or more with nothing done there. Jitter is how often in a second the view turned back after less than 2°, and then moved less than 2° again.', '',
        table(['course', ...names], courses.map(course => [course, ...names.map(name => {
            const mine = of(name, course);
            if (!mine.length) return '-';
            const wins = mine.filter(row => row.success);
            const scores = mine.map(row => row.score);
            const detail = wins.length ? `${fmt(mean(wins.map(row => row.time)))} s` : mine[0].items_wanted ? `${fmt(mean(mine.map(row => row.items)))} of ${mine[0].items_wanted} items`
                : mine[0].closest === null ? '' : `${fmt(mean(mine.map(row => row.closest)))} of ${mine[0].start_distance} blocks left`;
            const deaths = mine.reduce((sum, row) => sum + row.deaths, 0);
            return `${wins.length}/${mine.length}, ${fmt(mean(scores))} ± ${fmt(deviation(scores))}${detail && ', '}${detail}${deaths ? `, ${deaths} deaths` : ''}, turned ${average(mine, 'turned', 0)}°, ${average(mine, 'nods')} nods, jitter ${average(mine, 'jitter')}`;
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
