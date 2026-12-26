// Plays courses through a real Minecraft client and scores them, for one version of the code or several side by side. No
// model, server or account is needed. README.md here has the whole workflow.
//
//   node tests/client/courses/run.js                                        the basic courses, once each
//   node tests/client/courses/run.js --suite pathfinder --courses parkour --repeats 5
//   node tests/client/courses/run.js --candidates base,idea=../my-worktree --repeats 10
//   node tests/client/courses/run.js --list

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { voxelize } from '../../challenges/lib/cell.js';
import { setupScoreboard } from '../../challenges/lib/job.js';
import { getCourses, loadSuite, suiteNames } from '../../challenges/lib/suite.js';
import * as basic from './basic/index.js';
import { killAll, sleep } from '../lib/checks.js';
import { endGame, gameRuns, newWorld, removeWorld, startGame, stopGame } from '../lib/game.js';
import { removeTemp } from '../lib/places.js';
import { startRelay } from '../lib/relay.js';
import { about, checked, part } from '../lib/wall.js';
import { Candidate, MAX_CANDIDATES, readSpec, removeCopies } from './lib/candidate.js';
import { play, world_console } from './lib/play.js';
import { summarize } from './lib/report.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const LOG_CHARS = 200000; // of what a candidate wrote, from the end
const RETRIES = 1; // of a run with an error
const MAX_GAMES_LOST = 3; // by one candidate. Each costs the time of a new start

const list = (value) => value ? String(value).split(',').map(entry => entry.trim()).filter(entry => entry) : [];

const argv = yargs(hideBin(process.argv))
    .option('suite', { type: 'string', default: 'basic', describe: 'basic, or a suite of tests/challenges/courses, such as pathfinder' })
    .option('courses', { type: 'string', describe: 'Only these, by name' })
    .option('tags', { type: 'string', describe: 'Only courses with one of these tags' })
    .option('candidates', { type: 'string', default: 'base', describe: 'What to run: base (this worktree), a folder or a commit, each with name= before it if you like. The others are compared with the first' })
    .option('repeats', { type: 'number', default: 1, describe: 'Runs of each course by each candidate' })
    .option('patience', { type: 'number', default: 5, describe: 'Give a course up when this many tries in a row ended in the same words at the same place. 0 for never' })
    .option('tick-rate', { type: 'number', default: 20, describe: 'Ticks a second. Anything but 20 changes the results: see README.md' })
    .option('name', { type: 'string', describe: 'The folder in results/. The time if not given' })
    .option('add', { type: 'boolean', describe: 'Add to the runs that are in the folder of --name already. The candidates have to be the same' })
    .option('list', { type: 'boolean', describe: 'Name the courses and stop' })
    .strict().help().parse();

/** The basic courses, or a suite of tests/challenges, as that code gives it. */
function suiteNamed(name) {
    if (name !== 'basic') return loadSuite(name);
    return { name, courses: basic.courses, settings: { difficulty: 'easy', time: 'noon', mob_griefing: true, ...basic.settings } };
}

// as tests/challenges/courses/run.js sets them
const RULES = { spawn_mobs: false, advance_time: false, advance_weather: false, random_tick_speed: 0, immediate_respawn: true, keep_inventory: true,
    mob_griefing: true, spawn_phantoms: false, spawn_wandering_traders: false, spawn_patrols: false };

async function setUpWorld({ settings }) {
    const problems = [];
    const run = async (command) => {
        const reply = await world_console.run(command);
        if (/^(Unknown|Incorrect|Invalid|Expected)/.test(reply)) problems.push(`${command}: ${reply}`);
    };
    for (const [rule, value] of Object.entries({ ...RULES, mob_griefing: settings.mob_griefing })) await run(`gamerule ${rule} ${value}`);
    for (const command of ['weather clear', `tick rate ${argv['tick-rate']}`]) await run(command);
    await setupScoreboard(world_console);
    if (problems.length) throw new Error(`The world could not be set up: ${problems.join('; ')}`);
}

