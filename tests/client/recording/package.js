// Puts together what an agent needs to work on a note of the owner: their words, what the bot did then, and a short clip.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { KEYS, KEY } from '../courses/lib/ticks.js';
import { numbersOf, say } from '../courses/lib/numbers.js';
import { sameMoment, taskAt } from './moment.js';
import { readRecording } from './store.js';
import { targetText, tell } from './tell.js';

const AROUND = 40; // rows on both sides
const PICTURES = 6; // of the stretch, for one who cannot see a film

const HAPPENED = ['aim', 'blow', 'harm', 'broke'];
/** What numbers.js says of a stretch. */
function numbersFor({ rows, events }, from, to) {
    const happenings = events.filter(({ kind }) => HAPPENED.includes(kind)).map(({ kind, tick, data }) => ({ kind, tick, ...data }));
    return say([numbersOf(rows.slice(from, to + 1), happenings)]);
}

function ffmpeg(args) {
    const done = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { encoding: 'utf8' });
    if (done.status !== 0) throw new Error(`ffmpeg: ${done.stderr || done.error?.message}`);
}

/**
 * Writes note.md, ticks.tsv, clip.mp4 and pictures into the folder of a note.
 * @param {string} note_dir - recordings/<run>/notes/<number>, with the note.json of the page.
 * @param {Object} [options]
 * @param {string | null} [options.best] - the folder of the recording to compare with.
 * @returns {string} the text of note.md.
 */
export function packNote(note_dir, { best = null } = {}) {
    const note = JSON.parse(readFileSync(path.join(note_dir, 'note.json'), 'utf8'));
    const recording = readRecording(path.resolve(note_dir, '../..'));
    const { dir, run, rows, events } = recording;
    const [first, last] = note.rows;
    const [from, to] = [Math.max(0, first - AROUND), Math.min(rows.length - 1, last + AROUND)];
    const chapter = run.chapters.find(one => first >= one.from && first <= one.to);

    writeFileSync(path.join(note_dir, 'ticks.tsv'), [['row', 's', 'x', 'y', 'z', 'yaw', 'pitch', 'keys', 'health', 'ground', 'slot', 'screen', 'target', 'charge', 'waits'],
        ...rows.slice(from, to + 1).map(row => [row.n, (row.n * 0.05).toFixed(2), ...row.at, row.yaw, row.pitch, KEYS.filter(name => row.keys & KEY[name]).join('+') || '-', row.health, row.ground ? 1 : 0,
            row.slot ?? '-', row.screen ?? '-', targetText(row.target), row.charge ?? '-', row.waits])].map(cells => cells.join('\t')).join('\n') + '\n');

    const film = path.join(dir, 'film.mp4');
    const pictures = [];
    if (run.film && existsSync(film)) {
        const rate = 20 * run.film.per_tick;
        ffmpeg(['-ss', (from / 20).toFixed(3), '-i', film, '-t', ((to - from + 1) / 20).toFixed(3), '-an', '-c:v', 'libx264', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', String(rate), path.join(note_dir, 'clip.mp4')]);
        for (let i = 0; i < PICTURES; i++) {
            const row = Math.round(first + (last - first) * i / (PICTURES - 1));
            if (pictures.includes(row)) continue;
            // ffmpeg gives the first picture that begins at this time or later, so a little before it: rounding never takes the one beside it.
            // note.md is worth more than a picture
            try { ffmpeg(['-ss', (Math.max(0, row - 0.25 / run.film.per_tick) / 20).toFixed(4), '-i', film, '-frames:v', '1', path.join(note_dir, `row-${row}.jpg`)]); } catch { continue; }
            pictures.push(row);
        }
    }

    const text = [`# Note ${note.number}`, '', ...note.text.split('\n').map(line => `> ${line}`), '',
        `- Rows ${first} to ${last}, ${(first / 20).toFixed(2)} to ${(last / 20).toFixed(2)} s, of run ${run.id} (${run.scenario})`,
        `- Chapter: ${chapter ? `${chapter.title} (${chapter.id})` : 'none'}. Task: ${taskAt(events, first) ?? 'none'}`,
        `- Commit ${run.commit ?? 'unknown'}${run.branch ? ` of ${run.branch}` : ''}, src ${run.src ?? '-'}, mod ${run.mod ?? '-'}${run.stand_in ? '. A stand-in chose what to do, not a model' : ''}`,
        ...run.command ? [`- Played with: \`${run.command}\``] : [],
        ...note.lines?.length ? [`- The owner drew on picture ${[...new Set(note.lines.map(({ frame }) => frame))].join(', ')}: frame-<picture>.jpg`] : [],
        ...run.film && existsSync(film) ? [`- clip.mp4 begins at row ${from}. Pictures: ${pictures.map(row => `row-${row}.jpg`).join(', ') || 'none'}`] : ['- There is no film of it'],
        '- ticks.tsv has every tick, with the 2 seconds before and after', '',
        '## What it did', '', '```', ...tell(rows, events, from, to), '```', '', '## The numbers of this stretch', '', numbersFor(recording, first, Math.max(last, first + 1)), ''];
    if (best && path.resolve(best) !== path.resolve(dir)) {
        const other = readRecording(best);
        const [start, end] = [sameMoment(recording, first, other), sameMoment(recording, last, other)];
        if ([start, end].every(moment => moment?.same && !moment.other_task) && end.n > start.n) text.push(`## The same way in the best run, ${other.run.id}`, '', `Rows ${start.n} to ${end.n}.`, '', numbersFor(other, start.n, end.n), '');
        else text.push(`The best run, ${other.run.id}, was not at this place in the same chapter with the same kind of task.`, '');
    }
    writeFileSync(path.join(note_dir, 'note.md'), text.join('\n'));
    return text.join('\n');
}
