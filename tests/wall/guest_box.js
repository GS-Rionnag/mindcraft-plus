// The owner's side of the invited guests, in the server of their own page: who is invited, what they wrote, what of it goes to the bot,
// and which answers go back. guests/box.js says which file is whose. What lies in the box came from the internet, so it is
// checked here as if the guests' program had not done it: that one could be in the wrong hands.

import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { LIMITS, writeWhole } from './guests/box.js';
import { checkedNote, clean, cleanName } from './guests/notes.js';
import { PublicFilms } from './public_films.js';
import { guest_folder } from './public_start.js';
import { PublicState } from './public_state.js';
import { secretIn } from './public_words.js';
import { addressFor } from './public_yes.js';

const TICK_MS = 500;
const TELL_MS = 15000; // the guests' program stops when it hears nothing for a minute
const DAY = 24 * 3600 * 1000;
const INVITE_MS = 7 * DAY;
const TOGETHER_MS = 2 * 60000; // notes of one guest in this time are one mail
const AGAIN_MS = 10 * 60000;
const TRIES = 3; // to send a mail that did not go out, before the owner has to press
export const A_DAY = { guest: 10, all: 30 }; // notes that go to the bot
const MOST_FILE = 128 * 1024, MOST_PEOPLE = 4 * 1024 * 1024;
const MOST_LOOK = LIMITS.all + 200; // files in the box: more were not put there by our program
const MOST_GUESTS = 100, MOST_ANSWER = 4000, KEPT = 2000, TOLD = 50;
const HELD_MS = 60000, HOLD_MS = 10000; // how long the mark of an owner's page counts, and how often it is made new
const BUSY = ['EBUSY', 'EPERM', 'EACCES']; // Windows, while somebody else has the file open
const ADDRESS = 'https://mindcraft.rionnag.net';

const hashOf = (text) => createHash('sha256').update(text).digest('hex');
const newId = () => randomBytes(8).toString('hex');
const minutes = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const share = (value) => `${Math.round(value * 100)}%`;

/** What a file says that the guests' program wrote, or null. It may be anything. Throws when it cannot be read just now. */
function readBox(file, most) {
    try {
        const about = lstatSync(file);
        return about.isFile() && about.size <= most ? JSON.parse(readFileSync(file, 'utf8')) : null;
    } catch (error) {
        if (BUSY.includes(error.code)) throw error;
        return null;
    }
}

/** Where the lines of a drawing are, in words. The numbers are in the data. */
function drawnWords(lines) {
    const frames = [...new Set(lines.map(({ frame }) => frame))].slice(0, 5).map(frame => {
        const points = lines.filter(line => line.frame === frame).flatMap(line => line.points);
        const [xs, ys] = [0, 1].map(i => points.map(point => point[i]).sort((a, b) => a - b));
        return `frame ${frame}, between ${share(xs[0])} and ${share(xs.at(-1))} from the left and ${share(ys[0])} and ${share(ys.at(-1))} from the top`;
    });
    return `They drew on the picture: ${frames.join('; ')}.`;
}

export class GuestBox {
    /** @param {Wall} wall - whose films, tests and mail these are */
    constructor(wall, { dir = guest_folder, state = new PublicState(), clock = Date.now } = {}) {
        Object.assign(this, { wall, dir, state, clock });
        this.films = new PublicFilms(path.join(state.dir, 'films'));
        this.told_text = '';
        this.told_at = 0;
        this.sending = null;
        this.live = new Map(); // the public name of a test: what it is about. It may end while the guest still writes
        this.checked = { names: null, texts: new Map() };
        this.problem = null;
        this.people = {};
        this.by = randomBytes(8).toString('hex');
        this.own = { on: false, trusts: true, guests: [], notes: [], went: [] }; // went: {guest, at} for each note that went out, also when it is deleted later
        this.closed = 'The page has just been started.'; // why it does nothing with the guests, or null
    }

