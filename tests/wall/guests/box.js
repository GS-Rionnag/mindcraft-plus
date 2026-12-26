// The folder between the guests' program and the owner's page. Each writes only its own part of it:
//
// out.json, by the owner's page: {at, on, guests: [{id, name, paused, keys_from, invite: {hash, ends} | null, waiting}], waiting, notes: [{id, guest,
//   at, kind, text, place, state, answers: [text], coming}]}. All of it may be known to whoever takes the guests' program over.
// box/people.json, by the guests' program: {<guest>: {keys, sessions, used: [hashes of invites], seen}}
// box/notes/<id>.json, by the guests' program: a note, until the owner's page has taken it.
// owner.json, by the owner's page: {pid, by}, which of them this folder belongs to. A second one does not touch it (guest_box.js).
// own.json, by and for the owner's page alone (guest_box.js). The guests' program cannot read it.

import { randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { checkedNote } from './notes.js';

const STALE_MS = 60000; // without a word from the owner's page: then nobody could switch this off
const HOUR = 3600 * 1000;
/** Words that the guest may read. All else that goes wrong is told as one sentence. */
export class Told extends Error {}
export const LIMITS = { hour: 20, waiting: 100, all: 1000 };

/**
 * Writes a file as a whole or not at all. While the other side reads it, Windows refuses for a moment.
 * @param {boolean} flush - also when the power goes. Only for the owner's page: node does not let a program with --permission do it.
 */
export function writeWhole(file, value, flush = false) {
    const fresh = `${file}.new`;
    const open = openSync(fresh, 'w');
    try {
        writeFileSync(open, JSON.stringify(value));
        if (flush) fsyncSync(open);
    } finally { closeSync(open); }
    for (let tries = 0; ; tries++) {
        try { return renameSync(fresh, file); } catch (error) { if (tries >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error; }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
}

export class Box {
    constructor(dir, clock = Date.now) {
        this.dir = dir;
        this.clock = clock;
        this.read_at = null;
        this.out = null;
        this.waiting = new Map(); // id: a note that the owner's page has not taken yet
        mkdirSync(path.join(dir, 'box', 'notes'), { recursive: true });
        try { this.people = JSON.parse(readFileSync(this._file('people.json'), 'utf8')); } catch (error) {
            // a file that is there and cannot be read is not written over: everybody would have to be invited again
            if (error.code !== 'ENOENT') throw new Error('box/people.json cannot be read.');
            this.people = {};
        }
        for (const name of readdirSync(path.join(dir, 'box', 'notes'))) {
            try { this.waiting.set(name.slice(0, 24), JSON.parse(readFileSync(path.join(dir, 'box', 'notes', name), 'utf8'))); } catch { /* half written, or just taken */ }
        }
        this.refresh();
    }

    _file(...name) { return path.join(this.dir, 'box', ...name); }

    /** Reads what the owner's page says. Anything odd counts as off. */
    refresh() {
        const file = path.join(this.dir, 'out.json');
        try {
            const { mtimeMs, size } = statSync(file), at = `${mtimeMs} ${size}`;
            if (at === this.read_at) return;
            const out = JSON.parse(readFileSync(file, 'utf8'));
            if (!Array.isArray(out.guests) || !Array.isArray(out.notes)) throw new Error('not known');
            this.out = out;
            this.read_at = at;
            for (const { id } of out.notes) this.waiting.delete(id);
            for (const [id, { guest }] of this.waiting) if (!this.guest(guest)) this.waiting.delete(id);
        } catch (error) {
            if (error.code === 'EPERM' || error.code === 'EBUSY') return; // it is being written
            this.out = this.read_at = null;
        }
    }

    get on() { return this.out?.on === true && Math.abs(this.clock() - this.out.at) < STALE_MS; }

    guest(id) { return this.out?.guests.find(guest => guest.id === id) ?? null; }

    person(id) { return Object.hasOwn(this.people, id) ? this.people[id] : null; }

    /** Changes what is known of a guest: their passkeys and where they are signed in. */
    know(id, change) {
        const next = { keys: [], sessions: [], used: [], seen: null, ...this.person(id), ...change };
        const people = Object.fromEntries(Object.entries({ ...this.people, [id]: next }).filter(([name]) => this.guest(name)));
        writeWhole(this._file('people.json'), people);
        this.people = people;
    }

    /** The guest's notes, the newest first. */
    notes(guest) {
        const fresh = [...this.waiting].filter(([, note]) => note.guest === guest).map(([id, { at, kind, text }]) => ({ id, at, kind, text, place: null, state: 'waiting', answers: [], coming: false }));
        return [...fresh, ...(this.out?.notes ?? []).filter(note => note.guest === guest)].sort((a, b) => b.at - a.at);
    }

    /** Why this guest cannot write now, in words for them, or null. */
    full(guest) {
        const mine = [...this.waiting.values()].filter(note => note.guest === guest).length;
        if (this.waiting.size + (this.out.waiting ?? 0) >= LIMITS.all) return 'The box is full. Try again later.';
        if (mine + (this.guest(guest)?.waiting ?? 0) >= LIMITS.waiting) return `You have ${LIMITS.waiting} notes waiting. More can come when some of them are read.`;
        if (this.notes(guest).filter(({ at }) => this.clock() - at < HOUR).length >= LIMITS.hour) return `That were ${LIMITS.hour} notes in an hour. Try again later.`;
        return null;
    }

    /** Puts a note into the box. Throws with words for the guest. */
    put(guest, sent) {
        const why = this.full(guest);
        if (why) throw new Told(why);
        const note = checkedNote(sent);
        if (!note) throw new Told('This note cannot be sent. It may be too long, or its drawing too large.');
        const id = randomBytes(12).toString('hex'), kept = { guest, at: this.clock(), ...note };
        writeWhole(this._file('notes', `${id}.json`), kept);
        this.waiting.set(id, kept);
        return id;
    }
}
