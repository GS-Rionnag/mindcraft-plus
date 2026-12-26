// Turns the rows of a run into a summary to read. Runs with an error are listed and counted, and are in no mean.

import { beyondHuman } from './limits.js';
import { compareAll, signed } from './judge.js';
import { company } from './schedule.js';
import { deviation, mean } from './stats.js';

const fmt = (value, digits = 1) => value === null || value === undefined ? '-' : Number(value).toFixed(digits);
export const NORMAL_RATE = 20; // ticks in a second
const LEAST_FPS = 20;
const LEAST_TICKS = 18; // a second, of the client
const UNLIKE = 0.15; // of the games, by which the company of two candidates may differ

/**
 * Why a run says nothing about the candidate's playing, or null when it does.
 * @param {Object} row - the result of runJob.
 * @param {Object} seen - what else happened: connections (lost and made again), touched (by someone at the computer),
 *   fps, mspt (how long the world took for a tick), rate (ticks a second it should do) and ticks (a second that the client did).
 */
export function errorOf(row, { connections = 0, touched = null, fps = 60, mspt = 0, rate = NORMAL_RATE, ticks = null }) {
    if (/agent process restarted|agent not in game/.test(row.note)) return 'the bot crashed';
    if (connections > 0) return 'the bot lost its connection';
    if (/build problems/.test(row.note)) return row.note.slice(0, 200);
    if (touched) return `someone used the game's window (${touched})`;
    if (mspt > 0.9 * 1000 / rate) return `the PC was too slow: ${mspt.toFixed(0)} ms for a tick`;
    if (fps < LEAST_FPS) return `the PC was too slow: ${fps.toFixed(0)} frames a second`;
    if (ticks !== null && ticks < LEAST_TICKS) return `the PC was too slow: the client did ${ticks.toFixed(1)} ticks a second`;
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

const chance = (p) => p < 0.001 ? 'under 0.001' : fmt(p, 3);
const interval = ({ low, high }) => `${signed(low)} to ${signed(high)}`;

function comparisonRow({ name, kind, verdict, score, place, time, faster, but, looks }) {
    if (kind === 'none') return [name, verdict, '-', '-', '-', '-', '-'];
    return [name, verdict, chance(place.p), `${signed(place.difference)} (${interval(place)})`, signed(score.difference),
        !time ? '-' : `${signed(time.difference, 2)} s (${interval(time)}), ${{ better: 'slower', worse: 'faster' }[time.verdict] ?? time.verdict}${faster && but ? `, but ${but}` : ''}`, looks];
}

/** What each candidate had of the PC, when several games played at once. */
function sharing({ candidates, rows, options }) {
    if (!(options.games > 1)) return [];
    const beside = company(rows);
    const lines = candidates.map(({ name }) => {
        const mine = rows.filter(row => row.candidate === name && beside.has(row));
        return { name, others: mean(mine.map(row => beside.get(row))), games: new Set(mine.map(row => row.game)).size, mine };
    });
    const unlike = lines.filter(({ others, mine }) => mine.some(row => !row.error) && Math.abs(others - lines[0].others) > UNLIKE * options.games);
    return ['## What each had of the PC', '', table(['candidate', 'other games beside it', 'games it played in', 'ticks/s', 'ms for a tick of the world'], lines.map(({ name, others, games, mine }) =>
        [name, fmt(others), games, average(mine, 'client_ticks'), average(mine, 'mspt')])), '',
    ...unlike.length ? [`**${unlike.map(({ name }) => name).join(', ')} had the PC more or less to itself than ${lines[0].name}.** Do not trust a small difference in time.`, ''] : []];
}

/**
 * @param {Object} run - what results.json holds: {when, suite, courses, candidates, options, minutes, rows}.
 * @param {Object[] | null} compared - what compareAll gives for it. Null while it still goes on: whoever reads verdicts then and
 *   stops at a good one is fooled by luck, and they take seconds to work out.
 */
export function summarize(run, compared = compareAll(run)) {
    const { when, suite, courses, candidates, options, minutes, rows } = run;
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

    if (valid.some(row => row.turns !== undefined)) text.push('## How steadily it holds the view', '',
        'On the way, in the runs that got there. People turn the view in about 47 of 100 parts of their walking time, most of them in 37 to 55, and look at where they are going, some 0 to 10° below the horizon. A candidate that does worse in one of these than the first is not better, however fast it is.', '',
        table(['candidate', 'turns taken back within a second, for 100 blocks', 'of them under 15°', 'turns for 100 blocks', 'part of the time the view moves', 'longest still view while moving, s', '° below the horizon, middle value', 'part of the time below 20°'], names.map(name => {
            const mine = of(name).filter(row => row.success && row.turns !== undefined);
            return [name, average(mine, 'taken_back'), average(mine, 'taken_back_small'), average(mine, 'turns'), average(mine, 'view_moves', 2), average(mine, 'view_still'), average(mine, 'looks_down'), average(mine, 'looks_low', 2)];
        })), '');

    if (names.length > 1 && !compared) text.push('It still goes on. The comparison comes when all runs are played.', '');
    if (names.length > 1 && compared) {
        const [first] = names;
        text.push(`## Compared with ${first}`, '',
            table(['candidate', 'verdict', 'chance by luck alone', 'place among the runs', 'score', 'time of successes', 'how it looks'], compared.map(comparisonRow)), '',
            `The verdict is on the place of each run among those of both on its course: first by whether it got there, then by deaths, then by how unhurt, and between runs that are alike in that by the time. Over 0 is better than ${first}. It is not called better when it does what no person could, fails or dies more often on the whole or clearly on one course, is hurt more, looks odder, has more errors of any kind on any course, or no valid run of a course that ${first} has. "No difference shown" does not mean that there is none. "Too few runs" means that not even the clearest result could have been told from luck.`, '');
    }
    text.push(...sharing(run));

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

    const inhuman = names.flatMap(name => {
        const mine = of(name).map(row => [row, options.limits && beyondHuman(row, options.limits)]).filter(([, text]) => text);
        return mine.length ? [[name, mine.length, `${mine[0][0].course}: ${mine[0][1]}`]] : [];
    });
    if (inhuman.length) text.push('## More than a person can do', '', table(['candidate', 'runs', 'the first of them'], inhuman), '');

    const failures = [];
    for (const name of names) for (const course of courses) {
        const lost = of(name, course).filter(row => !row.success);
        if (lost.length) failures.push([name, course, `${lost.length}`, (lost[0].note || '-').replace(/\s+/g, ' ').slice(0, 220)]);
    }
    if (failures.length) text.push('## Failed runs', '', table(['candidate', 'course', 'runs', 'what the first of them ended with'], failures), '');
    return text.join('\n');
}
