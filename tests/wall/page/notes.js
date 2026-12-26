// The list of notes beside a film, with what became of each, and what the owner says to that. No word that was begun may
// vanish from it, whatever the agent or another page does meanwhile. film.js puts it on the screen; tests/unit/wall_notes.test.js
// runs it without a browser.

import { begun, make, put, setBegun } from './make.js';

export const MOST_TEXT = 20000;
/** What a field says when it takes no more. The browser drops the rest without a word, and long texts are dictated. */
export const fullWords = (text, then) => text.length >= MOST_TEXT ? `This is full: 20,000 characters. ${then}` : '';

/** The new note of a film has a place in the browser's storage, and each older one that is being changed. */
export const placeOf = (film_id, id) => `note-${film_id}${id ? `-${id}` : ''}`;

/**
 * Work that is not begun again while it is under way, nor for some milliseconds after it, when something else stands under the mouse.
 * @param {(busy: boolean) => void} tell - for the buttons
 */
export function oneAtATime(work, { rest = 0, tell = () => {} } = {}) {
    let busy = false;
    return async (...given) => {
        if (busy) return;
        busy = true;
        tell(true);
        try {
            await work(...given);
            if (rest) await new Promise(resolve => { setTimeout(resolve, rest); });
        } finally {
            busy = false;
            tell(false);
        }
    };
}

/** One whose letter is gone from the list was sent long ago. */
const stateOf = ({ letter }, { letters }) => letter ? letters.find(({ id }) => id === letter)?.state ?? 'sent' : 'kept';
/** One whose letter did not go out counts as new. */
export const isNew = (kept, film) => ['kept', 'failed'].includes(stateOf(kept, film));
/** Whether a note cannot be changed any more: that to a run has a number, and people work on it. */
export const isFixed = (kept, film) => !!(kept && film.run && kept.letter && !isNew(kept, film));

/** The pair of films for a note. Never that of another note, since the answer goes to the one that is shown. */
export const pairOf = (pairs, number) => (number === null ? pairs[0] : pairs.find(({ note }) => note.number === number)) ?? null;
/** What stands above the newer film of a pair. */
export const afterWords = (after) => !after ? 'Now. The newer film is gone' : after.same ? after.other_task ? 'Now, at the same place. It did something else there' : 'Now, at the same place'
    : after.found === false ? 'Now. The newer run did not come to this part, so this is its beginning' : 'Now. It did not come to this place, so this is the start of the chapter';

/** Whether a note can be made one about a finding: there is nothing in it yet, or it is about that already. Words never move to another stretch. */
export const canBeAbout = (note, { title, from, to }) => !note.text && !note.lines.length || note.finding === title && note.from === from && note.to === to;

/** Words that were begun and have no field of their own on the page: to other films, and to notes of this one that are gone. */
export function strayWords(all, film, dropped = null) {
    return all.filter(([, { text, film_id, id }]) => text && film_id && (film_id !== film.id || id && id !== dropped?.id && !film.notes.some(kept => kept.id === id)));
}

/** What the owner can say to a note. */
const ANSWERS = ['not_meant', 'not_yet', 'good'];
const SENT = { sent: 'Sent', sending: 'Being sent' };
const BECAME = { sent: 'Sent. The answer comes here within ten minutes', understood: 'Understood', not_meant: 'You said it was meant differently', changing: 'Being changed',
    look: 'Look again', good: 'Good', not_yet: 'Not yet', kept: 'Kept for the real brain' };

export function button(text, does) {
    const made = make('button', '', text);
    made.type = 'button';
    made.addEventListener('click', does);
    return made;
}

/** What was begun at a place as an answer to a note. Not what the note has already: the page was closed before it heard that it went out. */
export function begunTo({ states }, place) {
    const text = begun(place)?.text ?? '';
    return states?.some(said => ANSWERS.includes(said.state) && said.text === text.trim()) ? '' : text;
}
/** "Not yet, because" has a field only while the note is to be looked at. */
const begunReply = (kept) => [`reply-${kept.number}`, kept.state !== 'look' && `because-${kept.number}`].map(place => place && begunTo(kept, place)).filter(text => text).join('\n\n');
/** What was written on while an answer was on its way. Words that were changed meanwhile are all of them new. */
export const restOf = (now, sent) => now.startsWith(sent) ? now.slice(sent.length).trim() : now.trim();

export class NoteList {
    /**
     * @param {HTMLElement} box - the list
     * @param {Object} does - where(note): its place in words. open(note), show(note), drop(note), putBack(), look(number): what the buttons do.
     *   answer(number, state, text) and sendAgain(id): the mail, {problem}. again(): asks the server for the notes. wrong(error): in words
     */
    constructor(box, does) {
        this.box = box;
        this.does = does;
        this.replies = new Map(); // number: the open field to a note. It stays the same one, however often the list is drawn
        this.drawn = '';
    }

    /** For another film. What was written in the open fields is stored. */
    forget() {
        this.replies.clear();
        this.drawn = '';
    }

