// The runs that were filmed: what each one is, how it stands against the others, and the notes of the owner to it. A run is a
// folder with run.json, film.mp4, ticks.json.gz (a row for each tick of the client) and events.jsonl.

import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { checkedNote, drawnPictures } from './films.js';
import { frames } from './mp4.js';
import { findNote, newNumber, notesDir, notesOf, readJson, recordings_folder, setState, writeJson } from './note_file.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TICKS_S = 20;
const LEAST_PAUSE = 20; // rows of thinking that are worth jumping over
const CLOSE = 4; // blocks between the same moment in two runs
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
        this.in_main = new Map(); // "commit commit": whether the first is in the second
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
        for (const { n, kind, data } of events) if (kind === 'stuck' && data?.from < n) pauses.push({ from: data.from, to: n, text: `was stuck for ${Math.round((n - data.from + 1) / TICKS_S)} s` });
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
    async about(film) {
        const { id, run, times } = film;
        const per = run.film?.per_tick ?? 1;
        const films = this.list();
        const { latest, best, by } = this.shown();
        const before = films.find(other => other.at < film.at && other.run.scenario === run.scenario);
        const chapters = this._chapters(film), chapters_before = before ? this._chapters(before) : [];
        const notes = this.notes(id);
        for (const chapter of chapters) {
            const same = chapters_before.find(other => other.id === chapter.id && other.edition === chapter.edition && other.result === chapter.result);
            chapter.against = same ? against(chapter.seconds, same.seconds) : null;
            chapter.open = notes.filter(note => note.from >= chapter.from && note.from <= chapter.to && !['good', 'kept'].includes(stateOf(note))).length;
        }
        const whole = this._time(id, 0, Math.floor(times.length / per) - 1);
        const alike = before && run.result === before.run.result && chapters.length === chapters_before.length && chapters.every(({ against: told }) => told);
        const far = chapters.at(-1);
        const facts = [
            run.ended ? `${lengthOf(whole.seconds)}${alike ? `, ${against(whole.seconds, this._time(before.id, 0, Math.floor(before.times.length / (before.run.film?.per_tick ?? 1)) - 1).seconds)}${before.run.ended ? ' than last time' : ''}`.replace('as fast than', 'as fast as') : ''}`
                : `Broke off after ${lengthOf(whole.seconds)}`,
            whole.thought ? `${lengthOf(whole.thought)} more for thinking` : null,
            far && `Came as far as: ${far.title}`,
        ].filter(text => text);
        return {
            per_tick: per, latest: id === latest, best: id === best, best_by: id === best ? by : null, summary: facts.join('. '),
            newer: films[0].id === id ? null : films[0].id, chapters: chapters.map(({ id: name, title, from, to, seconds, result, against: told, open }) => ({ id: name, title, from, to, seconds, result: result ?? null, against: told, open })),
            pauses: this._pauses(film).map(({ from, to, text }) => ({ from: from * per, to: (to + 1) * per - 1, text })),
            not_yet: await this._notInIt(run),
            warnings: [
                run.stand_in && 'A simple stand-in chose what to do next, not the bot\'s real brain.',
                run.clean === false && 'The PC was busy, so times do not count.',
                run.film?.pictures && per === 1 && 'The film is less smooth than the game.',
            ].filter(text => text),
        };
    }

    /** What the owner said before and that is not in the code this run was made with. */
    async _notInIt(run) {
        const lessons = readJson(path.join(this.dir, '..', 'lessons.json')) ?? [];
        const missing = await Promise.all((Array.isArray(lessons) ? lessons : []).map(async ({ sentence, commit }) => !commit || run.commit && await this._isIn(commit, run.commit) === false ? sentence : null));
        return missing.filter(sentence => sentence);
    }

    /** Whether a commit is in another. null if that cannot be told. */
    _isIn(commit, other) {
        const key = `${commit} ${other}`;
        if (![commit, other].every(name => /^[0-9a-f]{7,40}$/.test(name))) return Promise.resolve(null);
        if (!this.in_main.has(key)) {
            this.in_main.set(key, new Promise(resolve => {
                execFile('git', ['merge-base', '--is-ancestor', commit, other], { cwd: root, windowsHide: true }, error => resolve(!error ? true : error.code === 1 ? false : null));
            }));
        }
        return this.in_main.get(key);
    }

    // ---- the same moment in another run ----

    /**
     * Where another run does what this one does at a row: the nearest place in the same chapter and task.
     * @returns {{row, same}} same is false when there is none, and row is then the start of the chapter. null without the chapter.
     */
    sameMoment(film, row, other) {
        const chapterAt = ({ run }, n) => (run.chapters ?? []).findLast(({ from }) => from <= n);
        const chapter = chapterAt(film, row);
        const there = chapter && (other.run.chapters ?? []).find(({ id }) => id === chapter.id);
        if (!there) return null;
        const [one, two] = [this._rows(film.id), this._rows(other.id)];
        const taskAt = (events, from, n) => events.findLast(event => event.kind === 'task' && event.n >= from && event.n <= n)?.text ?? null;
        const task = taskAt(one.events, chapter.from, row);
        const at = one.ticks[row]?.at;
        const next = other.run.chapters[other.run.chapters.indexOf(there) + 1];
        const last = Math.min(there.to ?? Infinity, next ? next.from - 1 : Infinity, two.ticks.length - 1);
        const tasks = two.events.filter(({ kind }) => kind === 'task');
        let best = null, now = null, i = 0;
        for (let n = 0; n <= last; n++) {
            while (tasks[i]?.n <= n) now = tasks[i++];
            if (n < there.from || !at || !two.ticks[n].at || (now?.n >= there.from ? now.text : null) !== task) continue;
            const away = Math.hypot(...at.map((value, k) => value - two.ticks[n].at[k]));
            if (away <= CLOSE && away < (best?.away ?? Infinity)) best = { row: n, away };
        }
        return best ? { row: best.row, same: true } : { row: there.from, same: false };
    }

    /** Notes that can be looked at again: [{note, before: {id, from, to, clip}, after: {id, from, to, same}}]. */
    changed() {
        const films = this.list();
        const all = [];
        for (const id of this._names()) {
            for (const note of notesOf(id, this.dir)) {
                const last = note.states.at(-1);
                if (last?.state !== 'look') continue;
                const [film, other] = [id, last.run].map(name => films.find(entry => entry.id === name));
                if (!other) continue;
                const run = film?.run ?? readJson(path.join(this.dir, id, 'run.json'));
                const per = run?.film?.per_tick ?? 1, other_per = other.run.film?.per_tick ?? 1;
                const row = Math.floor(note.from / per);
                const found = this.sameMoment({ id, run }, row, other);
                if (!found) continue;
                // as long as the note, and a little more, since nobody does it in the very same time
                const long = Math.max(note.to - note.from + 1, per * TICKS_S);
                const from = found.row * other_per;
                all.push({ note: this._seen(id, note), before: { id, from: note.from, to: note.to, from_s: note.from_s, to_s: note.to_s, clip: !film && existsSync(path.join(notesDir(id, this.dir), String(note.number), 'clip.mp4')), film: !!film },
                    after: { id: other.id, from, from_s: other.times[from], to_s: other.times[Math.min(other.times.length - 1, from + Math.round(long / per * other_per * 1.25))], same: found.same } });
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
        rmSync(this._folder(id, note.number), { recursive: true, force: true });
        this.dropped = { id, note };
    }

    putBack(id) {
        if (this.dropped?.id !== id) throw new Error('This note cannot be put back any more.');
        const { note } = this.dropped;
        this.dropped = null;
        const number = newNumber(id, this.dir);
        writeJson(path.join(this._folder(id, number), 'note.json'), { ...note, number });
    }

    sent(id, numbers, letter) {
        for (const note of notesOf(id, this.dir)) {
            if (!numbers.includes(String(note.number))) continue;
            writeJson(path.join(this._folder(id, note.number), 'note.json'), { ...note, letter });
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

    /** What the owner says to a note that came back. */
    answer(number, state, text) {
        const found = findNote(number, this.dir);
        if (!found) throw new Error('This note is not there any more.');
        const allowed = { not_meant: ['understood', 'changing', 'kept'], good: ['look', 'not_yet', 'good'], not_yet: ['look', 'good', 'not_yet'] }[state];
        if (!allowed?.includes(stateOf(found.note))) throw new Error('This cannot be said to the note now. Load the page again.');
        if (state !== 'good' && !text?.trim()) throw new Error('Say in a few words what is different from what you meant.');
        return { run: found.run, note: setState(number, state, { ...text?.trim() && { text: text.trim() } }, this.dir), dir: found.dir };
    }

    /** A picture an agent put to a state of a note, or the clip of it. */
    file(id, number, name) {
        if (!/^\d+$/.test(number) || !/^(clip\.mp4|[a-z_]+-\d+\.(jpg|png))$/.test(name)) return null;
        const file = path.join(this._folder(id, number), name);
        return this._names().includes(id) && existsSync(file) ? file : null;
    }
}
