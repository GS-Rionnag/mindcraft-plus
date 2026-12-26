// The list of notes beside a film, without a browser: that no word of the owner vanishes from it, and that what they press goes where they see it.

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { setBegun } from '../wall/page/make.js';
import { MOST_TEXT, NoteList, afterWords, begunTo, canBeAbout, fullWords, isFixed, oneAtATime, pairOf, placeOf, restOf, strayWords } from '../wall/page/notes.js';

/** As much of a page as the list needs. */
class Element {
    constructor(name) { Object.assign(this, { name, children: [], listeners: {}, className: '', value: '', disabled: false }); }
    append(...parts) { this.children.push(...parts); }
    replaceChildren(...parts) { this.children = parts; if (!all(this).includes(document.activeElement)) document.activeElement = null; }
    addEventListener(what, does) { (this.listeners[what] ??= []).push(does); }
    setAttribute() {}
    focus() { document.activeElement = this; }
    get textContent() { return this.children.map(part => part.textContent ?? String(part)).join(''); }
    set textContent(text) { this.children = [text]; }
    async fire(what) { if (!this.disabled) for (const does of this.listeners[what] ?? []) await does(); }
}
const all = (from) => from.children.filter(part => part instanceof Element).flatMap(part => [part, ...all(part)]);
const find = (from, name, text = '') => all(from).filter(part => part.name === name && part.textContent.includes(text));
const press = (from, text) => {
    const [found, ...more] = find(from, 'button', text);
    assert.ok(found && !more.length, `one button "${text}"`);
    return found.fire('click');
};
const type = (field, text) => {
    field.value = text;
    return field.fire('input');
};

let words;
beforeEach(() => {
    words = new Map();
    globalThis.document = { createElement: name => new Element(name), activeElement: null };
    globalThis.localStorage = { getItem: key => words.get(key) ?? null, setItem: (key, value) => words.set(key, value), removeItem: key => words.delete(key) };
});

const noteOf = (number, state, more = {}) => ({ id: String(number), number, run: 'one', text: `Note text ${number}`, from: number, to: number, lines: [], letter: 'L', states: state ? [{ state: 'sent' }, { state, text: 'words' }] : [], state, not_sent: [], ...more });
const filmOf = (...notes) => ({ id: 'one', run: {}, notes, letters: [] });

function made(more = {}) {
    const did = [];
    const does = Object.fromEntries(['open', 'show', 'drop', 'putBack', 'look', 'again'].map(name => [name, (given) => { did.push([name, given?.id ?? given]); }]));
    const box = new Element('ol');
    const list = new NoteList(box, { ...does, where: ({ from }) => `at ${from}`, wrong: error => error.message,
        answer: (...given) => { did.push(['answer', ...given]); return Promise.resolve({ state: 'sent' }); }, sendAgain: id => { did.push(['sendAgain', id]); return Promise.resolve({ state: 'sent' }); }, ...more });
    return { box, list, did };
}

test('an answer nobody got says so at its note, and can be sent again from there', async () => {
    const { box, list, did } = made();
    list.draw(filmOf(noteOf(1, 'not_yet', { not_sent: [{ id: 'letter-7', problem: 'Orca is closed' }] }), noteOf(2, 'good')));
    assert.match(box.children[0].textContent, /not sent: Orca is closed/);
    assert.doesNotMatch(box.children[1].textContent, /not sent/);
    await press(box, 'Send again');
    assert.deepEqual(did, [['sendAgain', 'letter-7'], ['again', undefined]]);
});

test('sending again that fails again can be tried once more', async () => {
    const { box, list } = made({ sendAgain: () => Promise.resolve({ state: 'failed', problem: 'still closed' }) });
    list.draw(filmOf(noteOf(1, 'good', { not_sent: [{ id: 'x', problem: 'closed' }] })));
    await press(box, 'Send again');
    assert.match(box.textContent, /still closed/);
    assert.equal(find(box, 'button', 'Send again')[0].disabled, false);
});

