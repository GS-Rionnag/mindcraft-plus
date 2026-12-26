// The part of run.js for --suite big: plays whole days, several at once, and says how they went.

import { fork, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { readRecording, recordings_folder, show } from '../../recording/store.js';
import { findMoments, KINDS } from '../lib/moments.js';
import { slotsFor } from '../lib/games.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const git = (...args) => spawnSync('git', args, { cwd: here, encoding: 'utf8' }).stdout?.trim() || null;

/** One line on a day. */
export function describeDay({ dir, result, seconds, chapters, questions }) {
    const { rows, events } = readRecording(dir);
    const thought = rows.filter(({ waits }) => waits).length / 20;
    const counts = {};
    for (const { kind } of findMoments(rows, events)) counts[kind] = (counts[kind] ?? 0) + 1;
    return `${result}, ${seconds} s, of these ${Math.round(thought)} s thinking over ${questions} questions; ${chapters.join(' > ')}; odd moments: ${Object.entries(counts).map(([kind, count]) => `${KINDS[kind].name} ${count}`).join(', ') || 'none'}`;
}

/** @param {{repeats: number, games: number, name: string, world: string, film: boolean}} how - filmed days go where the owner is shown them */
export async function playDays({ repeats, games, name, world, film = false }) {
    const out = path.join(here, '../results', name);
    const recordings = film ? recordings_folder() : path.join(out, 'recordings');
    mkdirSync(recordings, { recursive: true });
    const about = { world, recordings, film, commit: git('rev-parse', 'HEAD'), branch: git('rev-parse', '--abbrev-ref', 'HEAD'), command: `node tests/client/courses/run.js ${process.argv.slice(2).join(' ')}` };
    const days = [];
    let next = 0;
    await Promise.all(slotsFor(games, Number(process.env.CLIENT_TEST_SLOT ?? 0)).map(async slot => {
        while (next < repeats) {
            const number = next++;
            await new Promise(resolve => {
                let day = null;
                const child = fork(path.join(here, 'day.js'), [], { env: { ...process.env, CLIENT_TEST_SLOT: String(slot), BIG_DAY: JSON.stringify({ ...about, day: number + 1, days: repeats }) } });
                child.on('message', message => { day = message.day; });
                child.on('exit', () => {
                    days.push(day ?? { result: 'was not played' });
                    console.log(`day ${number + 1}: ${day ? describeDay(day) : 'was not played'}${day ? `\n  has ${day.carried.join(', ')}` : ''}`);
                    writeFileSync(path.join(out, 'days.json'), JSON.stringify(days, null, 1));
                    resolve();
                });
            });
        }
    }));
    const whole = days.filter(({ dir, chapters }) => dir && chapters.length).sort((a, b) => a.seconds - b.seconds);
    // the middle one, so that nobody is shown a lucky day
    if (film && whole.length) show(recordings, { latest: path.basename(whole[Math.floor((whole.length - 1) / 2)].dir) });
    const home = days.filter(({ result }) => result === 'home').length;
    console.log(`\n${home} of ${days.length} days ended at home. Recordings in ${recordings}`);
    return home;
}