/** Every run there is to do, in turns, so that whatever changes on the PC meanwhile meets all candidates alike. */
function plan(courses, candidates, first) {
    const mods = [...new Set(candidates.map(candidate => candidate.origin.mod))];
    const jobs = [];
    for (let repeat = first; repeat < first + argv.repeats; repeat++) {
        // candidates with the same mod share a game. A change of mod needs a new one, so that is done once a repeat
        for (const mod of repeat % 2 ? [...mods].reverse() : mods) {
            const sharing = candidates.filter(candidate => candidate.origin.mod === mod);
            for (const [i, course] of courses.entries()) {
                const turn = (repeat + i) % sharing.length;
                for (const candidate of [...sharing.slice(turn), ...sharing.slice(0, turn)]) jobs.push({ course, repeat, candidate });
            }
        }
    }
    return jobs;
}

function sizeOf(dir) {
    return readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) =>
        sum + (entry.isDirectory() ? sizeOf(path.join(dir, entry.name)) : statSync(path.join(dir, entry.name)).size), 0);
}

const describe = (row) => row.error ? `ERROR ${row.error}` : `${row.success ? 'ok  ' : 'FAIL'} ${String(row.time).padStart(5)} s  score ${String(row.score).padStart(5)}` +
    `${row.success ? '' : row.items_wanted ? `  got ${row.items}/${row.items_wanted}` : row.closest !== null ? `  closest ${row.closest} of ${row.start_distance}` : ''}` +
    `${row.deaths ? `  deaths ${row.deaths}` : ''}${row.damage ? `  damage ${row.damage}` : ''}  turned ${row.turned}, nods ${row.nods}, jitter ${row.jitter}${row.success || !row.note ? '' : `  (${row.note.slice(0, 140)})`}`;

/** How a candidate stands so far, for the page that shows the tests: its mean score, and the best of all. */
function standing(rows, candidate, candidates) {
    const score = ({ name }) => {
        const valid = rows.filter(row => row.candidate === name && !row.error);
        return valid.length ? Math.round(valid.reduce((sum, row) => sum + row.score, 0) / valid.length) : null;
    };
    const scores = candidates.map(score).filter(value => value !== null);
    return { name: candidate.name, by: null, score: score(candidate), best: scores.length ? Math.max(...scores) : null };
}

