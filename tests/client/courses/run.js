// Plays courses through real Minecraft clients and scores them, for one version of the code or many side by side. No model,
// server or account is needed. README.md here has the whole workflow.
//
//   node tests/client/courses/run.js                                        the basic courses, once each
//   node tests/client/courses/run.js --suite pathfinder --courses parkour --repeats 5
//   node tests/client/courses/run.js --candidates base,idea=../my-worktree --repeats 10
//   node tests/client/courses/run.js --suite round --candidates base,a=ideas/a,b=ideas/b --games 8 --repeats 8 --exam 3 --round stairs
//   node tests/client/courses/run.js --suite big --courses day             the big run: a whole day, see big/index.js
//   node tests/client/courses/run.js --list

import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { voxelize } from '../../challenges/lib/cell.js';
import { buildClient } from '../lib/game.js';
import { LIMITS, MAX_CANDIDATES, copyCode, readSpec, removeCopies, unlikeHands } from './lib/code.js';
import { Games, MAX_GAMES } from './lib/games.js';
import { compareAll, missingOf, planned, winners } from './lib/judge.js';
import { readLimits } from './lib/limits.js';
import { dropPictures, saveRun, writeMoments } from './lib/moments_report.js';
import { writeNumbers } from './lib/numbers_report.js';
import { addRound } from './lib/record.js';
import { summarize } from './lib/report.js';
import { plan } from './lib/schedule.js';
import { choose, freshSeeds, hasSeeds, names, suiteOf } from './lib/suites.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const LOG_CHARS = 200000; // of what a candidate wrote, from the end
const MOST_IN_EXAM = 3; // candidates, besides the first
const SEEDS = 10 ** 6; // the exam's are drawn from so many

const list = (value) => value ? String(value).split(',').map(entry => entry.trim()).filter(entry => entry) : [];

const argv = yargs(hideBin(process.argv))
    .option('suite', { type: 'string', default: 'basic', describe: 'basic, round, or a suite of tests/challenges/courses, such as pathfinder' })
    .option('courses', { type: 'string', describe: 'Only these, by name' })
    .option('tags', { type: 'string', describe: 'Only courses with one of these tags' })
    .option('seeds', { type: 'string', default: '1', describe: 'What the courses of round are made from. There is one of each for every number' })
    .option('candidates', { type: 'string', default: 'base', describe: 'What to run: base (this worktree), a folder or a commit, each with name= before it if you like. The others are compared with the first' })
    .option('repeats', { type: 'number', default: 1, describe: 'Runs of each course by each candidate' })
    .option('games', { type: 'number', default: 1, describe: `Test clients that play at the same time, at most ${MAX_GAMES}` })
    .option('exam', { type: 'number', default: 0, describe: 'Then play those that are better on this many new courses of each kind that nobody has seen. Only with round' })
    .option('round', { type: 'string', describe: 'Add the result to rounds/<this>.md, the record of what was tried for one thing' })
    .option('patience', { type: 'number', default: 5, describe: 'Give a course up when this many tries in a row ended in the same words at the same place. 0 for never' })
    .option('tick-rate', { type: 'number', default: 20, describe: 'Ticks a second. Anything but 20 changes the results: see README.md' })
    .option('name', { type: 'string', describe: 'The folder in results/. The time if not given' })
    .option('add', { type: 'boolean', describe: 'Add to the runs that are in the folder of --name already. The candidates have to be the same' })
    .option('stand-in', { type: 'boolean', describe: 'To try the runner itself: no game opens, and what comes out is made up' })
    .option('day', { type: 'number', default: 1, describe: 'The number of the first day of the big run, as the page shows it. The next ones count on' })
    .option('world', { type: 'string', default: 'a', describe: 'Of the big run: which one of results/land/worlds' })
    .option('starts', { type: 'boolean', describe: 'Of the big run: save the start of every chapter, so that --courses can name chapters to be played alone' })
    .option('claude', { type: 'boolean', hidden: true, describe: 'The real model decides. Only through big/claude_day.js' })
    .option('film', { type: 'boolean', describe: 'Film the days of the big run, for the page of recordings' })
    .option('list', { type: 'boolean', describe: 'Name the courses and stop' })
    .strict().help().parse();

let games = null; // those that are open

function sizeOf(dir) {
    return readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) =>
        sum + (entry.isDirectory() ? sizeOf(path.join(dir, entry.name)) : statSync(path.join(dir, entry.name)).size), 0);
}