test('a second press does nothing while the first is under way, nor just after it, when another note stands there', async () => {
    const done = [], told = [];
    let ends;
    const judge = oneAtATime(state => { done.push(state); return new Promise(resolve => { ends = resolve; }); }, { rest: 40, tell: busy => told.push(busy) });
    const first = judge('good');
    await judge('good');
    ends();
    await new Promise(resolve => { setTimeout(resolve, 5); });
    await judge('good');
    assert.deepEqual([done, told], [['good'], [true]]);
    await first;
    judge('not_yet').catch(() => {});
    assert.deepEqual(done, ['good', 'not_yet']);
    const fails = oneAtATime(() => Promise.reject(new Error('no')));
    for (let i = 0; i < 2; i++) await assert.rejects(fails(), /no/); // and it is not locked for good
});

test('before and now are those of the note that was pressed, or none', () => {
    const pairs = [{ note: { number: 3 } }, { note: { number: 5 } }];
    assert.equal(pairOf(pairs, 5).note.number, 5);
    assert.equal(pairOf(pairs, 4), null);
    assert.equal(pairOf(pairs, null).note.number, 3);
    assert.match(afterWords({ same: false, found: false }), /did not come to this part/);
    assert.match(afterWords(null), /gone/);
    assert.match(afterWords({ same: true, other_task: true, found: true }), /same place\. It did something else there/);
});

test('words that were begun to a note that is sent by now can be opened, and no other sent note is changed', async () => {
    const { box, list, did } = made();
    const film = filmOf(noteOf(1, 'sent'), noteOf(2, 'sent'), noteOf(3, null, { letter: null }));
    setBegun(placeOf('one', '1'), { id: '1', text: 'a second thought', film_id: 'one' });
    list.draw(film);
    assert.match(box.children[0].textContent, /You began to write more to it/);
    for (const text of ['at 1', 'at 2', 'at 3', 'Go on writing']) await press(box, text);
    assert.deepEqual(did, [['open', '1'], ['show', '2'], ['open', '3'], ['open', '1']]);
    assert.deepEqual(film.notes.map(note => isFixed(note, film)), [true, true, false]);
});

test('an answer that was begun is there in every state the agent puts the note in, and goes out from there', async () => {
    const { box, list, did } = made();
    list.draw(filmOf(noteOf(1, 'understood')));
    await press(box, 'Not what I meant');
    await type(find(box, 'textarea')[0], 'I meant the other tree');
    // the page is loaded again, and the agent was quicker
    const other = made();
    other.list.draw(filmOf(noteOf(1, 'look')));
    await press(other.box, 'you began to write');
    assert.equal(find(other.box, 'textarea')[0].value, 'I meant the other tree');
    await press(other.box, 'Send');
    assert.deepEqual(other.did[0], ['answer', 1, 'not_meant', 'I meant the other tree']);
    assert.deepEqual([words.size, did.length], [0, 0]);
    // the words of "not yet, because" have their field only while the note is to be looked at
    setBegun('because-2', { text: 'still too stiff' });
    other.list.draw(filmOf(noteOf(2, 'look')));
    assert.equal(find(other.box, 'button', 'Not what I meant').length, 0);
    other.list.draw(filmOf(noteOf(2, 'changing')));
    await press(other.box, 'you began to write');
    assert.equal(find(other.box, 'textarea')[0].value, 'still too stiff');
    assert.deepEqual([...words.keys()], ['reply-2']);
});

test('an answer that went out before the page heard of it does not come back as begun words', async () => {
    const { box, list } = made();
    const states = [{ state: 'sent' }, { state: 'look' }, { state: 'not_yet', text: 'it still stops' }];
    for (const place of ['because-1', 'reply-1']) setBegun(place, { text: 'it still stops ' });
    list.draw(filmOf(noteOf(1, 'not_yet', { states })));
    assert.doesNotMatch(box.textContent, /you began to write/);
    const again = noteOf(1, 'look', { states: [...states, { state: 'look' }] });
    assert.equal(begunTo(again, 'because-1'), '');
    // what the agent said is not the owner's, and other words are never taken for sent
    setBegun('because-1', { text: 'it still stops at the door' });
    assert.equal(begunTo(again, 'because-1'), 'it still stops at the door');
    assert.equal(begunTo(noteOf(1, 'look'), 'because-1'), 'it still stops at the door');
    list.draw(filmOf(noteOf(1, 'changing', { states })));
    await press(box, 'you began to write');
    assert.equal(find(box, 'textarea')[0].value, 'it still stops at the door');
});

