// Which of two versions plays the big run better: the best one until now, and a newer one. Each has played before, with run.js --suite big
// and its own commit: the chapters from the same saved starts, 8 times each, and whole days on every land. No game opens here.
//   node tests/client/courses/big/best.js --best results/<name>[,<name>] --new results/<name>[,<name>] [--show]
// With --show the page is told the film of the version that is best: the middle one of its clean days that came home. Not when the owner picked another.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { root } from '../../lib/places.js';
import { list, readRecording, recordings_folder, show } from '../../recording/store.js';
import { LIMITS } from '../lib/code.js';
import { arrival, compareAll } from '../lib/judge.js';
import { mostDone, readLimits } from '../lib/limits.js';
import { countOdd, findMoments } from '../lib/moments.js';
import { headMotion, jitter } from '../lib/motion.js';
import { errorOf } from '../lib/report.js';
import { STATE, TICK_S, tickRate } from '../lib/ticks.js';
import { steadiness } from '../lib/view.js';
import { CHAPTERS } from './index.js';

const DAY = 'day';
const LAND = 'a'; // the main one. On the others a version has only to be no worse
const BROKE = /^(the game went down|the bot went down|the runner failed|broke off)$/;

/**
 * What the judge needs of a run: of a chapter that was played alone its own part, and of a day all of it. Thinking is left out of the time.
 * @param {{run, rows, events}} recording - as readRecording gives it. @param {string} candidate - whose it is.
 */
export function rowOf({ run, rows, events }, candidate, repeat) {
    const alone = run.scenario?.match(/, only (\w+)$/)?.[1];
    const own = alone ? run.chapters.find(({ id }) => id === alone) : null;
    const to = own?.to ?? rows.length - 1;
    const ticks = rows.slice(own?.from ?? 0, to + 1), inside = events.filter(({ n }) => n <= to);
    const base = { candidate, course: `${run.world} ${alone ?? DAY}`, repeat };
    // one that broke off has no result, or one that says it was not the bot
    const error = !ticks.length || !run.result || BROKE.test(run.result) ? run.result ?? 'it broke off' : errorOf({ note: '' }, { ticks: tickRate(ticks) });
    if (error) return { ...base, error };
    const deaths = inside.filter(({ kind }) => kind === 'died').length;
    const result = {
        success: ['home', 'home, after dying'].includes(run.result) || !!alone && /^went on to /.test(run.result),
        progress: run.chapters.length / CHAPTERS.length,
        deaths,
        damage: ticks.reduce((sum, { health }, i) => sum + (i ? Math.max(0, ticks[i - 1].health - health) : 0), 0),
        time: Math.round(ticks.filter(({ waits }) => !waits).length * TICK_S * 100) / 100,
    };
    const plays = ticks.filter(({ waits, state }) => !waits && !(state & STATE.screen)); // where nothing moves, a view held still is no merit
    return {
        ...base, ...result, score: arrival(result), error: null,
        ...headMotion(ticks.flatMap(({ yaw, pitch, flags }) => [yaw, pitch, flags])), jitter: jitter(ticks.flatMap(({ wall, yaw, pitch }) => [wall, yaw, pitch])),
        ...countOdd(findMoments(ticks, inside)), ...mostDone(ticks), ...steadiness(plays),
    };
}

/** Which code played, by which the judge knows a version from itself. Recordings from before this was written down have only their commit. */
const codeOf = (recordings) => {
    const codes = new Map(recordings.map(({ run }) => run.code ?? { src: run.commit, mod: '', rest: '' }).map(code => [JSON.stringify(code), code]));
    if (codes.size > 1) throw new Error(`These are of ${codes.size} different versions: ${[...codes.values()].map(({ src }) => src).join(', ')}`);
    return [...codes.values()][0];
};

/**
 * @param {Object[]} old - recordings of the version that is best now. @param {Object[]} fresh - of the newer one.
 * @returns {{better: boolean, says: string[], errors: string[], rows: Object[], courses: string[]}} better only when the chapters together say so, whole days were
 *   played on the main land, and no land says worse.
 */