const describe = (row) => row.error ? `ERROR ${row.error}` : `${row.success ? 'ok  ' : 'FAIL'} ${row.time.toFixed(2).padStart(6)} s  score ${String(row.score).padStart(5)}` +
    `${row.success ? '' : row.items_wanted ? `  got ${row.items}/${row.items_wanted}` : row.closest !== null ? `  closest ${row.closest} of ${row.start_distance}` : ''}` +
    `${row.deaths ? `  deaths ${row.deaths}` : ''}${row.damage ? `  damage ${row.damage}` : ''}  turned ${row.turned}, nods ${row.nods}, jitter ${row.jitter}${row.tick_p95 ? `, ticks ${Math.round(row.tick_p95)}/${Math.round(row.tick_most)} ms` : ''}${row.success || !row.note ? '' : `  (${row.note.slice(0, 140)})`}`;

/** The folder, or with a number behind it when there is one of that name: an exam that was added to an old one would mix the two. */
function freeFolder(folder) {
    let free = folder;
    for (let n = 2; existsSync(free); n++) free = `${folder}-${n}`;
    return free;
}

/** How a candidate stands so far, for the page that shows the tests: its mean score, and the best of all. */
function standing(rows, candidate, candidates) {
    const score = ({ name }) => {
        const valid = rows.filter(row => row.candidate === name && !row.error);
        return valid.length ? Math.round(valid.reduce((sum, row) => sum + row.score, 0) / valid.length) : null;
    };
    const scores = candidates.map(score).filter(value => value !== null);
    return { name: candidate.name, by: candidate.origin.by ?? null, score: score(candidate), best: scores.length ? Math.max(...scores) : null };
}

/** Copies the code of all candidates and has their mods built, so that nothing of them changes from here on. */
async function freeze(specs) {
    const candidates = specs.map(copyCode);
    // all play with the hands of the first
    const problem = unlikeHands(candidates);
    if (problem) throw new Error(problem);
    const limits = path.join(candidates[0].dir, LIMITS);
    const starts = new Map();
    for (const candidate of candidates) {
        const { mod } = candidate.origin;
        if (existsSync(limits)) candidate.limits = limits;
        if (argv['stand-in']) continue;
        const args = [`-PmodSource="${path.join(candidate.dir, 'client-mod')}"`, 'checkInputOnly'];
        if (!starts.has(mod)) {
            // one that does not build fails when its game is to start, and the others play on
            starts.set(mod, await buildClient({ args }).then(built => ({ built }), () => ({ args })));
        }
        candidate.start = starts.get(mod);
    }
    return { candidates, limits: readLimits(limits) };
}