test('what is written on while an answer is on its way is left over', () => {
    assert.equal(restOf('the head jerks and it looks down', 'the head jerks'), 'and it looks down');
    assert.equal(restOf('the head jerks', 'the head jerks'), '');
    assert.equal(restOf('something else', 'the head jerks'), 'something else');
    assert.equal(restOf('', 'the head jerks'), '');
});

test('an answer that is refused keeps its words and its field', async () => {
    const { box, list } = made({ answer: () => Promise.reject(new Error('cannot be said now')) });
    list.draw(filmOf(noteOf(1, 'understood')));
    await press(box, 'Not what I meant');
    await type(find(box, 'textarea')[0], 'words');
    await press(box, 'Send');
    assert.match(box.textContent, /cannot be said now/);
    assert.deepEqual([find(box, 'textarea')[0].value, find(box, 'textarea')[0].readOnly, words.has('reply-1')], ['words', false, true]);
});

test('an open answer field holds nothing up: new notes and other runs show, and it stays as it is', async () => {
    const { box, list } = made();
    list.draw(filmOf(noteOf(1, 'understood')));
    await press(box, 'Not what I meant');
    const [field] = find(box, 'textarea');
    field.value = 'half a';
    list.draw(filmOf(noteOf(1, 'understood'), noteOf(2, null, { letter: null })));
    assert.equal(box.children.length, 2);
    assert.match(box.children[1].textContent, /Note 2\. Not sent yet/);
    assert.equal(find(box, 'textarea')[0], field);
    assert.equal(document.activeElement, field);
    list.forget();
    list.draw({ ...filmOf(), id: 'two' });
    assert.match(box.textContent, /^No note to this film yet/);
    list.draw(filmOf(noteOf(1, 'understood')));
    await press(box, 'Not what I meant');
    await press(box, 'Close');
    assert.equal(find(box, 'textarea').length, 0);
});

test('words to a note that is gone are found, and a field that is full says so', () => {
    const film = filmOf(noteOf(1, null));
    const drafts = [['a', { text: 'x', film_id: 'one', id: '1' }], ['b', { text: 'x', film_id: 'one', id: '7' }], ['c', { text: 'x', film_id: 'one', id: null }], ['d', { text: 'x', film_id: 'two' }], ['e', { text: '', film_id: 'two' }]];
    assert.deepEqual(strayWords(drafts, film).map(([key]) => key), ['b', 'd']);
    assert.deepEqual(strayWords(drafts, film, { id: '7' }).map(([key]) => key), ['d']);
    assert.equal(fullWords('x'.repeat(5000), 'Send it.'), '');
    assert.match(fullWords('x'.repeat(MOST_TEXT), 'Send it.'), /20,000 characters\. Send it\./);
});

test('words that were begun never move to another finding, also not to one of the same name', () => {
    const here = { title: 'You look ahead', from: 120, to: 240 }, there = { title: 'You look ahead', from: 360, to: 420 };
    const note = { finding: 'You look ahead', from: 120, to: 240, text: 'yes', lines: [] };
    assert.deepEqual([canBeAbout(note, here), canBeAbout(note, there), canBeAbout(note, { ...here, title: 'Other' })], [true, false, false]);
    assert.equal(canBeAbout({ ...note, text: '' }, there), true);
    assert.equal(canBeAbout({ ...note, text: '', lines: [{ frame: 120, points: [[0, 0]] }] }, there), false);
    assert.equal(canBeAbout({ finding: null, from: null, to: null, text: 'begun', lines: [] }, here), false);
});