    /** Takes the folder and reads what is in it. When that cannot be, closed says why, and nothing is ever written there. */
    open() {
        const file = path.join(this.dir, 'own.json');
        try {
            mkdirSync(path.join(this.dir, 'box', 'notes'), { recursive: true });
            this._hold();
            let own = this.own;
            try { own = JSON.parse(readFileSync(file, 'utf8')); } catch (error) {
                // written over, all invites and notes would be gone
                if (error.code !== 'ENOENT') throw new Error(`${file} cannot be read. Put it right, or take it away to begin without any guest. Then start this page again.`, { cause: error });
            }
            if (![own?.guests, own?.notes, own?.went].every(Array.isArray)) throw new Error(`${file} is not what this page wrote. Put it right, or take it away to begin without any guest. Then start this page again.`);
            this.own = own;
            this.closed = null;
        } catch (error) {
            this._release();
            this.closed = error.message;
            return this;
        }
        const cut_off = this.own.notes.filter(({ state }) => state === 'sending');
        for (const note of cut_off) this._maybe(note, 'The page was closed while it was being sent. It may have arrived');
        if (cut_off.length) this._save();
        return this;
    }

    // ---- one owner's page for one folder ----
    // Two would each write their own old list over that of the other. That takes away guests and their passkeys, and mails notes twice.

    get _mark() { return path.join(this.dir, 'owner.json'); }

    _hold() {
        const mark = () => writeFileSync(this._mark, JSON.stringify({ pid: process.pid, by: this.by }), { flag: 'wx' }); // fails when there is one
        try { mark(); } catch (error) {
            if (error.code !== 'EEXIST') throw error;
            if (this._isHeld()) throw new Error("Another owner's page on this computer looks after the guests, so this one does not.", { cause: error });
            rmSync(this._mark, { force: true });
            mark();
        }
        this.held_at = Date.now();
    }

    /** Whether the page that made the mark still runs. The time is looked at too, since the number of an ended program is given to another one. */
    _isHeld() {
        try {
            if (Date.now() - lstatSync(this._mark).mtimeMs > HELD_MS) return false;
            process.kill(JSON.parse(readFileSync(this._mark, 'utf8')).pid, 0);
            return true;
        } catch (error) { return !['ENOENT', 'ESRCH'].includes(error.code); } // one that is just being made is somebody's
    }

    _isMine() {
        try { return JSON.parse(readFileSync(this._mark, 'utf8')).by === this.by; } catch (error) {
            if (BUSY.includes(error.code)) throw error; // nobody knows just now
            return false;
        }
    }

    _release() {
        try { if (this._isMine()) rmSync(this._mark, { force: true }); } catch { /* it ends by itself in a minute */ }
    }

    /** Before each word to the folder: after a long stop, such as a debugger, another page may have taken it. */
    _own() {
        if (!this.closed && !this._isMine()) this.closed = "Another owner's page has taken over the guests. Start this one again when that has ended.";
        if (this.closed) throw new Error(this.closed);
        if (Date.now() - this.held_at < HOLD_MS) return;
        this.held_at = Date.now();
        utimesSync(this._mark, new Date(), new Date());
    }

    _write(name, value) {
        this._own();
        writeWhole(path.join(this.dir, name), value, true);
    }

    start() {
        this.open();
        if (this.closed) {
            console.error(`Guests: ${this.closed}`);
            return this;
        }
        const work = () => { try { this.tick(); } catch (error) { this.problem = error.message; } };
        work();
        this.timer = setInterval(work, TICK_MS);
        this.timer.unref();
        return this;
    }

    stop() {
        clearInterval(this.timer);
        this._release();
        this.closed = 'The page has ended.';
    }

    get on() { return !this.closed && this.own.on && this.state.settings().on; }