/** Plays courses with candidates, and keeps what comes of it in a folder. @returns what results.json holds, and compared, as compareAll gives it. */
async function race({ suite, courses, candidates, limits, repeats, out, seeds, add = false }) {
    const when = new Date();
    const run = {
        when: when.toISOString(), suite: suite.name, courses: courses.map(course => course.name),
        candidates: candidates.map(({ name, origin }) => ({ name, ...origin })),
        options: { patience: argv.patience, tick_rate: argv['tick-rate'], games: argv.games, seeds, limits }, minutes: 0, plan: [], rows: [],
    };
    let left = []; // of a race that was stopped
    if (existsSync(path.join(out, 'results.json'))) {
        if (!add) throw new Error(`There are results in ${out}. Take another --name, or --add to add to them.`);
        const before = JSON.parse(readFileSync(path.join(out, 'results.json'), 'utf8'));
        const same = ({ suite, options, candidates }) => JSON.stringify([suite, options.patience, options.tick_rate, options.limits, candidates.map(({ name, src, mod, rest }) => [name, src, mod, rest])]);
        if (same(before) !== same(run)) throw new Error(`The results in ${out} are of another suite, other options or other code, so these runs cannot be added.`);
        left = missingOf(before);
        Object.assign(run, { when: before.when, minutes: before.minutes, rows: before.rows, plan: before.plan ?? [], courses: [...new Set([...before.courses, ...run.courses])] });
    }
    const minutes_before = run.minutes;
    const jobs = plan(courses, candidates, Math.max(0, ...run.rows.map(row => row.repeat + 1), ...left.map(one => Number(one.split(' ').at(-1)) + 1)), repeats);
    // what was left out then comes first, or the race would never be finished
    jobs.unshift(...left.map(one => {
        const [candidate, course, repeat] = one.split(' ');
        const job = { heat: -1, course: courses.find(({ name }) => name === course), repeat: Number(repeat), candidate: candidates.find(({ name }) => name === candidate), tries: 0 };
        if (!job.course) throw new Error(`The race in ${out} was stopped before all runs of ${course} were played. Add with that course as well, or take another --name.`);
        return job;
    }));
    run.plan.push(...jobs.map(({ candidate, course, repeat }) => planned(candidate.name, course.name, repeat)).filter(one => !run.plan.includes(one)));
    mkdirSync(path.join(out, 'traces'), { recursive: true });
    console.log(`${courses.length} courses x ${repeats} repeats x ${candidates.length} candidates = ${jobs.length} runs in ${argv.games} ${argv.games > 1 ? 'games at once' : 'game'}. Results in ${out}`);
    const save = () => {
        run.minutes = minutes_before + (Date.now() - when) / 60000;
        writeFileSync(path.join(out, 'results.json'), JSON.stringify(run, null, 1));
        writeFileSync(path.join(out, 'summary.md'), summarize(run, null));
    };
    let done = 0;
    const about = candidates.length > 1 ? `${candidates.length} versions of the bot play the same ${courses.length} practice courses, to see which is better`
        : courses.length === 1 ? `Practice course: ${courses[0].about}` : `The bot plays ${courses.length} practice courses, and gets a score for each`;
    // every game is a process of its own, and tells the page itself
    const tell = ({ candidate }) => ({ about, n: done + 1, of: jobs.length, attempt: candidates.length > 1 ? standing(run.rows, candidate, candidates) : null, commit: candidate.origin.commit ?? null });
    await games.play(jobs, { name: suite.name, seeds, tell }, (job, { row, trace, reports, ...recorded }, last) => {
        if (last) done++;
        run.rows.push(row);
        console.log(`[${done}/${jobs.length}] ${row.candidate.padEnd(10)} ${row.course.padEnd(16)} ${describe(row)}${last ? '' : ', once more'}`);
        // only of what did not go well, since that is what gets looked at
        if (!row.success) writeFileSync(path.join(out, 'traces', `${row.candidate}.${row.course}.${row.repeat}${job.tries ? `.again${job.tries}` : ''}.json`), JSON.stringify({ ...row, reports: reports?.slice(0, 20), trace }));
        if (!row.error) saveRun(out, row, recorded);
        save();
    });
    save();
    dropPictures(out, writeMoments(out, run));
    writeNumbers(out, run);
    const compared = compareAll(run);
    const summary = summarize(run, compared);
    writeFileSync(path.join(out, 'summary.md'), summary);
    console.log(`\n${summary}\nWhat is worth looking at in the runs: ${path.join(out, 'moments')}. Where the time went: ${path.join(out, 'numbers')}`);
    return { ...run, compared };
}