    /** @param {Object} film - {id, notes, letters, run}. @param {string} open_id - the note that is in the form. @param {Object} dropped - the one that was deleted last */
    draw(film, open_id = null, dropped = null) {
        this.last = [film, open_id, dropped];
        const now = JSON.stringify([film.id, film.notes, film.letters, open_id, film.notes.map(kept => [!!begun(placeOf(film.id, kept.id)), this.replies.has(kept.number) ? 'open' : !!kept.number && !!begunReply(kept)]), dropped?.id]);
        if (now === this.drawn) return; // marked text stays marked
        this.drawn = now;
        const focused = document.activeElement;
        this.box.replaceChildren(...film.notes.map(kept => this._row(kept, film, open_id)));
        if (dropped) this.box.append(make('li', '', make('div', 'foot', 'The note is deleted.', button('Put it back', this.does.putBack))));
        if (!film.notes.length && !dropped) this.box.append(make('li', 'empty', 'No note to this film yet.'));
        if ([...this.replies.values()].some(({ text }) => text === focused)) focused.focus({ preventScroll: true });
    }

    _anew() {
        this.drawn = '';
        this.draw(...this.last);
    }

    _row(kept, film, open_id) {
        const { does } = this;
        const more = kept.id !== open_id && begun(placeOf(film.id, kept.id));
        const fixed = isFixed(kept, film);
        const where = button(does.where(kept), () => fixed && !begun(placeOf(film.id, kept.id)) ? does.show(kept) : does.open(kept));
        where.className = 'where';
        const facts = [kept.number && `Note ${kept.number}`, kept.finding && `About "${kept.finding}"`, kept.lines.length && 'With a drawing', !kept.state && (SENT[stateOf(kept, film)] ?? 'Not sent yet'),
            more && (fixed ? 'You began to write more to it' : 'You began to change it')].filter(part => part).join('. ');
        const go_on = more && fixed ? button('Go on writing', () => does.open(kept)) : null;
        const row = make('li', kept.id === open_id ? 'on' : '', where, kept.text ? make('p', '', kept.text) : null, ...kept.states ? this._became(kept) : [],
            make('div', 'foot', facts, go_on, fixed ? null : button('Delete', () => does.drop(kept))));
        // public.js puts the check box there. What was sent in one letter has one answer, so it is shown or hidden together
        if (!isNew(kept, film)) {
            row.setAttribute('data-public', `ask ${kept.letter}`);
            row.setAttribute('data-together', film.notes.filter(({ letter }) => letter === kept.letter).length);
        }
        return row;
    }

    /** What came of a note: its state, and everything that was said about it. */
    _became(kept) {
        const said = kept.states.filter(({ text, picture }) => text || picture);
        const rows = said.map((entry, i) => {
            const mine = ANSWERS.includes(entry.state);
            const quote = make('blockquote', i < said.length - 1 ? 'old' : '', mine ? `You: ${entry.text}` : entry.text ?? '');
            if (entry.picture) {
                const image = make('img');
                image.src = `/films/${kept.run}/note/${kept.number}/${entry.picture}`;
                image.alt = 'What the bot will look at or do';
                quote.append(image);
                if (entry.state === 'understood') quote.append(make('p', '', 'Like this?'));
            }
            return quote;
        });
        const parts = kept.state ? [make('p', `state ${kept.state}`, BECAME[kept.state] ?? kept.state), ...rows] : [];
        for (const { id, problem } of kept.not_sent ?? []) parts.push(this._notSent(id, problem));
        if (kept.state === 'look') parts.push(button('Show before and now', () => this.does.look(kept.number)));
        const open = this.replies.get(kept.number);
        const waits = begunReply(kept);
        if (open) parts.push(open.box);
        else if (waits || ['understood', 'changing', 'kept'].includes(kept.state))
            parts.push(button(waits ? 'Not what I meant (you began to write)' : 'Not what I meant', () => this._openReply(kept)));
        return parts;
    }

    _notSent(id, problem) {
        const { does } = this;
        const say = (why) => `Your answer is kept, but was not sent: ${why ?? 'the page was closed'}`;
        const words = make('p', 'bad', say(problem));
        const again = button('Send again', oneAtATime(async () => {
            put(words, 'Being sent');
            try {
                const sent = await does.sendAgain(id);
                put(words, sent.state === 'sent' ? 'Sent' : say(sent.problem));
            } catch (error) { put(words, say(does.wrong(error))); }
            await does.again();
        }, { tell: (busy) => { again.disabled = busy; } }));
        return make('div', 'not_sent', words, again);
    }

    _openReply(kept) {
        const { number } = kept;
        const { does } = this;
        const [reply, because] = [`reply-${number}`, `because-${number}`];
        const text = make('textarea');
        text.rows = 3;
        text.maxLength = MOST_TEXT;
        text.value = begunReply(kept);
        text.placeholder = 'What did you mean?';
        text.setAttribute('aria-label', 'What you meant');
        const store = () => setBegun(reply, text.value.trim() ? { text: text.value } : null);
        store();
        if (kept.state !== 'look') setBegun(because, null); // it stands in this field now
        const state = make('p');
        text.addEventListener('input', () => {
            store();
            put(state, fullWords(text.value, 'Send it, and write on in another answer.'));
        });
        const send = oneAtATime(async () => {
            if (!text.value.trim()) return text.focus();
            text.readOnly = true;
            put(state, 'Being sent');
            try {
                await does.answer(number, 'not_meant', text.value);
                setBegun(reply, null);
                this.replies.delete(number);
            } catch (error) {
                put(state, does.wrong(error));
            }
            text.readOnly = false;
            await does.again();
        });
        const close = () => {
            this.replies.delete(number);
            this._anew();
        };
        this.replies.set(number, { text, box: make('div', 'reply', text, make('div', 'note_row', button('Send', send), button('Close', close)), state) });
        this._anew();
        text.focus();
    }
}