    _save() { this._write('own.json', this.own); }
    _guest(id) { return this.own.guests.find(guest => guest.id === id) ?? null; }
    _people() {
        const file = path.join(this.dir, 'box', 'people.json');
        try {
            const people = readBox(file, MOST_PEOPLE);
            this.damaged = !people && !!lstatSync(file, { throwIfNoEntry: false });
            this.people = people ?? {};
        } catch { /* it is being written: what it said before */ }
        return this.people;
    }

    tick() {
        this._own();
        this._seeLive();
        this._take();
        this._learnAnswers();
        if (!this.sending) this.sending = this._pass().catch(error => { this.problem = error.message; }).finally(() => { this.sending = null; });
        this._tell();
    }

    // ---- out of the box ----

    _seeLive() {
        for (const [name, key] of Object.entries(this.state.told()?.live ?? {})) {
            const view = typeof key === 'string' ? this.wall.runs.get(key)?.view : null;
            if (!view) continue;
            const part = view.part?.about ?? view.part?.name;
            this.live.delete(name); // so that the oldest is the first
            this.live.set(name, [`a test that ran then: ${view.about}`, part && `Part: ${part}`, view.doing && `It did: ${view.doing}`, `The run: ${key}`, view.whose && `Workspace: ${view.whose}`].filter(words => words).join('. '));
        }
        for (const [name] of this.live) if (this.live.size > 200) this.live.delete(name);
    }

    /** Takes what the guests wrote. A file goes only after what it said is kept. */
    _take() {
        const folder = path.join(this.dir, 'box', 'notes'), taken = [];
        for (const name of readdirSync(folder).slice(0, MOST_LOOK)) {
            const file = path.join(folder, name), id = name.match(/^([0-9a-f]{24})\.json$/)?.[1];
            if (!id && Date.now() - (lstatSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) < 60000) continue; // it is being written
            let note = null;
            try { note = id && !this.own.notes.some(kept => kept.id === id) ? this._read(file) : null; } catch (error) {
                if (BUSY.includes(error.code)) continue; // the next time
                this.odd = error; // in a way nobody thought of: it may not keep the others from being taken
            }
            if (note) this.own.notes.push({ id, ...note });
            taken.push({ file, note });
        }
        if (!taken.length) return;
        const done = this.own.notes.filter(({ state }) => ['sent', 'answered'].includes(state));
        const old = new Set(done.slice(0, Math.max(0, done.length - KEPT)));
        this.own.notes = this.own.notes.filter(note => !old.has(note));
        this._save();
        this._tell(); // so that it never vanishes from the guest's list
        for (const { file } of taken) rmSync(file, { force: true, recursive: true });
    }

    /** What a file in the box says, or null when it is nothing a guest may write. */
    _read(file) {
        const { guest: from, at: _, ...rest } = readBox(file, MOST_FILE) ?? {}, guest = this._guest(from), note = checkedNote(rest);
        if (!guest || !note) return null;
        const now = this.clock(), mine = this.own.notes.filter(kept => kept.guest === from), waits = ({ state }) => state === 'waiting';
        if (mine.filter(waits).length >= LIMITS.waiting || mine.filter(({ at }) => now - at < DAY / 24).length >= LIMITS.hour || this.own.notes.filter(waits).length >= LIMITS.all) return null;
        return { guest: from, name: guest.name, at: now, kind: note.kind, text: note.text, ...this._place(note), state: 'waiting', tries: 0, problem: null, letter: null, answer: null, answers: [] };
    }

