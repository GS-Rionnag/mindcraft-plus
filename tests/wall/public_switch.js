// The owner's side of the public page, in the server of their own page: on or off, how many watch, what they allow everyone to see,
// and what is held back even then.

import { createHash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { PublicState } from './public_state.js';
import { aboutOfLetter, answersOf, hasPicture, heldBack, isAsk, quotesOf, seenIn } from './public_view.js';
import { answerHash, askHash, askOff, filmOff, filmTextsHash, filmWords, itemOf, standOf, wishHash, wishOff, yesFor } from './public_yes.js';
import { secretIn } from './public_words.js';

const PROJECT = 'mindcraft-plus';
const MOST_ITEMS = 1000;

export class PublicSwitch {
    constructor(state = new PublicState()) {
        this.state = state;
        this.known_places = '';
        this.files = new Map(); // a file with its size and time: the hash of all that is in it, or null while it is read
    }

    /** The workspaces there are, and their projects: none of their names may be shown. */
    places(workspaces) {
        const names = new Set(), own = new Set();
        for (const { name, path } of workspaces) {
            const parts = String(path ?? '').split(/[\\/]/).filter(part => part);
            const project = parts.at(-3) === 'workspaces' ? parts.at(-2) : null; // where Orca puts them
            for (const one of [name, parts.at(-1), project]) {
                if (!one) continue;
                names.add(one);
                if (parts.slice(-2).includes(PROJECT)) own.add(one);
            }
        }
        const text = JSON.stringify([[...names].sort(), [...own].sort()]);
        const { missing, places, own: known_own } = this.state.settings();
        if (missing || !names.size || text === this.known_places) return;
        this.known_places = text;
        // one that is gone is still in what was written about it
        const all = [...new Set([...places, ...names])].sort(), all_own = [...new Set([...known_own, ...own])].sort();
        if (all.length !== places.length || all_own.length !== known_own.length) this.state.change({ places: all, own: all_own });
    }

    /** The hash of a film's file, or null while it is not known yet. It is read once, on the side. */
    _hashOf(file) {
        let name;
        try {
            const { size, mtimeMs } = statSync(file);
            name = `${file} ${size} ${mtimeMs}`;
        } catch { return null; }
        if (this.files.has(name)) return this.files.get(name);
        this.files.set(name, null);
        const hash = createHash('sha256');
        createReadStream(file).on('data', part => hash.update(part)).on('end', () => this.files.set(name, hash.digest('hex'))).on('error', () => this.files.delete(name));
        return null;
    }

    /** Everything the owner can allow, the newest first, as itemOf() gives it, with held: why some of it is not shown even then, and seen: words to look at. */
    _items(wall) {
        const { feedback, films, recordings, wishes } = wall;
        const names = this.state.names();
        const items = [];
        const add = (item, held, more = {}) => items.push({ ...item, ...more, held, seen: seenIn([item.title ?? '', ...item.texts, ...item.answers], names) });
        for (const entry of [...feedback.entries].filter(isAsk).sort((a, b) => b.at - a.at)) {
            const quotes = quotesOf(entry).map(({ text }) => text);
            if (!quotes.length) continue;
            const notes = entry.film?.run ? recordings.notes(entry.film.id) : [];
            const answers = answersOf(entry, notes);
            add(itemOf('ask', entry.id, { title: entry.guest ? `From your guest ${entry.guest.name}` : aboutOfLetter(entry), texts: quotes, answers: answers.map(({ text }) => text), picture: hasPicture(entry),
                parts: { what: askHash(entry), off: askOff(entry, answers, names), answers: answers.map(answer => answerHash(entry, answer)) } }),
            heldBack(entry, notes, names).map(({ what, why, found }) => `Stays off the public page: ${what} holds ${why} ("${found}").`), { guest: !!entry.guest });
        }
        const look = (what, texts) => texts.flatMap(text => { const secret = secretIn(text, names); return secret ? [`Stays off the public page: ${what} "${text}" holds ${secret.why} ("${secret.found}").`] : []; });
        for (const listed of wall.filmList()) {
            const film = recordings.get(listed.id) ?? films.get(listed.id);
            const sha = film && !film.gone && this._hashOf(film.file);
            if (!sha) continue;
            const run = film.run ? recordings.about(film) : null;
            const [, ...texts] = filmWords(listed, run);
            add(itemOf('film', listed.id, { title: listed.name, texts, parts: { what: sha, texts: filmTextsHash(listed, run), off: filmOff(listed, run, names) } }), look('in the film,', filmWords(listed, run)));
        }
        for (const wish of wishes.list()) add(itemOf('wish', wishHash(wish), { texts: [wish.say], parts: { what: wishHash(wish), off: wishOff(wish, names) } }), look('the wish', [wish.say]));
        return items;
    }

    /**
     * What the owner's page draws.
     * @returns {{on, live, unnamed, running, watching, address, items}} live: whether tests that run are shown. unnamed: the file where the owner's
     *   own names are missing, or null. items: {id, kind, title, texts, answers, picture, see, held, seen, stand}. stand is
     *   "yes", "no", "new" or "more", see public_yes.js.
     */
    told(wall) {
        const { on, address, shown, live, unnamed } = this.state.settings();
        const now = this.state.told();
        return { on, live, unnamed: unnamed ? this.state.file : null, running: !!now, watching: now?.watching ?? 0, address: address ?? (now ? `http://127.0.0.1:${now.port}/` : null),
            items: this._items(wall).map(({ parts, ...item }) => ({ ...item, stand: standOf(shown, { id: item.id, parts }) })) };
    }

    /**
     * What the owner's page asks for: {on}, or {live}, or {show: [{id, see}]} or {hide: [id]}.
     * @returns {number} how many could not be shown, because they are not any more as the owner saw them
     */
    change(what, wall) {
        const { on, live, show, hide } = what ?? {};
        if (typeof on === 'boolean') return this.state.change({ on, sure: on });
        if (typeof live === 'boolean') return this.state.change({ live });
        const list = show ?? hide;
        if (!Array.isArray(list) || list.length > MOST_ITEMS) throw new Error('Not known');
        const { shown: before, missing } = this.state.settings();
        if (missing) throw new Error('The settings of the public page cannot be read, so it stays off.');
        const shown = { ...before };
        const items = new Map(this._items(wall).map(item => [item.id, item]));
        let changed = 0;
        if (show) {
            for (const asked of show) {
                const item = items.get(asked?.id);
                // a yes is for what was on the screen
                if (item && item.see === asked.see) shown[item.id] = yesFor(shown[item.id], item);
                else changed++;
            }
        } else for (const id of hide) if (items.has(id) || Object.hasOwn(shown, id)) shown[id] = { no: true };
        this.state.change({ shown });
        if (changed) throw new Error(changed === list.length ? 'It has changed since you saw it. Look at it again.' : `${changed} of them have changed since you saw them. Look at them again.`);
    }
}
