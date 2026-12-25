// Turns the rows of a run into a summary to read. Runs with an error are listed and counted, and are in no mean.

import { compareScores, deviation, mean } from './stats.js';

const fmt = (value, digits = 1) => value === null || value === undefined ? '-' : Number(value).toFixed(digits);
export const NORMAL_RATE = 20; // ticks in a second
const LEAST_FPS = 20;
const CRASH = /^the bot /;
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

/** In what way a candidate moves its head more than the first where both get there, or null. */
function headProblem(rows, courses, first, name, limit) {
    const known = rows.filter(row => row.nods !== null && row.nods !== undefined);
    const compare = (key) => compareScores(pairs(known.filter(row => row.success), courses, first, name, key), limit);
    // with no course that both pass, all the runs have to do for the nods. How far it turned says nothing then
    const nods = compare('nods') ?? compareScores(pairs(known, courses, first, name, 'nods'), limit);
    if (nods && (nods.difference >= MORE_NODS || nods.verdict === 'better')) return `it nods more, ${signed(nods.difference)} a run`;
    const turned = compare('turned');
    if (turned?.verdict === 'better' && turned.difference > MORE_TURNING * mean(known.filter(row => row.candidate === first && row.success).map(row => row.turned)))
        return `it turns its head more, ${signed(turned.difference)}° a run`;
    const shaking = compare('jitter');
    if (shaking?.verdict === 'better' && shaking.difference > MORE_JITTER) return `its view jitters more, ${signed(shaking.difference)} a second`;
    return null;
}

/** One row of the comparison: a candidate against the first. */
function comparison(rows, courses, first, name, limit) {
    const valid = rows.filter(row => !row.error);
    const score = compareScores(pairs(valid, courses, first, name, 'score'), limit);
    if (!score) return [name, '-', '-', '-', 'no course was run by both', '-', '-'];
    // runs that crashed are in no mean, so a bot that crashes where it is hard would look good for it
    const crashes = (candidate) => rows.filter(row => row.candidate === candidate && CRASH.test(row.error ?? '')).length;
    const more = crashes(name) - crashes(first);
    let verdict = `**${score.verdict}**`;
    if (score.verdict !== 'worse' && more > 0) verdict = `**not settled: it crashed ${crashes(name)} times** (${score.verdict} otherwise)`;
    if (score.verdict === 'worse' && more < 0) verdict = `**not settled: ${first} crashed ${crashes(first)} times** (worse otherwise)`;
    const time = compareScores(pairs(valid.filter(row => row.success), courses, first, name, 'time'), limit);
    const head = headProblem(valid, courses, first, name, limit);
    if (score.verdict === 'better' && head && more <= 0) verdict = `**not better: ${head}** (better otherwise)`;
    const faster = !time ? '-' : `${signed(time.difference)} s (${interval(time)}), ${{ better: 'slower', worse: 'faster' }[time.verdict] ?? time.verdict}${time.verdict === 'worse' && head ? `, but ${head}` : ''}`;
    return [name, signed(score.difference), interval(score), chance(score.p), verdict, faster, head ?? 'no worse'];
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
            table(['candidate', 'score difference', '95% interval', 'chance by luck alone', 'verdict', 'time of successes', 'head'],
                others.map(name => comparison(rows, courses, first, name, limit))), '',
            'The verdict is on the score alone, over the courses both have runs of. "No difference shown" does not mean that there is none. "Too few runs" means that not even the clearest result could have been told from luck.', '',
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
