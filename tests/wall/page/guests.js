// The invited guests, in the list of the public page: who they are, what they wrote, and what came of it. What they wrote comes from the
// internet, so it is only ever written as text.

import { dayOf, make, put } from '/make.js';
import { line, panel, showList } from '/public.js';

const REST_MS = 4000;
const STATES = { sending: 'Is being sent to the bot', sent: 'Sent to the bot', answered: 'Answered by you' };
const WAITS = { off: 'Waits for you: nothing of this guest goes by itself', limit: 'Enough notes went to the bot today. It goes by itself when there is room again, or now with "Pass on"', failed: 'Waits for you: it could not be sent' };
let told = null;
let fresh_link = null; // {name, link}: it is known only now

async function ask(what = null) {
    const answer = await fetch('/guests', what && { method: 'POST', body: JSON.stringify(what) });
    if (!answer.ok) throw new Error(await answer.text() || 'This could not be done.');
    told = await answer.json();
    draw();
    return told;
}
function act(text, does, name = '') {
    const button = make('button', name, text);
    button.type = 'button';
    button.addEventListener('click', () => {
        button.disabled = true;
        put(problem, '');
        does().catch(error => { put(problem, error.message); }).finally(() => { button.disabled = false; });
    });
    return button;
}
/** A second press for what cannot be taken back. */
function sureAct(text, sure, does) {
    let asked = 0;
    const button = act(text, () => {
        if (Date.now() - asked < 6000 && Date.now() - asked > 500) return does();
        asked = Date.now();
        put(button, sure);
        setTimeout(() => put(button, text), 6000);
        return Promise.resolve();
    });
    return button;
}
function check(text, does) {
    const box = make('input'), label = make('label', '', box, ` ${text}`);
    box.type = 'checkbox';
    box.addEventListener('change', () => {
        put(problem, '');
        does(box.checked).catch(error => { box.checked = !box.checked; put(problem, error.message); });
    });
    return { box, label };
}

const section = make('section'), problem = make('p', 'look'), state = make('p');
section.id = 'guests';
problem.setAttribute('role', 'status');
const on = check('Invited people may write', is => ask({ on: is })), trusts = check('Their notes go to the bot without asking me', is => ask({ trusts: is }));
const name = make('input'), invite = make('form', 'does_all', name), ready = make('div', 'does_all'), people = make('ul'), notes = make('ul'), notes_title = make('h3', '', 'From your guests');
Object.assign(name, { type: 'text', maxLength: 40, placeholder: 'A name for them', autocomplete: 'off' });
name.setAttribute('aria-label', 'A name for them');
const send = make('button', '', 'Invite somebody');
invite.append(send);
invite.addEventListener('submit', event => {
    event.preventDefault();
    put(problem, '');
    send.disabled = true;
    withLink({ invite: name.value }, name.value).then(() => { name.value = ''; }, error => { put(problem, error.message); }).finally(() => { send.disabled = false; });
});
const closed = make('p', 'look'), rest = make('div', 'rest', on.label, trusts.label, state, invite, ready, problem, people, notes_title, notes);
section.append(make('h2', '', 'Guests'), closed, rest);
panel.append(section);
const short = make('button');
short.type = 'button';
short.addEventListener('click', () => {
    showList();
    section.scrollIntoView({ block: 'start' });
});
line.append(short);

async function withLink(what, whose) {
    const { link } = await ask(what);
    fresh_link = { name: whose.trim(), link };
    drawLink();
}
function drawLink() {
    if (!fresh_link) return ready.replaceChildren();
    const { name: whose, link } = fresh_link, field = make('input', 'link');
    Object.assign(field, { type: 'text', readOnly: true, value: link });
    field.setAttribute('aria-label', `The link for ${whose}`);
    field.addEventListener('focus', () => field.select());
    const copy = act('Copy', async () => {
        await navigator.clipboard.writeText(link).catch(() => { field.focus(); throw new Error('Press Ctrl+C to copy it.'); });
        put(copy, 'Copied');
    });
    ready.replaceChildren(make('p', '', `The link for ${whose}. Send it to nobody else: it works for one person, once, in the next 7 days. It is shown only now.`), field, copy, act('Done', () => { fresh_link = null; drawLink(); return Promise.resolve(); }));
}

/** Keeps the rows whose words did not change, and one that somebody types in. */
function rows(list, items, rowOf) {
    const old = new Map([...list.children].map(row => [row.dataset.id, row]));
    const next = items.map(item => {
        const text = JSON.stringify(item), row = old.get(item.id);
        if (row && (row.dataset.drawn === text || row.querySelector('textarea')?.value)) return row;
        const made = rowOf(item);
        Object.assign(made.dataset, { id: item.id, drawn: text });
        return made;
    });
    if (next.length !== list.children.length || next.some((row, i) => list.children[i] !== row)) list.replaceChildren(...next);
}

