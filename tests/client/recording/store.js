// Recordings of runs: a folder for each, with everything that was written down of it. README.md says what is in one.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { gunzipSync, gzipSync } from 'node:zlib';
import { TICK_FIELDS } from '../courses/lib/ticks.js';

/** What a row holds, in this order: first what belongs to the recording, then what every tick of a course has. */
export const FIELDS = ['n', 'wall', 'slot', 'screen', 'target', 'near', 'waits', ...TICK_FIELDS];
const LOST = 0.01; // the part of the pictures that may be repeated in a clean run
const SLOW = 19.5; // ticks a second, below which the PC was too busy
const SLOW_FOR = 5; // seconds

/** Where the runs lie that the owner is shown. */
export const recordings_folder = () => process.env.MINDCRAFT_RECORDINGS || path.join(process.env.LOCALAPPDATA || path.join(homedir(), '.local/share'), 'mindcraft-plus-tests', 'recordings');

const lines = (text) => text.split('\n').filter(line => line.trim());
/** Lines of JSON, without the last one if the game ended in the middle of it. */
function readLines(file) {
    if (!existsSync(file)) return [];
    const all = lines(readFileSync(file, 'utf8'));
    return all.flatMap((line, i) => {
        try { return [JSON.parse(line)]; } catch (error) {
            if (i === all.length - 1) return [];
            throw new Error(`${file}, line ${i + 1}: ${error.message}`);
        }
    });
}

/** A crash leaves the old file and never half of the new one. */
function write(file, data) {
    writeFileSync(`${file}.new`, data);
    renameSync(`${file}.new`, file);
}