async function main() {
    // whole days, and nothing that the other courses have
    if (argv.suite === 'big') {
        if (argv.claude && (!process.env.MINDCRAFT_CLAUDE || argv.repeats !== 1)) throw new Error('Days with Claude are counted. Start one with node tests/client/courses/big/claude_day.js');
        const { CHAPTERS } = await import('./big/index.js');
        const chapters = list(argv.courses).filter(name => name !== 'day');
        const unknown = chapters.find(name => !CHAPTERS.some(({ id }) => id === name));
        if (unknown) throw new Error(`The big run has no chapter ${unknown}. It has day, for all of it, ${CHAPTERS.map(({ id }) => id).join(', ')}.`);
        const { playDays } = await import('./big/days.js');
        await playDays({ repeats: argv.repeats, games: argv.games, world: argv.world, film: argv.film, starts: argv.starts, claude: argv.claude, first: argv.day, chapters: chapters.length ? chapters : [null], name: path.basename(argv.name ?? `day-${new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)}`) });
        return;
    }
    const seeds = list(argv.seeds).map(Number);
    if (!seeds.length || !seeds.every(Number.isInteger)) throw new Error('--seeds has to be whole numbers, such as 1,2,3.');
    const suite = await suiteOf({ name: argv.suite, seeds });
    if (argv.list) {
        console.log(`Suites: ${names().join(', ')}\n\n${suite.name}:`);
        for (const { name, tags, about } of suite.courses) console.log(`  ${name} (${tags.join(', ')}): ${about}`);
        return;
    }
    const courses = choose(suite, list(argv.courses), list(argv.tags));
    const specs = list(argv.candidates).map(readSpec);
    if (!courses.length) throw new Error('No course has these tags.');
    if (!(argv.repeats >= 1)) throw new Error('--repeats has to be 1 or more.');
    if (!(argv.games >= 1 && argv.games <= MAX_GAMES)) throw new Error(`--games has to be from 1 to ${MAX_GAMES}.`);
    if (specs.length > MAX_CANDIDATES) throw new Error(`At most ${MAX_CANDIDATES} candidates at once.`);
    if (new Set(specs.map(({ name }) => name)).size < specs.length) throw new Error('Two candidates have the same name. Give them names: a=folder,b=folder');
    if (argv.exam && !hasSeeds(suite.name)) throw new Error(`There are no new courses to be made for ${suite.name}. --exam is for --suite round.`);
    if (argv.exam && specs.length < 2) throw new Error('An exam is for candidates that did better than the first, so there have to be two.');
    if (argv.round && !/^[\w-]+$/.test(argv.round)) throw new Error('--round has to be a short name of letters, numbers and dashes.');
    for (const course of courses) {
        const { problems } = voxelize(course);
        if (problems.length) throw new Error(`Course ${course.name}: ${problems.join('; ')}`);
    }

    removeCopies();
    const { candidates, limits } = await freeze(specs);
    const name = path.basename(argv.name ?? new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19));
    const out = path.join(here, 'results', name);
    games = new Games({ games: argv.games, slot: Number(process.env.CLIENT_TEST_SLOT ?? 0), options: {
        patience: argv.patience, tick_rate: argv['tick-rate'], stand_in: argv['stand-in'],
        bots: Math.ceil(candidates.length / argv.games), // that are up in each game, so that few have to be started
    } });
    const run = await race({ suite, courses, candidates, limits, repeats: argv.repeats, out, seeds, add: argv.add });

    let exam = null;
    const better = winners(run.compared).slice(0, MOST_IN_EXAM);
    if (argv.exam && !better.length) console.log('\nNo exam: nobody was better.');
    else if (argv.exam) {
        // only now, long after the code was copied, is it settled what the courses are
        const kinds = new Set(courses.map(({ family }) => family));
        const seen = await suiteOf({ name: suite.name, seeds: [...new Set([...seeds, ...run.courses.map(name => Number(name.split('.').at(-1)))])] });
        const fresh = await freshSeeds({ name: suite.name, count: argv.exam, kinds, seen: seen.courses, draw: () => randomInt(SEEDS) });
        const unseen = await suiteOf({ name: suite.name, seeds: fresh });
        console.log(`\nThe exam, for ${better.join(', ')}, on courses that nobody has seen. Their seeds are ${fresh.join(', ')}.\n`);
        exam = await race({ suite: unseen, courses: unseen.courses.filter(({ family }) => kinds.has(family)), candidates: candidates.filter(({ name }, i) => !i || better.includes(name)),
            limits, repeats: argv.repeats, out: freeFolder(`${out}-exam`), seeds: fresh });
        const passed = winners(exam.compared);
        console.log(`\n${passed.length ? `Better in the exam as well: ${passed.join(', ')}.` : 'Nobody was better in the exam as well.'}`);
    }
    await games.close();
    for (const [candidate, text] of Object.entries(games.logs)) writeFileSync(path.join(out, `${candidate}.log`), text.slice(-LOG_CHARS));
    if (argv.round) {
        const file = path.join(here, 'rounds', `${argv.round}.md`);
        console.log(`\nThis was round ${addRound(file, argv.round, run, exam)}. Write what was learnt in ${file}`);
    }
    console.log(`Saved in ${out} (${Math.round(sizeOf(out) / 1024)} KB; all results take ${(sizeOf(path.dirname(out)) / 2 ** 20).toFixed(1)} MB)`);
}

async function cleanUp() {
    await games?.close();
    removeCopies();
}

process.on('SIGINT', () => {
    console.log('\nStopping...');
    cleanUp().finally(() => process.exit(130));
});

main().then(() => 0, error => {
    console.error(error.message);
    return 1;
}).then(async code => {
    await cleanUp();
    process.exit(code);
}).catch(error => {
    console.error(error);
    process.exit(1);
});
