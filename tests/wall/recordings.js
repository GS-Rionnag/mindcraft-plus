// The runs that were filmed: what each one is, how it stands against the others, and the notes of the owner to it. A run is a
// folder with run.json, film.mp4, ticks.json.gz (a row for each tick of the client) and events.jsonl.

import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { gunzipSync } from 'node:zlib';
import { sameMoment } from '../client/recording/moment.js';
import { checkedNote, drawnPictures } from './films.js';
import { frames } from './mp4.js';
import { findNote, newNumber, notesDir, notesOf, readJson, recordings_folder, setState, writeJson } from './note_file.mjs';

const TICKS_S = 20;
const LEAST_PAUSE = 20; // rows of thinking that are worth jumping over
const PACK_MS = 60000;
const ROWS_KEPT = 4; // runs whose rows are in memory

const modified = (file) => { try { return statSync(file).mtimeMs; } catch { return null; } };
const lengthOf = (s) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
/** Seconds against those of another run: "35 s faster". */
const against = (now, before) => Math.abs(now - before) < 0.5 ? 'as fast' : `${Math.abs(now - before) < 10 ? Math.abs(now - before).toFixed(1) : Math.round(Math.abs(now - before))} s ${now < before ? 'faster' : 'slower'}`;

/** What the notes to a film are in now: "sent", or what came last. null is not sent yet. */
export const stateOf = (note) => note.states.at(-1)?.state ?? null;

export class Recordings {
    constructor(dir = recordings_folder) {
        this.dir = dir;
        this.known = new Map(); // id: {at, film}
        this.rows = new Map(); // id: {ticks, events}
        this.dropped = null;
    }

    // ---- the runs ----

    /** Every run with a film, the newest first: {id, name, file, size, times, width, height, end, run}. */
    list() {
        let names = [];
        try { names = readdirSync(this.dir); } catch { /* none yet */ }
        const found = [];
        for (const id of names) {
            const [file, json] = ['film.mp4', 'run.json'].map(name => path.join(this.dir, id, name));
            const at = `${modified(file)} ${modified(json)}`;
            if (this.known.get(id)?.at !== at) {
                const run = readJson(json);
                const film = run && modified(file) ? frames(file) : null;
                this.known.set(id, { at, film: film && { id, name: run.title ?? run.scenario ?? id, file, size: statSync(file).size, at: run.began, run, ...film } });
                this.rows.delete(id);
            }
            const { film } = this.known.get(id);
            if (film) found.push(film);
        }
        return found.sort((a, b) => b.at - a.at);
    }

    get(id) { return this.list().find(film => film.id === id) ?? null; }

    /** The rows and events of a run: {ticks: [{field: value}], events}. */
    _rows(id) {
        if (!this.rows.has(id)) {
            let ticks = [], events = [];
            try {
                const { fields, ticks: rows } = JSON.parse(gunzipSync(readFileSync(path.join(this.dir, id, 'ticks.json.gz'))));
                const wanted = ['at', 'waits'].map(name => [name, fields.indexOf(name)]);
                ticks = rows.map(row => Object.fromEntries(wanted.map(([name, i]) => [name, row[i]])));
            } catch { /* a film without them can still be watched */ }
            try {
                events = readFileSync(path.join(this.dir, id, 'events.jsonl'), 'utf8').split('\n').filter(line => line).map(line => JSON.parse(line)).filter(event => Number.isInteger(event.n));
            } catch { /* as above */ }
            this.rows.set(id, { ticks, events });
            if (this.rows.size > ROWS_KEPT) this.rows.delete(this.rows.keys().next().value);
        }
        return this.rows.get(id);
    }

    /** Which one is the latest, and which the best so far. */
    shown() {
        const films = this.list();
        const told = readJson(path.join(this.dir, 'shown.json')) ?? {};
        const there = (id) => films.some(film => film.id === id) ? id : null;
        return { latest: there(told.latest) ?? films[0]?.id ?? null, best: there(told.best), by: told.by ?? null };
    }

    setBest(id) {
        writeJson(path.join(this.dir, 'shown.json'), { ...readJson(path.join(this.dir, 'shown.json')), best: id, by: 'owner' });
    }