export function judge(old, fresh, limits = readLimits(path.join(root, LIMITS))) {
    const candidates = [['best', old], ['new', fresh]].map(([name, of]) => ({ name, ...codeOf(of) }));
    const rows = [...old.map((one, i) => rowOf(one, 'best', i)), ...fresh.map((one, i) => rowOf(one, 'new', i))];
    const courses = [...new Set(rows.map(({ course }) => course))].sort();
    const compare = (of) => compareAll({ candidates, courses: of, rows: rows.filter(({ course }) => of.includes(course)), options: { limits } })[0];
    const chapters = courses.filter(course => !course.endsWith(` ${DAY}`)), days = courses.filter(course => course.endsWith(` ${DAY}`));
    const errors = rows.filter(({ error }) => error).map(({ candidate, course, error }) => `${candidate}, ${course}: ${error}`);
    const lands = days.map(course => ({ land: course.split(' ')[0], ...compare([course]) }));
    const alone = chapters.length ? compare(chapters) : null;
    const against = ({ verdict, but }) => `${verdict}${but && !verdict.includes(but) ? `. Against it: ${but}` : ''}`;
    // a chapter that takes one minute or six by luck hides what happened in the others, so each is said by itself too. It decides nothing
    const each = chapters.length > 1 ? chapters.map(course => `  only ${course.split(' ')[1]} on land ${course.split(' ')[0]}: ${against(compare([course]))}`) : [];
    const says = [alone ? `chapters: ${against(alone)}` : 'no chapter was played alone', ...each, ...lands.map(land => `whole days on land ${land.land}: ${against(land)}`)];
    const lost = lands.find(({ kind }) => kind === 'worse' || kind === 'none');
    // what was never played there cannot be no worse
    const better = alone?.kind === 'better' && lands.some(({ land }) => land === LAND) && !lost;
    return { better, says, errors, rows, courses };
}

/** The middle one of the days that came home, by its time without thinking, and of the clean ones if there are any. Undefined for none with a film. */
export function middleOf(recordings) {
    const home = recordings.filter(({ run }) => run.result === 'home' && run.film && !/, only /.test(run.scenario));
    const clean = home.filter(({ run }) => run.clean);
    const by_time = (clean.length ? clean : home).map(one => ({ one, time: rowOf(one, '', 0).time ?? Infinity })).sort((a, b) => a.time - b.time);
    return by_time[Math.floor((by_time.length - 1) / 2)]?.one;
}

/** The recordings of some folders in results/. Filmed days may lie where the page finds them, and are then found by their commit. */
function recordingsOf(names) {
    return names.split(',').flatMap(name => {
        const folder = path.join(path.resolve(name), 'recordings');
        const found = list(folder).map(dir => readRecording(dir));
        const films = JSON.parse(readFileSync(path.join(path.resolve(name), 'days.json'), 'utf8')).map(({ dir }) => dir && path.join(recordings_folder(), path.basename(dir)));
        const shown = new Set(list());
        return [...found, ...films.filter(dir => shown.has(dir) && !found.some(one => path.basename(one.dir) === path.basename(dir))).map(dir => readRecording(dir))];
    });
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
    const argv = yargs(hideBin(process.argv)).option('best', { type: 'string', demandOption: true, describe: 'Folders of the version that is best now' })
        .option('new', { type: 'string', demandOption: true, describe: 'Folders of the newer one' }).option('show', { type: 'boolean', describe: 'Tell the page which film is of the best' }).strict().parse();
    const [old, fresh] = [argv.best, argv.new].map(recordingsOf);
    const { better, says, errors, rows, courses } = judge(old, fresh);
    const mean = (values) => values.length ? (values.reduce((a, b) => a + b, 0) / values.length).toFixed(1) : '-';
    for (const course of courses) {
        const of = (name) => rows.filter(row => row.course === course && row.candidate === name && !row.error);
        const line = (name) => `${of(name).filter(({ success }) => success).length} of ${of(name).length} there, ${mean(of(name).map(({ time }) => time))} s, ${mean(of(name).map(({ stops, backs, jerks, let_go }) => stops + backs + jerks + let_go))} odd moments`;
        console.log(`${course}: best ${line('best')}; new ${line('new')}`);
    }
    errors.forEach(error => console.log(`not counted: ${error}`));
    console.log(`\n${says.join('\n')}\n\n${better ? 'The new version is the best now.' : 'The best stays.'}`);
    const film = middleOf(better ? fresh : old);
    if (argv.show && film) console.log(`The page shows ${show(path.dirname(film.dir), { best: path.basename(film.dir) }).best} as the best.`);
}
