// What the owner's page and the public page tell each other, in two files, each written by one of them. So neither has to ask the
// other, and nothing for the owner can be reached through the public page.
//
// settings.json, by the owner's page: {on, sure: the owner turned it on themselves, without which on does not count, live: whether tests that run are shown, shown: what the owner allowed (public_yes.js), names: [never shown], places: [workspaces and
//   projects], own: [those of them of this project], address}
// state.json, by the public page: {pid, port, watching, live: {<public name of a test that runs>: its key}}, so that the owner's page knows what a guest writes about

import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir, hostname, userInfo } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { namesIn } from './public_words.js';

export const public_folder = process.env.TEST_PUBLIC_DIR || path.join(process.env.LOCALAPPDATA || path.join(homedir(), '.local/share'), 'mindcraft-plus-tests', 'public');
const FIRST = { on: false, sure: false, live: false, shown: {}, names: [], places: [], own: [] };
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const docs = ['README.md', 'AGENTS.md', 'docs/ARCHITECTURE.md', 'docs/FORK.md', 'tests/README.md', 'tests/wall/README.md', 'tests/client/README.md', 'client-mod/README.md'].map(name => path.join(root, name));

let ordinary = null;
/** The small words of this repository's own texts. They are public, so a name that is one of them tells nothing. */
function ordinaryWords() {
    if (ordinary) return ordinary;
    ordinary = new Set();
    for (const file of docs) {
        try { for (const [word] of readFileSync(file, 'utf8').matchAll(/(?<![\w-])\p{L}\p{Ll}+(?![\w-])/gu)) ordinary.add(word.toLowerCase()); } catch { /* then without it */ }
    }
    return ordinary;
}
const PLAIN = /^(?:computer|desktop|laptop|pc|localhost|user|admin|root|owner|minecraft|mindcraft[- ]?(?:plus|\+)?)$/i; // tells nothing, or everyone knows it

export class PublicState {
    constructor(dir = public_folder) {
        this.dir = dir;
        this.read = { at: null, settings: null };
    }

    get file() { return this._file('settings.json'); }

    _file(name) { return path.join(this.dir, name); }

    _write(name, value) {
        const fresh = this._file(`${name}.${process.pid}`);
        const write = () => writeFileSync(fresh, JSON.stringify(value, null, 1));
        // the public program may not make folders, and need not
        try { write(); } catch (error) { if (error.code !== 'ENOENT') throw error; mkdirSync(this.dir, { recursive: true }); write(); }
        renameSync(fresh, this._file(name));
    }

    /**
     * The settings. On only when the owner turned the page on themselves (on and sure), whatever else stands there: the first version
     * wrote on by itself, and then a first name in the list was enough to turn it on. Off also when they are missing or cannot be read.
     */
    settings() {
        const off = { ...FIRST, missing: true };
        try {
            const { mtimeMs, size } = statSync(this._file('settings.json'));
            const at = `${mtimeMs} ${size}`;
            if (at !== this.read.at) {
                const { on, sure, live, shown, names, places, own, address } = JSON.parse(readFileSync(this._file('settings.json'), 'utf8'));
                const list = (value) => { if (!Array.isArray(value)) throw new Error('not a list'); return value.map(String); };
                const unnamed = !list(names ?? []).some(name => name.trim());
                this.read = { at, settings: { on: on === true && sure === true, unnamed, sure: sure === true, live: live === true, shown: shown && typeof shown === 'object' && !Array.isArray(shown) ? shown : {}, names: list(names ?? []), places: list(places ?? []), own: list(own ?? []), address: typeof address === 'string' ? address : null } };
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
        const { missing, unnamed: _, ...now } = this.settings();
        // the owner has to look at the file, or what they allowed and the names in it would be gone
        if (missing && this._there()) throw new Error('The settings of the public page cannot be read, so it stays off.');
        this._write('settings.json', { ...now, ...news });
    }

    _there() { try { statSync(this._file('settings.json')); return true; } catch { return false; } }

    /** Who may not be named, as a search for secretIn. */
    names() {
        const settings = this.settings();
        if (this.named?.settings === settings) return this.named.names;
        const { names, places, own } = settings;
        let user = '';
        try { user = userInfo().username; } catch { /* it has none */ }
        const people = [user, hostname(), ...(process.env.TEST_WALL_FAR ?? 'nzxt').split(',')].filter(name => !PLAIN.test(name));
        this.named = { settings, names: namesIn({ people: [...people, ...names], places: places.filter(name => !PLAIN.test(name)), own, ordinary: ordinaryWords() }) };
        return this.named.names;
    }

    tell(state) { this._write('state.json', state); }

    /** {pid, port, watching, live} of the public page, or null when it does not run. */
    told() {
        try {
            const { pid, port, watching, live = {} } = JSON.parse(readFileSync(this._file('state.json'), 'utf8'));
            process.kill(pid, 0);
            return { pid, port, watching, live };
        } catch { return null; }
    }
}