    /** Stretches the player jumps over, in rows: [{from, to, text}]. */
    _pauses({ id, run }) {
        const { ticks, events } = this._rows(id);
        const pauses = [];
        for (let n = 0; n < ticks.length; n++) {
            if (!ticks[n].waits) continue;
            const from = n;
            while (ticks[n + 1]?.waits) n++;
            if (n - from + 1 >= LEAST_PAUSE) pauses.push({ from, to: n, text: `thought for ${Math.round((n - from + 1) / TICKS_S)} s${run.stand_in ? ' (made-up length)' : ''}` });
        }
        for (const { n, kind, data } of events) {
            if (kind !== 'stuck') continue;
            // told at its end with where it began, or, as the big run does, where it began: that ends the day, so it lasts until then
            const [from, to] = data?.from < n ? [data.from, n] : [n, ticks.length - 1];
            if (to > from) pauses.push({ from, to, text: `was stuck for ${Math.round((to - from + 1) / TICKS_S)} s` });
        }
        return pauses.sort((a, b) => a.from - b.from);
    }

    /** Seconds from a row to another without thinking, and what was thinking. */
    _time(id, from, to) {
        const rows = this._rows(id).ticks.slice(from, to + 1);
        const thought = rows.filter(({ waits }) => waits).length;
        return { seconds: ((rows.length || to - from + 1) - thought) / TICKS_S, thought: thought / TICKS_S };
    }

    /** The chapters of a run: [{id, title, from, to, seconds, result, edition}], from and to in pictures. */
    _chapters({ id, run, times }) {
        const per = run.film?.per_tick ?? 1;
        const rows = Math.floor(times.length / per);
        return (run.chapters ?? []).map((chapter, i, all) => {
            const from = Math.min(chapter.from, rows - 1), to = Math.max(from, Math.min(chapter.to ?? (all[i + 1]?.from ?? rows) - 1, rows - 1));
            return { ...chapter, from: from * per, to: (to + 1) * per - 1, ...this._time(id, from, to) };
        });
    }

    /** What the page says about a run, and what it needs to play it. */
    about(film) {
        const { id, run, times } = film;
        const per = run.film?.per_tick ?? 1;
        const films = this.list();
        const { latest, best, by } = this.shown();
        const before = films.find(other => other.at < film.at && other.run.scenario === run.scenario);
        // between two runs of one version, or on a busy PC, a difference is chance
        const told = before && run.clean !== false && before.run.clean !== false && !(run.commit && run.commit === before.run.commit);
        const chapters = this._chapters(film), chapters_before = told ? this._chapters(before) : [];
        const notes = this.notes(id);
        for (const chapter of chapters) {
            const same = chapters_before.find(other => other.id === chapter.id && other.edition === chapter.edition && other.result === chapter.result);
            chapter.against = same ? against(chapter.seconds, same.seconds) : null;
            chapter.open = notes.filter(note => note.from >= chapter.from && note.from <= chapter.to && !['good', 'kept'].includes(stateOf(note))).length;
        }
        const whole = this._time(id, 0, Math.floor(times.length / per) - 1);
        const alike = told && run.result === before.run.result && chapters.length === chapters_before.length && chapters.every(chapter => chapter.against);
        const far = chapters.at(-1);
        // the latest is the one the page calls so: of several days of one evening that is the middle one, and not a lucky one
        const shown = films.find(other => other.id === latest);
        const facts = [
            run.ended ? `${lengthOf(whole.seconds)}${alike ? `, ${against(whole.seconds, this._time(before.id, 0, Math.floor(before.times.length / (before.run.film?.per_tick ?? 1)) - 1).seconds)}${before.run.ended ? ' than last time' : ''}`.replace('as fast than', 'as fast as') : ''}`
                : `Broke off after ${lengthOf(whole.seconds)}`,
            whole.thought ? `${lengthOf(whole.thought)} more for thinking` : null,
            far && `Came as far as: ${far.title}`,
        ].filter(text => text);
        return {
            per_tick: per, latest: id === latest, best: id === best, best_by: id === best ? by : null, summary: facts.join('. '),
            newer: shown.at > film.at ? latest : null, chapters: chapters.map(({ id: name, title, from, to, seconds, result, against: words, open }) => ({ id: name, title, from, to, seconds, result: result ?? null, against: words, open })),
            pauses: this._pauses(film).map(({ from, to, text }) => ({ from: from * per, to: (to + 1) * per - 1, text })),
            warnings: [
                run.stand_in && 'A simple stand-in chose what to do next, not the bot\'s real brain.',
                run.clean === false && 'The PC was busy, so times do not count.',
                run.film?.pictures && per === 1 && 'The film is less smooth than the game.',
            ].filter(text => text),
        };
    }

