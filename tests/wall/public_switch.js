// The owner's side of the public page, in the server of their own page: on or off, how many watch, what they do not want to show,
// and what is held back by itself.

import { PublicState } from './public_state.js';
import { heldBack, isAsk } from './public_view.js';
import { secretIn } from './public_words.js';

const MOST_ID = 100;

export class PublicSwitch {
    constructor(state = new PublicState()) {
        this.state = state;
        this.known_places = '';
    }

    /** The workspaces there are: none of their names may be shown. */
    places(workspaces) {
        const names = [...new Set(workspaces.flatMap(({ name, path }) => [name, String(path ?? '').split(/[\\/]/).at(-1)]).filter(name => name))].sort();
        const text = names.join('\n');
        const { missing, places } = this.state.settings();
        if (missing || !names.length || text === this.known_places) return;
        this.known_places = text;
        // one that is gone is still in what was written about it
        const all = [...new Set([...places, ...names])].sort();
        if (all.length !== places.length) this.state.change({ places: all });
    }

    /**
     * What the owner's page draws.
     * @returns {{on, running, watching, address, hidden, held: Object<string, string[]>, others}} hidden: the ids the owner does not show.
     *   held: by the id of a letter, sentences on what of it is held back. others: the same for texts that belong to no letter.
     */
    told({ feedback, films, recordings, wishes }) {
        const { on, hidden, address } = this.state.settings();
        const names = this.state.names();
        const now = this.state.told();
        const held = {};
        for (const entry of feedback.entries.filter(isAsk)) {
            const notes = entry.film?.run ? recordings.notes(entry.film.id) : [];
            const all = hidden.includes(entry.id) ? [] : heldBack(entry, notes, names);
            if (all.length) held[entry.id] = all.map(({ what, why, found }) => `Not on the public page: ${what} holds ${why} ("${found}").`);
        }
        const others = [];
        const look = (what, text) => {
            const secret = text && secretIn(text, names);
            if (secret) others.push(`${what} "${text}" holds ${secret.why} ("${secret.found}").`);
        };
        for (const { name } of [...films.list(), ...recordings.list()]) look('The name of the film', name);
        for (const { say } of wishes.list()) look('The wish', say);
        return { on, running: !!now, watching: now?.watching ?? 0, address: address ?? (now ? `http://127.0.0.1:${now.port}/` : null), hidden, held, others };
    }

    /** What the owner's page asks for: {on} or {id, hidden}. */
    change({ on, id, hidden }) {
        if (typeof on === 'boolean') return this.state.change({ on });
        if (typeof id !== 'string' || !id || id.length > MOST_ID || typeof hidden !== 'boolean') throw new Error('Not known');
        const others = this.state.settings().hidden.filter(other => other !== id);
        this.state.change({ hidden: hidden ? [...others, id] : others });
    }
}