function personRow({ id, name: whose, paused, trusted, signed, seen, notes: many, invited_until }) {
    const facts = [paused && 'Paused', signed ? seen && `${paused ? 'last' : 'Last'} there ${dayOf(seen)}` : invited_until ? `Has not opened the link yet. It ends ${new Date(invited_until).toLocaleDateString([], { dateStyle: 'medium' })}` : 'Cannot sign in: the link has ended', `${many} ${many === 1 ? 'note' : 'notes'}`].filter(text => text).join(', ');
    const by_itself = check('Notes go to the bot without asking me', is => ask({ trust: id, is }));
    by_itself.box.checked = trusted;
    return make('li', '', make('div', 'what', make('b', '', whose), make('p', '', facts), by_itself.label), make('div', 'does',
        act(paused ? 'Go on' : 'Pause', () => ask({ pause: id, is: !paused })), act('New link', () => withLink({ again: id }, whose)),
        ...signed ? [sureAct('Sign out everywhere', 'Sure? They need a new link', () => ask({ out: id }))] : [], sureAct('Remove', 'Remove, for sure?', () => ask({ remove: id }))));
}

/** The place in the film, with what they drew on it. */
function stillOf({ id, from_s, lines }) {
    const video = make('video'), canvas = make('canvas'), figure = make('div', 'still', video, canvas);
    Object.assign(video, { src: `/films/${encodeURIComponent(id)}/video`, muted: true, preload: 'auto' });
    const draw = () => {
        const [width, height] = [canvas.clientWidth, canvas.clientHeight];
        Object.assign(canvas, { width, height });
        const pen = canvas.getContext('2d');
        Object.assign(pen, { strokeStyle: '#ffd23e', lineWidth: 3, lineCap: 'round', lineJoin: 'round' });
        for (const { points } of lines) {
            pen.beginPath();
            for (const [x, y] of [...points, points.at(-1)]) pen.lineTo(x * width, y * height);
            pen.stroke();
        }
    };
    video.addEventListener('loadedmetadata', () => { video.currentTime = from_s + 0.01; }, { once: true });
    video.addEventListener('seeked', draw);
    return figure;
}

function noteRow({ id, name: whose, at, text, place, film, state: is, problem: wrong, waits_for, answers, held, own: answered }) {
    const what = make('div', 'what', make('b', '', `${whose}, ${dayOf(at)}`), make('p', 'answer', place), text ? make('p', 'mine', text) : null);
    if (film) {
        const look = make('a', '', 'Open the film');
        look.href = `/film#${encodeURIComponent(film.id)}`;
        const see = act(film.lines.length ? 'See the drawing' : 'See the place', () => { see.replaceWith(stillOf(film)); return Promise.resolve(); });
        what.append(make('p', 'does_all', see, look));
    }
    const stands = is === 'waiting' ? waits_for ? WAITS[waits_for] : told.open ? 'Goes to the bot in a moment' : 'Goes to the bot when invited people may write again' : `${STATES[is]}${is === 'sent' && !answers.length && !held.length ? '. No answer yet' : ''}`;
    what.append(make('p', waits_for && waits_for !== 'limit' ? 'look' : 'answer', `${stands}${wrong && is === 'waiting' ? `. ${wrong}` : ''}`));
    what.append(...answers.map(words => make('p', '', `Answer: ${words}`)), ...held.flatMap(({ text: words, why }) => [make('p', '', `Answer: ${words}`), make('p', 'look', `The guest does not see this answer, only that it is on its way: it holds ${why}. ${answered ? 'They have yours.' : 'Write them one of your own.'}`)]));
    const words = make('textarea'), own = make('div', 'own', words, make('div', 'does_all', act('Send to the guest', async () => {
        await ask({ answer: id, text: words.value });
        words.value = '';
        own.hidden = true;
        draw();
    }), act('Not now', () => { words.value = ''; own.hidden = true; return Promise.resolve(); })));
    own.hidden = true;
    words.setAttribute('aria-label', `Your answer to ${whose}`);
    what.append(own);
    return make('li', '', what, make('div', 'does', ...is === 'waiting' ? [act('Pass on', () => ask({ pass: id }))] : [], act('Answer myself', () => {
        own.hidden = false;
        words.focus();
        return Promise.resolve();
    }), sureAct('Delete', 'Delete, for sure?', () => ask({ drop: id }))));
}

function draw() {
    const waits = told.notes.filter(({ waits_for }) => waits_for && waits_for !== 'limit').length, held = told.notes.filter(note => note.held.length && !note.own).length;
    short.hidden = !told.open && !told.closed;
    put(short, told.closed ? 'Guests: not here' : `Guests${waits + held ? ` (${waits + held} for you)` : ''}`);
    if (panel.hidden) return;
    put(closed, told.closed ? `Not here: ${told.closed}` : '');
    rest.hidden = !!told.closed;
    if (told.closed) return;
    on.box.checked = told.on;
    trusts.box.checked = told.trusts;
    put(state, told.problem ? `Something is wrong: ${told.problem}` : !told.on ? '' : !told.open ? 'The public page is off, so nobody can write.' : `In the last 24 hours ${told.today} of their notes went to the bot. At most ${told.limits.guest} of one guest and ${told.limits.all} of all go in a day.`);
    rows(people, told.guests, personRow);
    notes_title.hidden = !told.notes.length;
    rows(notes, told.notes, noteRow);
}

// it opens and closes by the line above
new MutationObserver(() => { if (told) draw(); }).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
const again = () => { if (!document.hidden) ask().catch(() => { short.hidden = true; }); };
setInterval(again, REST_MS);
again();