    /** What a note is about: place for the guest, about for the bot, and what the owner's page needs. The names in the note are those of the public page. */
    _place({ kind, live, film: name, from, to, lines }) {
        if (kind === 'message') return { place: 'A message', about: 'nothing in particular' };
        if (kind === 'live') return { place: 'A live test', about: this.live.get(live) ?? 'a live test that is gone' };
        this.films.refresh();
        const id = Object.entries(this.state.settings().shown).find(([item, yes]) => item.startsWith('film ') && yes?.key && this.films.get(yes.what) && addressFor(yes.key, this.films.get(yes.what).id) === name)?.[0].slice(5);
        const film = id && this.wall._film(id)?.film;
        if (!film || to >= film.times.length || lines.some(({ frame }) => frame >= film.times.length)) return { place: 'A film', about: 'a film that is gone, or another version of it' };
        const [from_s, to_s] = [film.times[from], film.times[to]], when = minutes(from_s) === minutes(to_s) ? minutes(from_s) : `${minutes(from_s)} to ${minutes(to_s)}`;
        return { place: `A film, ${when}`, film: { id, from, to, from_s, to_s, lines }, drawn: lines.length ? drawnWords(lines) : null,
            about: `the film "${film.name}", ${from === to ? `frame ${from}` : `frames ${from} to ${to}`} (from 0), at ${when}. ${film.run ? `The run: ${id}` : `File: ${film.file}`}` };
    }

    // ---- to the bot ----

    /** How many notes went to the bot in the last day: of one guest, or of all. */
    _today(guest = null) { return this.own.went.filter(went => this.clock() - went.at < DAY && (!guest || went.guest === guest)).length; }

    /** Whether a note waits for the owner, and why: 'off', 'limit', 'failed', or null when it goes by itself. */
    _waitsFor(note) {
        const guest = this._guest(note.guest);
        if (!guest || guest.paused || !guest.trusted || !this.own.trusts) return 'off';
        if (note.tries >= TRIES) return 'failed';
        return this._today(note.guest) >= A_DAY.guest || this._today() >= A_DAY.all ? 'limit' : null;
    }

    async _pass() {
        for (const { id } of [...this.own.guests]) {
            if (!this.on) return;
            const now = this.clock();
            const mine = this.own.notes.filter(note => note.guest === id && note.state === 'waiting' && !this._waitsFor(note)).sort((a, b) => a.at - b.at);
            if (!mine.length || now - mine[0].at < TOGETHER_MS || mine.some(({ tried }) => tried && now - tried < AGAIN_MS)) continue;
            await this._send(mine.slice(0, Math.min(A_DAY.guest - this._today(id), A_DAY.all - this._today())), false);
        }
    }

    /** Counts a note for the day. */
    _went({ guest, tried }) { this.own.went = [...this.own.went.filter(({ at }) => this.clock() - at < DAY), { guest, at: tried ?? this.clock() }]; }

    /** One of which nobody knows whether it arrived: it counts as if it had, and only the owner sends it again. */
    _maybe(note, problem) {
        this._went(note);
        Object.assign(note, { state: 'waiting', tries: TRIES, problem });
    }

    /** One mail with these notes of one guest. */
    async _send(notes, by_owner) {
        const [{ guest, name }] = notes, { feedback } = this.wall, now = this.clock();
        for (const { letter } of notes) if (letter) feedback.replace(letter, null); // one that did not go out
        const entry = feedback.keep({ at: notes[0].at, text: notes.map(({ text }) => text).filter(text => text).join('\n\n'), test: { about: notes.map(({ place }) => place).join(', '), part: null },
            guest: { id: guest, name, by_owner, used: { guest: this._today(guest) + notes.length, all: this._today() + notes.length, most: A_DAY }, notes: notes.map(({ text, about, drawn = null }) => ({ text, about, drawn })) }, more: { notes } });
        for (const note of notes) Object.assign(note, { state: 'sending', letter: entry.id, tried: now, problem: null });
        this._save();
        this._tell();
        await this.wall._mailOut(entry.id).catch(() => {}); // it stands in the entry
        for (const note of notes) if (entry.state === 'sent') this._went(note);
        for (const note of notes) if (entry.may_be_there && entry.state !== 'sent') this._maybe(note, entry.problem);
        else Object.assign(note, entry.state === 'sent' ? { state: 'sent', sent: now } : { state: 'waiting', tries: note.tries + 1, problem: entry.problem ?? 'It could not be sent' });
        this._save();
        this._tell();
    }

