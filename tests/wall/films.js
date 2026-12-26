// Films of the bot, and what the owner writes to stretches of them. A note belongs to what is in the film, not to where the file
// lies, so a film that is copied keeps its notes.

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { closeSync, copyFileSync, createReadStream, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { frames } from './mp4.js';

const places = () => process.env.TEST_WALL_FILMS?.split(path.delimiter).filter(place => place)
    ?? [path.join(process.env.MINDCRAFT_TESTS_DIR || path.join(tmpdir(), 'mindcraft-plus-tests'), 'films')];
const notes_folder = process.env.TEST_WALL_NOTES || path.join(process.env.LOCALAPPDATA || path.join(homedir(), '.local/share'), 'mindcraft-plus-tests', 'film-notes');
const DEEP = 2; // folders below a named one
const MOST = { text: 20000, finding: 300, lines: 300, points: 5000, pictures: 40 };
const PART = 64 * 1024;
const MOST_COPY = 300 * 1024 * 1024;
const LEAST_FREE = 2 * 1024 ** 3; // of the disk, after a copy

const wrong = (what) => new Error(`This note cannot be kept: ${what}`);

/**
 * What a page sent as a note, checked: {from, to, from_s, to_s, text, lines, finding}.
 * @param {Object} note - {from, to, text, finding: the title of what an agent found there, lines: [{frame, points: [[x, y]]}]}, frames counted from 0, points from 0 to 1.
 */
export function checkedNote(film, { from, to, text = '', lines = [], finding = null }) {
    const last = film.times.length - 1;
    const frame = (value) => Number.isInteger(value) && value >= 0 && value <= last;
    if (!frame(from) || !frame(to) || to < from) throw wrong('its stretch is not in the film');
    if (typeof text !== 'string' || text.length > MOST.text) throw wrong('its text is too long');
    if (finding !== null && (typeof finding !== 'string' || finding.length > MOST.finding)) throw wrong('what it is about is no title');
    const good = ({ frame: at, points }) => frame(at) && Array.isArray(points) && points.length <= MOST.points
        && points.every(point => Array.isArray(point) && point.length === 2 && point.every(value => value >= 0 && value <= 1));
    if (!Array.isArray(lines) || lines.length > MOST.lines || !lines.every(good)) throw wrong('its drawing is not right');
    if (!text.trim() && !lines.length) throw wrong('it says nothing');
    return { from, to, from_s: film.times[from], to_s: film.times[to], text: text.trim(), lines: lines.map(({ frame: at, points }) => ({ frame: at, points })), ...finding && { finding: finding.replaceAll(/\s+/g, ' ') } };
}

/** The pictures that were drawn on, out of what a page sent: [{frame, body}]. */
export const drawnPictures = ({ lines }, pictures = {}) => [...new Set(lines.map(({ frame }) => frame))].slice(0, MOST.pictures)
    .map(frame => ({ frame, body: String(pictures[frame] ?? '').match(/^data:image\/jpeg;base64,([\w+/=]+)$/)?.[1] })).filter(({ body }) => body)
    .map(({ frame, body }) => ({ frame, body: Buffer.from(body, 'base64') }));

/** What a film is known by: its length, its beginning and its end. */
function nameOf(file, size) {
    const hash = createHash('sha1').update(String(size));
    const open = openSync(file, 'r');
    try {
        for (const at of [0, Math.max(0, size - PART)]) {
            const part = Buffer.alloc(Math.min(PART, size));
            readSync(open, part, 0, part.length, at);
            hash.update(part);
        }
    } finally {
        closeSync(open);
    }
    return hash.digest('hex').slice(0, 16);
}

/**
 * What a small file beside a film says, "film.json" for "film.mp4": {"commit": "7caa8e10", "about": "walk", "older": true, "newer": "calm.mp4"}.
 * All of it can be left out. commit is the version of the bot, about what the film shows if its name does not say it.
 */
function besides(film) {
    try {
        const { older, newer, commit, about, chapters, findings, report } = JSON.parse(readFileSync(film.replace(/\.\w+$/, '.json'), 'utf8'));
        return { commit: commit ?? null, about: about ? String(about) : null, older: older ? { file: newer ? path.join(path.dirname(film), String(newer)) : null } : null, found_at: chapters || findings || report ? film : null };
    } catch (error) { return { found_at: error instanceof SyntaxError ? film : null }; } // the page says that it cannot be read
}

/** Writes a file so that a crash leaves the old one. */
export function writeWhole(file, value) {
    writeFileSync(`${file}.new`, JSON.stringify(value, null, 1));
    renameSync(`${file}.new`, file);
}

export class Films {
    constructor({ from = places(), dir = notes_folder } = {}) {
        this.from = from;
        this.dir = dir;
        this.known = new Map(); // file: {size, at, film}
        this.films = new Map(); // id: film
        this.past = new Map(); // id: a film that was here since the page was started, and is not any more
        this.dropped = null; // {id, note}, the last one that was deleted, which can be put back
    }

    * _files(place, deep = DEEP) {
        let entry;
        try { entry = statSync(place); } catch { return; }
        if (entry.isFile()) {
            if (/\.(mp4|m4v)$/i.test(place)) yield { file: place, size: entry.size, at: entry.mtimeMs };
        } else if (deep >= 0) {
            for (const name of readdirSync(place)) if (name !== 'node_modules' && !name.startsWith('.')) yield* this._files(path.join(place, name), deep - 1);
        }
    }

    /** All films, the newest first. One that is still being written is not there yet. */
    list() {
        const found = new Map();
        for (const place of this.from) {
            for (const { file, size, at } of this._files(place)) {
                let known = this.known.get(file);
                if (known?.size !== size || known.at !== at) {
                    let about = null, id = null;
                    try {
                        about = size ? frames(file) : null;
                        id = about && nameOf(file, size);
                    } catch { continue; } // someone holds it, or it is damaged. The others are shown, and this one is tried again
                    known = { size, at, film: about && { id, file, size, at, name: path.basename(file).replace(/\.\w+$/, '').replaceAll(/[_-]+/g, ' '), ...about } };
                    this.known.set(file, known);
                }
                if (!known.film) continue;
                // two copies are one film, as old as the first of them
                const { film } = known, copy = found.get(film.id);
                const told = besides(file);
                const [older, commit, about, found_at] = ['older', 'commit', 'about', 'found_at'].map(name => told[name] ?? copy?.[name] ?? null);
                found.set(film.id, { ...copy?.at <= at ? copy : film, older, commit, about, found_at });
            }
        }
        this._addKept(found);
        const all = [...found.values()].sort((a, b) => !!a.older - !!b.older || b.at - a.at);
        for (const film of all) {
            if (!film.older) continue;
            const newer = all.find(({ file }) => file === film.older.file) ?? all.find(({ file }) => film.older.file && path.basename(file) === path.basename(film.older.file));
            film.older = { newer: newer && newer !== film ? { id: newer.id, name: newer.name } : null };
        }
        for (const film of this.films.values()) if (!found.has(film.id)) this.past.set(film.id, { ...film, gone: true, found_at: null });
        this.films = new Map(all.map(film => [film.id, film]));
        return all.map(({ id, name, at, end, times, older }) => ({ id, name, at, seconds: end, frames: times.length, notes: this._count(id), older: !!older }));
    }

    get(id) {
        if (!this._isThere(this.films.get(id))) this.list();
        return this.films.get(id) ?? this.past.get(id) ?? null;
    }

    /** Whether the file is still this film. Films are made again under the same name. */
    _isThere(film) {
        try {
            const { size, mtimeMs } = statSync(film.file);
            return size === film.size && (film.kept || this.known.get(film.file)?.at === mtimeMs);
        } catch { return false; }
    }

    // ---- films with notes are kept, since the file they were written to may hold another film tomorrow ----

    /** What is known of a film that has notes, with file being our copy of it if there is one. */
    _kept(id) {
        try {
            const film = JSON.parse(readFileSync(path.join(this.dir, id, 'film.json'), 'utf8'));
            const copy = film.copy && path.join(this.dir, id, film.copy);
            return copy && existsSync(copy) ? { ...film, file: copy, was_at: film.file, kept: true } : { ...film, was_at: film.file, gone: true };
        } catch { return null; }
    }

    /** Where a film lies that does not change any more, for the agent that gets the notes. */
    lastingFile(film) {
        const kept = this._kept(film.id);
        return kept?.kept ? kept.file : film.file;
    }

    _keepFilm({ gone = false, older: _, kept: __, found_at: ___, was_at = null, ...film }) {
        const dir = path.join(this.dir, film.id);
        mkdirSync(dir, { recursive: true });
        const name = path.basename(film.file), half = path.join(dir, `${name}.new`);
        let copy = null;
        try {
            const { bavail, bsize } = statfsSync(dir);
            if (!gone && film.size <= MOST_COPY && bavail * bsize - film.size > LEAST_FREE) {
                copyFileSync(film.file, half);
                // it may have been made again in this very moment
                if (nameOf(half, statSync(half).size) === film.id) {
                    renameSync(half, path.join(dir, name));
                    copy = name;
                }
            }
        } catch { /* the notes are worth more than the film */ }
        rmSync(half, { force: true });
        writeWhole(path.join(dir, 'film.json'), { ...film, file: was_at ?? film.file, copy });
    }

    /** Adds the films that have notes and whose file is gone or holds another film by now. */
    _addKept(found) {
        let ids = [];
        try { ids = readdirSync(this.dir); } catch { return; }
        for (const id of ids) {
            if (!this._count(id)) continue;
            try {
                if (found.has(id)) {
                    if (!existsSync(path.join(this.dir, id, 'film.json'))) this._keepFilm(found.get(id));
                    continue;
                }
                const film = this._kept(id);
                if (film) found.set(id, { ...film, older: { file: film.was_at } });
            } catch { /* it is shown the next time */ }
        }
    }

    _count(id) { try { return this.notes(id).length; } catch { return 0; } }

    notes(id) {
        const file = path.join(this.dir, id, 'notes.json');
        let text;
        try {
            text = readFileSync(file, 'utf8');
        } catch (error) {
            if (['ENOENT', 'ENOTDIR'].includes(error.code)) return [];
            throw error; // or the next note would be written over all others
        }
        try { return JSON.parse(text); } catch {
            renameSync(file, `${file}.damaged-${Date.now()}`);
            return [];
        }
    }

    _write(id, notes) {
        const file = path.join(this.dir, id, 'notes.json');
        mkdirSync(path.dirname(file), { recursive: true });
        writeWhole(file, notes);
        return notes;
    }

    /**
     * Keeps a note, or a changed one, which then counts as not sent.
     * @param {Object} given - what checkedNote takes, and the id of an older note.
     * @param {Object<string, string>} pictures - frames that were drawn on, as data URLs of JPEGs.
     */
    keep(film, { id = null, ...given }, pictures = {}) {
        const checked = checkedNote(film, given);
        // the words first: a copy of the film may fail
        const notes = this.notes(film.id);
        const before = notes.find(note => note.id === id);
        if (id && !before) throw wrong('it is gone');
        const note = { id: before?.id ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, ...checked, at: Date.now(), letter: null };
        mkdirSync(path.join(this.dir, film.id), { recursive: true });
        for (const { frame, body } of drawnPictures(note, pictures)) writeFileSync(this.picture(film.id, note.id, frame), body);
        this._write(film.id, [...notes.filter(other => other !== before), note].sort((a, b) => a.from - b.from || a.to - b.to));
        if (!this._kept(film.id)) this._keepFilm(film);
        return note;
    }

    picture(id, note, frame) { return path.join(this.dir, id, `${note}-frame-${frame}.jpg`); }

    drop(id, note_id) {
        // its pictures go when the next one is deleted
        for (const { frame } of this.dropped?.note.lines ?? []) rmSync(this.picture(this.dropped.id, this.dropped.note.id, frame), { force: true });
        this.dropped = null;
        const notes = this.notes(id);
        const note = notes.find(entry => entry.id === note_id);
        if (!note) return;
        this._write(id, notes.filter(entry => entry !== note));
        this.dropped = { id, note };
    }

    putBack(id) {
        if (this.dropped?.id !== id) throw new Error('This note cannot be put back any more.');
        const { note } = this.dropped;
        this.dropped = null;
        this._write(id, [...this.notes(id), note].sort((a, b) => a.from - b.from || a.to - b.to));
    }

    /** Notes go in one letter; which one is written to each. */
    sent(id, note_ids, letter) {
        this._write(id, this.notes(id).map(note => note_ids.includes(note.id) ? { ...note, letter } : note));
    }

    /** The pictures of notes that are there: [{name, file}]. */
    pictures(id, notes) {
        return notes.flatMap(note => [...new Set(note.lines.map(({ frame }) => frame))].map(frame => ({ name: `note-${notes.indexOf(note) + 1}-frame-${frame}.jpg`, file: this.picture(id, note.id, frame) })))
            .filter(({ file }) => existsSync(file));
    }
}

/** Answers a request for a film, or for the piece of it that a browser asks for when it goes to another time. */
export function sendFilm(req, res, { file, size }, headers) {
    const known = { ...headers, 'content-type': 'video/mp4', 'accept-ranges': 'bytes' };
    const [, first, last] = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/) ?? [];
    let from = 0, to = size - 1;
    const part = !!(first || last);
    if (part) {
        if (first) [from, to] = [Number(first), last ? Math.min(Number(last), size - 1) : size - 1];
        else from = Math.max(0, size - Number(last));
        if (from > to) return res.writeHead(416, { ...known, 'content-range': `bytes */${size}` }).end();
    }
    res.writeHead(part ? 206 : 200, { ...known, 'content-length': to - from + 1, ...part ? { 'content-range': `bytes ${from}-${to}/${size}` } : {} });
    const stream = createReadStream(file, { start: from, end: to });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy()); // the browser breaks off most of them
    stream.pipe(res);
}
