// What the owner's page and the public page tell each other, in two files, each written by one of them. So neither has to ask the
// other, and nothing for the owner can be reached through the public page.
//
// settings.json, by the owner's page: {on, hidden: [ids of letters and films], names: [never shown], places: [workspaces, computers], address}
// state.json, by the public page: {pid, port, watching}

import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir, hostname, userInfo } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { namesIn } from './public_words.js';

export const public_folder = process.env.TEST_PUBLIC_DIR || path.join(process.env.LOCALAPPDATA || path.join(homedir(), '.local/share'), 'mindcraft-plus-tests', 'public');
const FIRST = { on: true, hidden: [], names: [], places: [] };
const PLAIN = /^(?:computer|desktop|laptop|pc|localhost|user|admin|root|owner|minecraft|mindcraft-plus)$/i; // tells nothing, or everyone knows it

export class PublicState {
    constructor(dir = public_folder) {
        this.dir = dir;
        this.read = { at: null, settings: null };
    }

    _file(name) { return path.join(this.dir, name); }

    _write(name, value) {
        mkdirSync(this.dir, { recursive: true });
        const fresh = this._file(`${name}.${process.pid}`);
        writeFileSync(fresh, JSON.stringify(value, null, 1));
        renameSync(fresh, this._file(name));
    }

    /** The settings. Off when they are missing or cannot be read: what is hidden is then not known. */
    settings() {
        const off = { ...FIRST, on: false, missing: true };
        try {
            const { mtimeMs, size } = statSync(this._file('settings.json'));
            const at = `${mtimeMs} ${size}`;
            if (at !== this.read.at) {
                const { on, hidden, names, places, address } = JSON.parse(readFileSync(this._file('settings.json'), 'utf8'));
                const list = (value) => { if (!Array.isArray(value)) throw new Error('not a list'); return value.map(String); };
                this.read = { at, settings: { on: on === true, hidden: list(hidden), names: list(names ?? []), places: list(places ?? []), address: typeof address === 'string' ? address : null } };
            }
            return this.read.settings;
        } catch {
            this.read = { at: null, settings: null };
            return off;
        }
    }

    /** Writes them for the first time. */
    begin() {
        try { statSync(this._file('settings.json')); } catch { this._write('settings.json', FIRST); }
    }

    change(news) {
        const { missing, ...now } = this.settings();
        // what was hidden cannot be read: the owner has to look at the file, or it would all be shown
        if (missing && this._there()) throw new Error('The settings of the public page cannot be read, so it stays off.');
        this._write('settings.json', { ...now, ...news });
    }

    _there() { try { statSync(this._file('settings.json')); return true; } catch { return false; } }

    /** Who may not be named, as a search for secretIn. */
    names() {
        const { names, places } = this.settings();
        let user = '';
        try { user = userInfo().username; } catch { /* it has none */ }
        const people = [user, hostname(), ...(process.env.TEST_WALL_FAR ?? 'nzxt').split(',')].filter(name => !PLAIN.test(name));
        return namesIn({ people: [...people, ...names], places: places.filter(name => !PLAIN.test(name)) });
    }

    tell(state) { this._write('state.json', state); }

    /** {pid, port, watching} of the public page, or null when it does not run. */
    told() {
        try {
            const { pid, port, watching } = JSON.parse(readFileSync(this._file('state.json'), 'utf8'));
            process.kill(pid, 0);
            return { pid, port, watching };
        } catch { return null; }
    }
}