const pad = (value) => String(value).padStart(2, '0');
/** A name by which runs lie in the order they were made. */
export function newId(now = new Date()) {
    const letters = Array.from({ length: 4 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}-${letters}`;
}

/** Begins a recording. What is known only at the end is null in run.json until then. */
export function begin(about, { folder = recordings_folder(), id = newId() } = {}) {
    const dir = path.join(folder, id);
    mkdirSync(dir, { recursive: true });
    writeRun(dir, { id, stand_in: false, began: Date.now(), ended: null, result: null, clean: null, film: null, chapters: [], pid: process.pid, ...about });
    return dir;
}

export const readRunJson = (dir) => JSON.parse(readFileSync(path.join(dir, 'run.json'), 'utf8'));
export const writeRun = (dir, run) => write(path.join(dir, 'run.json'), JSON.stringify(run, null, 1));

/** @param {Object[]} rows - with the names of FIELDS. What a row does not have is null. */
export function writeRows(dir, rows) {
    write(path.join(dir, 'ticks.json.gz'), gzipSync(JSON.stringify({ fields: FIELDS, ticks: rows.map(row => FIELDS.map(field => row[field] ?? null)) })));
}

export function readRows(dir) {
    const { fields, ticks } = JSON.parse(gunzipSync(readFileSync(path.join(dir, 'ticks.json.gz'))));
    return ticks.map(values => Object.fromEntries(fields.map((field, i) => [field, values[i] ?? undefined])));
}

export const writeEvents = (dir, events) => write(path.join(dir, 'events.jsonl'), events.map(event => `${JSON.stringify(event)}\n`).join(''));
export const readEvents = (dir) => readLines(path.join(dir, 'events.jsonl'));

/** The last row before a time, by which an event finds its place. */
export function rowAt(rows, wall) {
    let [low, high] = [0, rows.length - 1];
    while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (rows[middle].wall <= wall) low = middle;
        else high = middle - 1;
    }
    return low;
}

/** Whether nothing was wrong with the PC: the film whole, if there was to be one, hardly a picture repeated, and no 5 seconds in which the ticks came late. */
export function isClean(rows, film) {
    // one that broke off has no counts
    if (film && (film.error || !(film.repeated <= LOST * film.pictures))) return false;
    const span = SLOW_FOR * 20;
    for (let i = span; i < rows.length; i++) if (span / ((rows[i].wall - rows[i - span].wall) / 1000) < SLOW) return false;
    return true;
}

/**
 * Finishes a recording from the lines the game wrote while it ran: rows get their numbers, events their rows and questions their waits.
 * @param {string} dir
 * @param {Object} end - what run.json gets: result, chapters, film.
 */
export function finish(dir, end = {}) {
    const raw = path.join(dir, 'ticks.jsonl');
    const rows = existsSync(raw) ? readLines(raw).map((row, n) => ({ ...row, n })) : readRows(dir);
    const events = readEvents(dir).sort((a, b) => a.wall - b.wall);
    for (const event of events) {
        const row = rows[rowAt(rows, event.wall)];
        event.n = row?.n ?? 0;
        event.tick ??= row?.tick ?? null;
    }
    let since = null;
    const waits = (from, to) => { for (let n = from; n <= to && n < rows.length; n++) rows[n].waits = 1; };
    for (const { kind, n } of events) {
        if (kind === 'question') since ??= n;
        else if (kind === 'answer' && since !== null) {
            waits(since, n);
            since = null;
        }
    }
    if (since !== null) waits(since, rows.length - 1);
    for (const row of rows) row.waits ??= 0;
    writeRows(dir, rows);
    writeEvents(dir, events);
    const mouse = path.join(dir, 'mouse.jsonl');
    if (existsSync(mouse)) write(path.join(dir, 'mouse.json.gz'), gzipSync(JSON.stringify({ fields: ['n', 'wall', 'yaw', 'pitch'], frames: readLines(mouse) })));
    const seen = path.join(dir, 'seen.jsonl');
    if (existsSync(seen)) write(path.join(dir, 'seen.jsonl.gz'), gzipSync(readFileSync(seen)));
    const run = { ...readRunJson(dir), ...end };
    const { pid: _, ...about } = run;
    about.ended ??= rows.at(-1)?.wall ?? about.began;
    about.clean = isClean(rows, about.film);
    writeRun(dir, about);
    for (const file of [raw, mouse, seen]) rmSync(file, { force: true });
    return { run: about, rows, events };
}

function lives(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return error.code === 'EPERM';
    }
}

/** Packs what is left of a run whose process is gone, its film too. It keeps ended: null, by which a reader sees that it broke off. */
export function repair(dir) {
    const run = readRunJson(dir);
    if (run.ended !== null || !run.pid || lives(run.pid) || !existsSync(path.join(dir, 'ticks.jsonl'))) return false;
    finish(dir, { result: 'broke off', ...run.film ? { film: packFilm(dir, { ...run.film, error: 'the run broke off' }) } : {} });
    writeRun(dir, { ...readRunJson(dir), ended: null });
    return true;
}

/** Everything of a recording but its film. */
export function readRecording(dir) {
    repair(dir);
    return { dir, run: readRunJson(dir), rows: readRows(dir), events: readEvents(dir) };
}

/**
 * Makes film.mp4 of the film.mkv that the game wrote, which can be read even when the game went down in the middle.
 * @param {Object} film - width, height, per_tick, and as the game told them at its end pictures and repeated. Or error: why it did not.
 * @returns {Object} the same. If it is not whole, error says why, and pictures is how many there are. It never throws: the rows are worth
 *   more than the film.
 */
export function packFilm(dir, film) {
    const [raw, packed] = ['film.mkv', 'film.mp4'].map(name => path.join(dir, name));
    if (!existsSync(raw)) return { ...film, pictures: 0, error: film.error ?? 'nothing was filmed' };
    const done = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-c', 'copy', '-movflags', '+faststart', packed], { encoding: 'utf8' });
    if (done.status !== 0) {
        rmSync(packed, { force: true });
        return { ...film, pictures: 0, error: [film.error, `ffmpeg: ${done.stderr || done.error?.message}`].filter(why => why).join('. ').trim() };
    }
    rmSync(raw);
    if (!film.error && film.pictures) return film;
    const counted = spawnSync('ffprobe', ['-v', 'error', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', packed], { encoding: 'utf8' });
    return { ...film, pictures: Number.parseInt(counted.stdout) || null, error: film.error ?? 'the game did not say that it is whole' };
}

/**
 * Names the run that the page shows as the latest or the best. One the owner picked as best stays until they pick another.
 * @param {{latest?: string, best?: string, by?: string}} runs - ids.
 */
export function show(folder, runs) {
    const file = path.join(folder, 'shown.json');
    const shown = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { latest: null, best: null, by: null };
    const { best, by, ...rest } = runs;
    Object.assign(shown, rest);
    if (best && (by === 'owner' || shown.by !== 'owner')) Object.assign(shown, { best, by: by ?? 'rule' });
    write(file, JSON.stringify(shown, null, 1));
    return shown;
}

/** All recordings of a folder, the newest first. */
export function list(folder = recordings_folder()) {
    if (!existsSync(folder)) return [];
    return readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory() && existsSync(path.join(folder, entry.name, 'run.json')))
        .map(entry => path.join(folder, entry.name)).sort().reverse();
}
