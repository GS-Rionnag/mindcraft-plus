// The part of run.js for --suite big: plays whole days, several at once, and says how they went.

import { fork, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { root } from '../../lib/places.js';
import { readRecording, recordings_folder, show } from '../../recording/store.js';
import { findMoments, KINDS } from '../lib/moments.js';
import { codeIn } from '../lib/code.js';
import { slotsFor } from '../lib/games.js';
import { CHAPTERS } from './index.js';
import { keepStarts, savedIn, starts_folder } from './starts.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const git = (...args) => spawnSync('git', args, { cwd: here, encoding: 'utf8' }).stdout?.trim() || null;

const MOST_FILMED = 3; // a film has up to 95 MB, and tests/remote brings back 300 MB of a run

/** One line on a day. */
export function describeDay({ dir, result, seconds, chapters, questions }) {
    const { rows, events } = readRecording(dir);
    const thought = rows.filter(({ waits }) => waits).length / 20;
    const counts = {};
    for (const { kind } of findMoments(rows, events)) counts[kind] = (counts[kind] ?? 0) + 1;
    return `${result}, ${seconds} s, of these ${Math.round(thought)} s thinking over ${questions} questions; ${chapters.join(' > ')}; odd moments: ${Object.entries(counts).map(([kind, count]) => `${KINDS[kind].name} ${count}`).join(', ') || 'none'}`;
}

/** @param {{repeats: number, games: number, name: string, world: string, film: boolean, starts: boolean, claude: boolean, first: number, chapters: string[]}} how - first is the number of the first day. filmed days go where the owner is shown them. starts
 * saves the start of every chapter, and chapters are then played alone from there */
export async function playDays({ repeats, games, name, world, film = false, starts = false, claude = false, first = 1, chapters = [null] }) {
    if (film && process.env.MINDCRAFT_TESTS_RUN && repeats * chapters.length > MOST_FILMED) throw new Error(`No more than ${MOST_FILMED} filmed days in a run on another machine: only 300 MB come back.`);
    const out = path.join(here, '../results', name);
    // what a run on another machine leaves outside its own code never comes back, and nobody deletes it there. to_page.js brings it on
    const recordings = film && !claude && !process.env.MINDCRAFT_TESTS_RUN ? recordings_folder() : path.join(out, 'recordings');
    if (chapters[0]) {
        const saved_ones = [CHAPTERS[0].id, ...savedIn(starts_folder(world))]; // the first begins with the day
        const none = chapters.filter(id => !saved_ones.includes(id));
        if (none.length) console.log(`Not played, as they have no saved start: ${none.join(', ')}. Play whole days with --starts first`);
        chapters = chapters.filter(id => !none.includes(id));
        if (!chapters.length) return 0;
    }
    mkdirSync(recordings, { recursive: true });
    const about = { world, claude, recordings, film, code: codeIn(root), commit: git('rev-parse', 'HEAD'), branch: git('rev-parse', '--abbrev-ref', 'HEAD'), command: `node tests/client/courses/run.js ${process.argv.slice(2).join(' ')}` };
    const days = [];
    const saved = (number) => path.join(out, 'starts', String(number));
    const jobs = chapters.flatMap(chapter => Array.from({ length: repeats }, () => chapter));
    let next = 0;
    await Promise.all(slotsFor(games, Number(process.env.CLIENT_TEST_SLOT ?? 0)).map(async slot => {
        while (next < jobs.length) {
            const number = next++;
            await new Promise(resolve => {
                let day = null;
                const child = fork(path.join(here, 'day.js'), [], { env: { ...process.env, CLIENT_TEST_SLOT: String(slot), BIG_DAY: JSON.stringify({ ...about, chapter: jobs[number], starts: starts ? saved(number + 1) : null, day: first + number }) } });
                child.on('message', message => { day = message.day; });
                child.on('exit', () => {
                    days.push({ ...day ?? { result: 'was not played' }, day: number + 1, chapter: jobs[number] });
                    console.log(`${jobs[number] ? `chapter ${jobs[number]}, ` : ''}day ${number + 1}: ${day ? describeDay(day) : 'was not played'}${day ? `\n  has ${day.carried.join(', ')}` : ''}`);
                    writeFileSync(path.join(out, 'days.json'), JSON.stringify(days, null, 1));
                    resolve();
                });
            });
        }
    }));
    if (chapters[0]) {
        console.log('');
        for (const chapter of chapters) {
            const file = path.join(starts_folder(world), `${chapter}.json`);
            const { ended = 'not known', seconds = '?' } = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
            const of = days.filter(day => day.chapter === chapter);
            console.log(`${chapter}: in the whole day ${ended} after ${seconds} s. Alone ${of.map(day => `${day.result}${day.own ? ` after ${day.own} s` : ''}`).join(', ')}`);
        }
        return days.filter(day => day.result !== 'was not played').length;
    }
    const whole = days.filter(({ dir, chapters }) => dir && chapters.length).sort((a, b) => a.seconds - b.seconds);
    // the middle one, so that nobody is shown a lucky day
    if (film && whole.length) show(recordings, { latest: path.basename(whole[Math.floor((whole.length - 1) / 2)].dir) });
    const home = days.filter(({ result }) => result === 'home').length;
    // chapters are played alone from the day that came home and had most of them
    const [good] = starts ? days.filter(({ result }) => result === 'home').sort((a, b) => savedIn(saved(b.day)).length - savedIn(saved(a.day)).length || b.chapters.length - a.chapters.length || a.seconds - b.seconds) : [];
    if (good) keepStarts(saved(good.day), world, good);
    console.log(`\n${home} of ${days.length} days ended at home. Recordings in ${recordings}`);
    return home;
}