    // ---- the same moment in another run ----

    /** Where another run does what this one does at a row: {n, same}, or null. See moment.js. */
    sameMoment(film, row, other) {
        const [one, two] = [film, other].map(({ id, run }) => { const { ticks, events } = this._rows(id); return { run: { chapters: [], ...run }, rows: ticks, events }; });
        return one.rows[row] ? sameMoment(one, row, two) : null;
    }

    /**
     * All notes that are to be looked at again: [{note, before: {id, from, to, clip}, after: {id, from, to, same, other_task, found}}]. None is left out, since
     * the owner can answer it nowhere else: when the newer run did not come to that part, found is false and it is shown from its
     * beginning, and after is null when its film is gone.
     * all: also those the owner has said something to.
     */
    changed({ all: also_done = false } = {}) {
        const films = this.list();
        const all = [];
        for (const id of this._names()) {
            for (const note of notesOf(id, this.dir)) {
                const last = also_done ? note.states.findLast(({ state }) => state === 'look') : note.states.at(-1);
                if (last?.state !== 'look') continue;
                const [film, other] = [id, last.run].map(name => films.find(entry => entry.id === name));
                const run = film?.run ?? readJson(path.join(this.dir, id, 'run.json'));
                const per = run?.film?.per_tick ?? 1, other_per = other?.run.film?.per_tick ?? 1;
                const row = Math.floor(note.from / per);
                const found = other && run ? this.sameMoment({ id, run }, row, other) : null;
                // as long as the note, and a little more, since nobody does it in the very same time
                const long = Math.max(note.to - note.from + 1, per * TICKS_S);
                const from = (found?.n ?? 0) * other_per;
                all.push({ note: this._seen(id, note), before: { id, from: note.from, to: note.to, from_s: note.from_s, to_s: note.to_s, clip: !film && existsSync(path.join(notesDir(id, this.dir), String(note.number), 'clip.mp4')), film: !!film },
                    after: other ? { id: other.id, from, from_s: other.times[from], to_s: other.times[Math.min(other.times.length - 1, from + Math.round(long / per * other_per * 1.25))], same: !!found?.same, other_task: !!found?.other_task, found: !!found } : null });
            }
        }
        return all;
    }

    _names() { try { return readdirSync(this.dir); } catch { return []; } }

    // ---- notes, for the page as those of films.js ----

    /** A note as the page gets it. */
    _seen(run, { number, letter = null, ...note }) { return { ...note, id: String(number), number, run, letter, state: stateOf(note) }; }

    notes(id) {
        return notesOf(id, this.dir).map(note => this._seen(id, note)).sort((a, b) => a.from - b.from || a.to - b.to);
    }

    _folder(id, number) { return path.join(notesDir(id, this.dir), String(number)); }

    keep(film, { id = null, ...given }, pictures = {}) {
        const checked = checkedNote(film, given);
        const before = id && notesOf(film.id, this.dir).find(({ number }) => String(number) === String(id));
        if (id && !before) throw new Error('This note cannot be kept: it is gone');
        if (before?.letter) throw new Error('This note is sent already. Write a new one, or say "Not what I meant" to it.');
        const per = film.run.film?.per_tick ?? 1;
        const row = Math.floor(checked.from / per);
        const chapter = (film.run.chapters ?? []).findLast(({ from }) => from <= row);
        const number = before?.number ?? newNumber(film.id, this.dir);
        const note = { number, ...checked, rows: [row, Math.floor(checked.to / per)], chapter: chapter?.id ?? null, at: Date.now(), letter: null, states: [] };
        for (const { frame, body } of drawnPictures(note, pictures)) writeFileSync(this.picture(film.id, number, frame), body);
        writeJson(path.join(this._folder(film.id, number), 'note.json'), note);
        return this._seen(film.id, note);
    }