async function main() {
    const suite = await suiteNamed(argv.suite);
    if (argv.list) {
        console.log(`Suites: basic, ${suiteNames().join(', ')}\n\n${suite.name}:`);
        for (const { name, tags, about } of suite.courses) console.log(`  ${name} (${tags.join(', ')}): ${about}`);
        return;
    }
    // what several agents run together needs several agents
    const courses = getCourses(list(argv.courses), list(argv.tags), suite.courses.filter(course => !course.agents));
    const specs = list(argv.candidates).map(readSpec);
    if (!courses.length) throw new Error('No course has these tags.');
    if (!(argv.repeats >= 1)) throw new Error('--repeats has to be 1 or more.');
    if (specs.length > MAX_CANDIDATES) throw new Error(`At most ${MAX_CANDIDATES} candidates at once.`);
    if (new Set(specs.map(({ name }) => name)).size < specs.length) throw new Error('Two candidates have the same name. Give them names: a=folder,b=folder');
    const templates = new Map(courses.map(course => [course.name, voxelize(course)]));
    for (const [name, { problems }] of templates) if (problems.length) throw new Error(`Course ${name}: ${problems.join('; ')}`);

    removeCopies();
    const candidates = specs.map((spec, i) => new Candidate(spec, i, { patience: argv.patience }).copy());
    const when = new Date();
    const name = argv.name ?? when.toISOString().replace(/[:T]/g, '-').slice(0, 19);
    const out = path.join(here, 'results', path.basename(name));
    const run = {
        when: when.toISOString(), suite: suite.name, courses: courses.map(course => course.name),
        candidates: candidates.map(candidate => ({ name: candidate.name, ...candidate.origin })),
        options: { patience: argv.patience, tick_rate: argv['tick-rate'] }, minutes: 0, rows: [],
    };
    if (existsSync(path.join(out, 'results.json'))) {
        if (!argv.add) throw new Error(`There are results in ${out}. Take another --name, or --add to add to them.`);
        const before = JSON.parse(readFileSync(path.join(out, 'results.json'), 'utf8'));
        const same = ({ suite, options, candidates }) => JSON.stringify([suite, options.patience, options.tick_rate, candidates.map(({ name, src, mod }) => [name, src, mod])]);
        if (same(before) !== same(run)) throw new Error(`The results in ${out} are of another suite, other options or other code, so these runs cannot be added.`);
        Object.assign(run, { when: before.when, minutes: before.minutes, rows: before.rows, courses: [...new Set([...before.courses, ...run.courses])] });
    }
    const jobs = plan(courses, candidates, Math.max(0, ...run.rows.map(row => row.repeat + 1)));
    const minutes_before = run.minutes;
    mkdirSync(path.join(out, 'traces'), { recursive: true });
    console.log(`${courses.length} courses x ${argv.repeats} repeats x ${candidates.length} candidates = ${jobs.length} runs. Results in ${out}`);
    const save = () => {
        run.minutes = minutes_before + (Date.now() - when) / 60000;
        writeFileSync(path.join(out, 'results.json'), JSON.stringify(run, null, 1));
        writeFileSync(path.join(out, 'summary.md'), summarize(run));
    };

    about(candidates.length > 1 ? `${candidates.length} versions of the bot play the same ${courses.length} practice courses, to see which is better`
        : courses.length === 1 ? `Practice course: ${courses[0].about}` : `The bot plays ${courses.length} practice courses, and gets a score for each`);
    startRelay();
    let mod = null; // the one the game runs with now
    const broken = new Map(); // mods the game does not start with, and why
    const gameWith = async (candidate) => {
        const wanted = candidate.origin.mod;
        if (mod === wanted && gameRuns()) return;
        if (broken.has(wanted)) throw new Error(broken.get(wanted));
        if (mod) await stopGame();
        mod = null;
        try {
            // it does not pause without the focus, and draws as fast when nobody touches it
            await startGame({ options: ['pauseOnLostFocus:false', 'inactivityFpsLimit:"minimized"'],
                args: [`-PmodSource="${path.join(candidate.dir, 'client-mod')}"`, 'checkInputOnly'] });
            await newWorld();
            await setUpWorld(suite);
            mod = wanted;
        } catch (error) {
            broken.set(wanted, `the game did not start with its mod: ${error.message}`);
            await stopGame();
            throw new Error(broken.get(wanted));
        }
    };
    for (const [i, job] of jobs.entries()) {
        const { course, candidate, repeat } = job;
        const attempt = candidates.length > 1 ? standing(run.rows, candidate, candidates) : null;
        part({ n: i + 1, of: jobs.length, name: course.name.replaceAll('_', ' '), about: course.about, attempt });
        for (let tries = 0; ; tries++) {
            let result;
            try {
                if (candidate.games_lost >= MAX_GAMES_LOST) throw new Error(`not played: the game went down ${candidate.games_lost} times while it played`);
                await gameWith(candidate);
                await world_console.run(`difficulty ${course.difficulty ?? suite.settings.difficulty}`);
                await world_console.run(`time set ${course.time ?? suite.settings.time}`);
                result = await play({ ...job, template: templates.get(course.name), tick_rate: argv['tick-rate'] });
            } catch (error) {
                result = { row: { candidate: candidate.name, course: course.name, repeat, error: error.message, seconds: 0 }, trace: [], reports: [] };
            }
            if (mod && !gameRuns()) candidate.games_lost++;
            const { row, trace, reports } = result;
            run.rows.push(row);
            console.log(`[${i + 1}/${jobs.length}] ${row.candidate.padEnd(10)} ${row.course.padEnd(16)} ${describe(row)}`);
            if (!row.error) checked(`${row.course.replaceAll('_', ' ')}${candidates.length > 1 ? `, version ${row.candidate}` : ''}`, row.success, describe(row));
            // only of what did not go well, since that is what gets looked at
            if (!row.success) writeFileSync(path.join(out, 'traces', `${row.candidate}.${row.course}.${row.repeat}${tries ? `.again${tries}` : ''}.json`), JSON.stringify({ ...row, reports: reports.slice(0, 20), trace }));
            save();
            if (!row.error || tries >= RETRIES || candidate.failed_starts >= 2 || candidate.games_lost >= MAX_GAMES_LOST || broken.has(candidate.origin.mod)) break;
        }
    }
    for (const candidate of candidates) {
        await candidate.stop();
        writeFileSync(path.join(out, `${candidate.name}.log`), candidate.log.slice(-LOG_CHARS));
    }
    console.log('\n' + summarize(run));
    console.log(`Saved in ${out} (${Math.round(sizeOf(out) / 1024)} KB; all results take ${(sizeOf(path.dirname(out)) / 2 ** 20).toFixed(1)} MB)`);
}

async function cleanUp() {
    endGame();
    killAll();
    await sleep(500);
    removeWorld();
    removeCopies();
    removeTemp();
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