    // ---- back to the guest ----

    _learnAnswers() {
        const letters = new Map(this.wall.feedback.entries.filter(({ guest }) => guest).map(entry => [entry.id, entry.answers]));
        let found = false;
        for (const note of this.own.notes) {
            const answers = letters.get(note.letter) ?? [];
            if (note.state !== 'sent' || answers.length <= note.answers.length) continue;
            note.answers = answers.map(({ text }) => clean(text).slice(0, MOST_ANSWER));
            found = true;
        }
        if (found) this._save();
        if (this.own.notes.some(({ state, answers, sent }) => state === 'sent' && !answers.length && this.clock() - sent < 7 * DAY)) this.wall._mail().catch(() => {});
    }

    /** Why a text stays here: {why, found}, or null. The same check as for all that is public. */
    _secret(text) {
        const names = this.state.names();
        if (this.checked.names !== names || this.checked.texts.size > 5000) this.checked = { names, texts: new Map() };
        if (!this.checked.texts.has(text)) this.checked.texts.set(text, secretIn(text, names));
        return this.checked.texts.get(text);
    }

    /** The answers of a note: those the guest may read, and those that stay here, with why. */
    _answers({ answer, answers }) {
        const all = [...answers, ...answer ? [answer] : []].map(text => ({ text, secret: this._secret(text) }));
        return { open: all.filter(({ secret }) => !secret).map(({ text }) => text), held: all.filter(({ secret }) => secret) };
    }

    /** Writes for the guests' program what it may know. */
    _tell() {
        const { on } = this, waiting = this.own.notes.filter(({ state }) => ['waiting', 'sending'].includes(state));
        const notes = this.own.guests.flatMap(({ id }) => {
            const mine = this.own.notes.filter(({ guest }) => guest === id).sort((a, b) => b.at - a.at);
            return [...mine.filter(note => waiting.includes(note)), ...mine.filter(note => !waiting.includes(note)).slice(0, TOLD)];
        }).map(note => {
            const { open, held } = this._answers(note);
            const state = note.state === 'waiting' && this._waitsFor(note) ? this._waitsFor(note) === 'limit' ? 'limit' : 'owner' : note.state === 'sending' ? 'waiting' : note.state;
            return { id: note.id, guest: note.guest, at: note.at, kind: note.kind, text: note.text, place: note.place, state, answers: open, coming: held.length > 0 && !note.answer };
        });
        const guests = this.own.guests.map(({ id, name, paused, keys_from, invite }) => ({ id, name, paused, keys_from, invite: invite && { hash: invite.hash, ends: invite.ends }, waiting: waiting.filter(({ guest }) => guest === id).length }));
        const out = { on, guests, waiting: waiting.length, notes }, text = JSON.stringify(out);
        if (text === this.told_text && Math.abs(this.clock() - this.told_at) < TELL_MS) return;
        const at = this.clock();
        this._write('out.json', { at, ...out });
        [this.told_text, this.told_at] = [text, at];
        this.problem = null;
    }

    // ---- the owner's page ----