    picture(id, number, frame) { return path.join(this._folder(id, number), `frame-${frame}.jpg`); }

    drop(id, number) {
        const note = notesOf(id, this.dir).find(entry => String(entry.number) === String(number));
        if (!note) return;
        if (note.letter) throw new Error('This note is sent already.');
        // what was put aside before goes now. Its empty folder stays, so that its number is not given again
        for (const run of this._names()) for (const aside of this._aside(run)) for (const name of readdirSync(aside)) rmSync(path.join(aside, name), { recursive: true, force: true });
        renameSync(this._folder(id, note.number), this._folder(id, `dropped-${note.number}`));
        this.dropped = { id, number: note.number };
    }

    putBack(id) {
        if (this.dropped?.id !== id) throw new Error('This note cannot be put back any more.');
        const { number } = this.dropped;
        renameSync(this._folder(id, `dropped-${number}`), this._folder(id, number));
        this.dropped = null;
    }

    /** The folders of deleted notes. */
    _aside(id) {
        const dir = notesDir(id, this.dir);
        try { return readdirSync(dir).filter(name => /^dropped-\d+$/.test(name)).map(name => path.join(dir, name)); } catch { return []; }
    }

    sent(id, numbers, letter) {
        for (const note of notesOf(id, this.dir)) {
            if (!numbers.includes(String(note.number))) continue;
            writeJson(path.join(this._folder(id, note.number), 'note.json'), { ...note, letter });
        }
    }

    /** Puts everything the bot did in the stretch of a note beside it. In a process of its own, since it cuts films. */
    async pack(id, numbers) {
        const { best } = this.shown();
        const script = `const [url, note, best] = process.argv.slice(1); (await import(url)).packNote(note, { best: best || null });`;
        for (const number of numbers) {
            // without it the note goes out all the same, with its place and its pictures
            await new Promise(resolve => {
                execFile(process.execPath, ['--input-type=module', '-e', script, new URL('../client/recording/package.js', import.meta.url).href, this._folder(id, number), best ? path.join(this.dir, best) : ''],
                    { windowsHide: true, timeout: PACK_MS }, error => {
                        if (error) console.error(`note ${number} was not packed: ${error.message.match(/^\w*Error: .*$/m)?.[0] ?? error.message}`);
                        resolve();
                    });
            });
        }
    }

    /** Notes whose letter has gone out are "sent". */
    arrived(id, letter) {
        for (const note of notesOf(id, this.dir)) if (note.letter === letter && !note.states.length) setState(note.number, 'sent', {}, this.dir);
    }

    pictures(id, notes) {
        return notes.flatMap(({ number, lines }) => [...new Set(lines.map(({ frame }) => frame))].map(frame => ({ name: `note-${number}-frame-${frame}.jpg`, file: this.picture(id, number, frame) })))
            .filter(({ file }) => existsSync(file));
    }

    /** Whether the owner can say this to a note now, and where the note is: {run, dir, note}. */
    mayAnswer(number, state, text) {
        const found = findNote(number, this.dir);
        if (!found) throw new Error('This note is not there any more.');
        // the agent may have moved the note on while the owner wrote, and "not what I meant" is worth hearing all the same
        const allowed = { not_meant: ['understood', 'changing', 'kept', 'look', 'good', 'not_yet', 'not_meant'], good: ['look', 'not_yet'], not_yet: ['look', 'good'] }[state];
        const last = found.note.states.at(-1);
        if (last?.state === state && (state !== 'not_meant' || last.text === text?.trim())) throw new Error('You said this already.');
        if (!allowed?.includes(last?.state)) throw new Error('This cannot be said to the note now. What came of it stands at the note.');
        if (state !== 'good' && !text?.trim()) throw new Error('Say in a few words what is different from what you meant.');
        return found;
    }

    answer(number, state, text) { return setState(number, state, { ...text?.trim() && { text: text.trim() } }, this.dir); }

    /** A picture an agent put to a state of a note, or the clip of it. */
    file(id, number, name) {
        if (!/^\d+$/.test(number) || !/^(clip\.mp4|[a-z_]+-\d+\.(jpg|png))$/.test(name)) return null;
        const file = path.join(this._folder(id, number), name);
        return this._names().includes(id) && existsSync(file) ? file : null;
    }
}