    /** What the owner's page draws. */
    told() {
        if (this.closed) return { closed: this.closed, on: false, open: false, guests: [], notes: [] };
        const people = this._people(), now = this.clock();
        return {
            closed: null, on: this.own.on, open: this.on, trusts: this.own.trusts,
            problem: this.damaged ? `No guest can sign in: ${path.join(this.dir, 'box', 'people.json')} is damaged. Put it right, or take it away and make a new link for each guest.` : this.problem, limits: A_DAY, today: this._today(),
            guests: this.own.guests.map(({ id, name, made, paused, trusted, invite, keys_from }) => {
                const person = Object.hasOwn(people, id) ? people[id] : null;
                const signed = Array.isArray(person?.keys) && person.keys.some(key => key?.made > (keys_from ?? 0));
                const used = Array.isArray(person?.used) && person.used.includes(invite?.hash);
                return { id, name, made, paused, trusted, signed, seen: Number(person?.seen) || null, notes: this.own.notes.filter(({ guest }) => guest === id).length, invited_until: invite && !used && invite.ends > now ? invite.ends : null };
            }),
            notes: [...this.own.notes].sort((a, b) => b.at - a.at).filter((note, i) => i < 200 || ['waiting', 'sending'].includes(note.state)).map(note => {
                const { open, held } = this._answers(note);
                return { id: note.id, guest: note.guest, name: note.name, at: note.at, text: note.text, place: note.place, film: note.film ?? null, state: note.state, letter: note.state === 'sent' ? note.letter : null, problem: note.problem,
                    waits_for: note.state === 'waiting' ? this._waitsFor(note) : null, own: !!note.answer, answers: open, held: held.map(({ text, secret }) => ({ text, why: `${secret.why} ("${secret.found}")` })) };
            }),
        };
    }

    _invite(guest) {
        const token = randomBytes(16).toString('base64url'), now = this.clock();
        // only its hash is kept, so the link is there once
        guest.invite = { hash: hashOf(token), ends: now + INVITE_MS };
        const address = this.state.settings().address ?? process.env.TEST_GUEST_ADDRESS ?? ADDRESS;
        return `${address.replace(/\/+$/, '')}/guest/#${token}`;
    }

    /**
     * What the owner's page asks for: one of {on}, {trusts}, {invite: name}, and for a guest {again}, {pause, is}, {trust, is}, {out}, {remove}, and for
     * a note {pass}, {answer, text}, {drop}.
     * @returns {{link}} for an invite
     */
    async change(what) {
        this._own();
        const [[act, value] = []] = Object.entries(what ?? {});
        const guest = ['again', 'pause', 'trust', 'out', 'remove'].includes(act) ? this._guest(value) : null;
        const note = ['pass', 'answer', 'drop'].includes(act) ? this.own.notes.find(({ id }) => id === value) : null;
        let link = null;
        if (guest) {
            if (act === 'again') link = this._invite(guest);
            else if (act === 'pause') guest.paused = what.is === true;
            else if (act === 'trust') guest.trusted = what.is === true;
            else if (act === 'out') Object.assign(guest, { keys_from: this.clock(), invite: null });
            else this.own.guests = this.own.guests.filter(one => one !== guest);
        } else if (note) {
            if (note.state === 'sending') throw new Error('It is being sent at this moment.');
            if (act === 'drop') this.own.notes = this.own.notes.filter(one => one !== note);
            else if (act === 'answer') {
                const text = clean(what.text ?? '').slice(0, MOST_ANSWER), secret = text && this._secret(text);
                if (!text) throw new Error('There are no words in it.');
                if (secret) throw new Error(`The guest would read this on the internet, and it holds ${secret.why} ("${secret.found}").`);
                note.answer = text;
                if (note.state === 'waiting') note.state = 'answered';
            } else if (note.state === 'waiting') return void await this._send([note], true);
        } else if (act === 'on' && typeof value === 'boolean') this.own.on = value;
        else if (act === 'trusts' && typeof value === 'boolean') this.own.trusts = value;
        else if (act === 'invite' && typeof value === 'string') {
            const name = cleanName(value);
            if (!name) throw new Error('Write a name first.');
            if (this.own.guests.length >= MOST_GUESTS) throw new Error(`There are ${MOST_GUESTS} guests already.`);
            const fresh = { id: newId(), name, made: this.clock(), paused: false, trusted: true, keys_from: 0, invite: null };
            link = this._invite(fresh);
            this.own.guests.push(fresh);
        } else throw new Error('It is not there any more.');
        this._save();
        this._tell();
        return link && { link };
    }
}
