// What an invited person sees more than everybody: the way in, a form for a message, one at each film and live test, and their own notes with
// what came of them. The page itself is that for everyone (app.js), which knows nothing of this. Every word is written as text.

import * as watch from './app.js';

const { $, make, put, button, length } = watch;
const NOTES_MS = 8000, MOST_TEXT = 1000, MOST_LINES = 40, MOST_POINTS = 1500;
const NO_LINK = 'The page cannot be reached. Try again in a moment.';
const SAID = {
    waiting: 'Goes to the bot in a moment', limit: 'Enough notes went to the bot today. This one goes when there is room again', owner: 'Waits for the owner to pass it on', failed: 'Waits for the owner to pass it on',
    sent: 'Sent to the bot. No answer yet', answered: '',
};
// kept here and not in the address: opening a film changes that
const invite = location.hash.match(/^#([\w-]{22})$/)?.[1] ?? null;
let invited = invite; // until it is used
let me = null;
let notes = [];
let drawn = '';

async function ask(what, said = {}) {
    const answer = await fetch(`/guest/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(said) }).catch(() => { throw new Error(NO_LINK); });
    if (answer.ok) return answer.json();
    const words = (await answer.text().catch(() => '')).slice(0, 200) || NO_LINK;
    if (answer.status === 401) me = null;
    throw Object.assign(new Error(words), { status: answer.status });
}

// ---- passkeys: the browser wants bytes where the letters say base64url ----

const bytes = (text) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), letter => letter.charCodeAt(0));
const letters = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const known = (list = []) => list.map(one => ({ ...one, id: bytes(one.id) }));
const can = () => !!window.PublicKeyCredential && !!navigator.credentials;

/** Makes a passkey on this device, or signs in with one. */
async function passkey(what, then, said = {}) {
    const options = await ask(what, said);
    options.challenge = bytes(options.challenge);
    let made;
    try {
        if (options.user) made = await navigator.credentials.create({ publicKey: { ...options, user: { ...options.user, id: bytes(options.user.id) }, excludeCredentials: known(options.excludeCredentials) } });
        else made = await navigator.credentials.get({ publicKey: { ...options, allowCredentials: known(options.allowCredentials) } });
    } catch (error) {
        if (error.name === 'InvalidStateError') throw new Error('This device has a passkey for this page already. Press "I have a passkey here".', { cause: error });
        throw new Error(error.name === 'NotAllowedError' ? 'It was not finished. Press again when you are ready.' : 'This browser cannot do it. Try it in Safari or Chrome.', { cause: error });
    }
    const { response } = made;
    const answer = { id: made.id, rawId: letters(made.rawId), type: made.type, clientExtensionResults: {}, response: { clientDataJSON: letters(response.clientDataJSON) } };
    if (options.user) Object.assign(answer.response, { attestationObject: letters(response.attestationObject), transports: response.getTransports?.() ?? [] });
    else Object.assign(answer.response, { authenticatorData: letters(response.authenticatorData), signature: letters(response.signature), ...response.userHandle && { userHandle: letters(response.userHandle) } });
    await ask(then, { ...said, answer });
    invited = null;
    if (location.hash === `#${invite}`) history.replaceState(null, '', location.pathname);
    await look();
}

// ---- the box at the top ----

const box = make('section'), way_in = make('div', 'way_in'), room = make('div', 'room'), trouble = make('p', 'wrong');
box.id = 'guest';
trouble.setAttribute('role', 'status');
box.append(way_in, room, trouble);
document.querySelector('main').prepend(box);

const press = (name, text, does) => {
    const element = button(name, text, () => {
        element.disabled = true;
        put(trouble, '');
        does().catch(error => {
            put(trouble, error.message);
            if ([401, 503].includes(error.status)) look().catch(() => {}); // not signed in any more, or writing is off
        }).finally(() => { element.disabled = false; });
    });
    return element;
};
const signIn = (words, name = 'main_act') => press(name, words, () => passkey('enter', 'entered'));
const p = (text, name = '') => make('p', name, text);

function drawIn(name = null, problem = null) {
    room.hidden = true;
    way_in.hidden = false;
    if (problem) return way_in.replaceChildren(p(problem, 'none'), ...invite && can() ? [signIn('I have a passkey here', 'link')] : []);
    if (!name) return way_in.replaceChildren(p('Were you invited to write to the bot?', 'none'), can() ? signIn('Sign in', '') : p('This browser cannot sign in. Open the page in Safari or Chrome.', 'none'));
    way_in.replaceChildren(
        make('h2', '', `Hello ${name}, you are invited`),
        p('You can write to the bot here: what it should do better, or what you want to see. You can also write at a place in a film, and draw on it.'),
        ...can() ? [
            p('Your device keeps a passkey for this page, and you open it with your finger, face or PIN. No password and no e-mail address.', 'none'),
            make('div', 'acts', press('main_act', 'Sign in on this device', () => passkey('join', 'joined', { invite })), signIn('I have a passkey here', 'link')),
        ] : [
            p('This window cannot sign in. Open the link in Safari or Chrome. It still works there.'),
            make('div', 'acts', press('main_act', 'Copy the link', async () => {
                // not what stands in the address by now: a film that was opened changes that
                const link = `${location.origin}${location.pathname}#${invite}`;
                await navigator.clipboard.writeText(link).catch(() => {
                    history.replaceState(null, '', link);
                    throw new Error('It could not be copied. Hold your finger on the address, or take "Open in browser" in the menu.');
                });
                put(trouble, 'Copied. Paste it into Safari or Chrome.');
            })),
        ],
    );
}

/** A form for words: what can be written, how much of it is left, and what became of it. */
function form(label, hint, noteOf, then = () => {}) {
    const text = make('textarea'), left = make('span', 'left'), state = make('p', 'state'), send = make('button', 'main_act', 'Send'), element = make('form', 'write');
    const head = make('label', '', label);
    text.id = `write_${label.replaceAll(/\W/g, '')}`;
    head.htmlFor = text.id;
    Object.assign(text, { rows: 3, maxLength: MOST_TEXT, placeholder: hint });
    send.type = 'submit';
    state.setAttribute('role', 'status');
    text.addEventListener('input', () => { put(left, text.value.length > MOST_TEXT - 200 ? `${MOST_TEXT - text.value.length} letters left` : ''); put(state, ''); });
    element.append(head, text, make('div', 'acts', send, left), state);
    element.addEventListener('submit', async event => {
        event.preventDefault();
        if (send.disabled) return;
        send.disabled = true;
        state.classList.remove('wrong');
        put(state, 'Is being sent');
        try {
            const words = text.value, note = noteOf(words);
            await ask('write', { note });
            if (text.value === words) text.value = ''; // not what is written at another film meanwhile
            put(left, '');
            then(note);
            put(state, 'Sent. The answer shows up under "What you wrote".');
            await learn();
        } catch (error) {
            state.classList.add('wrong');
            put(state, error.message); // the words stay in the form
            if (error.status === 401) drawAll();
        } finally { send.disabled = false; }
    });
    return { element, text, state };
}

const message = form('Write to the bot', 'For example: it should put a torch down before it goes on', text => ({ kind: 'message', text }));
const who = p('', 'who'), mine = make('ol'), none = p('You have written nothing yet. You can also write at a film or a live test: open one.', 'none');
const leave = press('link', 'Sign out', async () => {
    await ask('leave');
    me = null;
    notes = [];
    drawAll();
});
const list = make('div', 'mine', make('h3', '', 'What you wrote'), none, mine);
room.append(make('div', 'top_row', who, leave), message.element, list);

const day = (at) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

function drawAll() {
    const writes = !!me && !me.paused;
    message.element.hidden = !writes;
    film_form.element.hidden = live_form.element.hidden = !writes;
    if (!me) {
        drawing(false);
        return drawIn();
    }
    way_in.hidden = true;
    room.hidden = false;
    put(who, me.paused ? `Hello ${me.name}. The owner has paused writing for you at the moment.` : `Signed in as ${me.name}`);
    none.hidden = !!notes.length || me.paused;
    const now = JSON.stringify(notes);
    if (now === drawn) return;
    drawn = now;
    mine.replaceChildren(...notes.map(note => make('li', '',
        p(`${day(note.at)}${note.place ? `, ${note.place.replace(/^A/, 'a')}` : ''}`, 'none'), note.text ? make('blockquote', '', note.text) : p('A drawing without words', 'none'),
        ...note.answers.map(text => make('p', 'answer', text)),
        note.coming ? p('The answer is on its way', 'none') : note.answers.length || !SAID[note.state] ? null : p(SAID[note.state], 'none'))));
}

async function learn() {
    let paused;
    ({ notes, paused } = await ask('notes'));
    if (me) me.paused = paused;
    drawAll();
}

/** Finds out who this is. */
async function look() {
    try {
        const { name, paused } = await ask('me');
        me = name ? { name, paused } : null;
        if (me) return await learn();
        if (invited) return drawIn((await ask('look', { invite })).name);
        drawAll();
    } catch (error) {
        me = null;
        drawAll();
        drawIn(null, error.message);
    }
}

// ---- at a film: a place or a stretch, and lines on the picture ----

const video = $('video'), canvas = make('canvas'), stage = $('stage');
canvas.id = 'draw_on';
stage.append(canvas);
const none_yet = () => ({ film: null, from: null, to: null, lines: [] });
let draft = none_yet();
let at_film = null; // the one the words in the form are for
const begun = new Map(); // film: {words, draft} of those that were left with something in the form
let pen = null, draws = false;

const now = () => watch.frameNow();
/** A note is about where the film stood when it was begun. */
function begin() {
    video.pause();
    if (draft.from === null) Object.assign(draft, { film: at_film, from: now(), to: now() });
    drawFilm();
}
const where = p('', 'where');
const film_form = form('Write about this film', 'What should be different here?', text => {
    begin();
    return { kind: 'film', film: draft.film, from: draft.from, to: draft.to, lines: draft.lines, text };
}, ({ film }) => {
    begun.delete(film);
    if (film !== at_film) return;
    draft = none_yet();
    drawing(false);
    drawFilm();
});
const from_here = button('', 'From here', () => { begin(); draft.from = now(); draft.to = Math.max(draft.from, draft.to); keepLines(); });
const to_here = button('', 'To here', () => { begin(); draft.to = now(); draft.from = Math.min(draft.from, draft.to); keepLines(); });
const pencil = button('', 'Draw', () => { begin(); drawing(!draws); });
const undo = button('', 'Take the line back', () => { draft.lines.pop(); drawFilm(); });
film_form.element.querySelector('label').after(make('div', 'acts small', from_here, to_here, pencil, undo), where);
film_form.text.addEventListener('focus', begin);
document.querySelector('#player .facts').prepend(film_form.element);

/** Another film has another note. */
function changeFilm() {
    const id = watch.film?.id ?? null;
    if (id === at_film) return;
    if (at_film && (film_form.text.value || draft.lines.length)) begun.set(at_film, { words: film_form.text.value, draft });
    else begun.delete(at_film);
    at_film = id;
    const kept = begun.get(id);
    film_form.text.value = kept?.words ?? '';
    draft = kept?.draft ?? none_yet();
    film_form.text.dispatchEvent(new Event('input')); // the letters left, and what was said of the note before
    drawFilm();
}
video.addEventListener('loadstart', changeFilm);

/** A line belongs to a frame of the stretch. */
function keepLines() {
    draft.lines = draft.lines.filter(({ frame }) => frame >= draft.from && frame <= draft.to);
    drawFilm();
}

function drawing(is) {
    draws = is;
    canvas.classList.toggle('on', is);
    pencil.setAttribute('aria-pressed', is);
    put(pencil, is ? 'Stop drawing' : 'Draw');
}

function drawFilm() {
    if (!watch.film) return;
    const here = draft.film === watch.film.id && draft.from !== null;
    const time = (frame) => length(Math.floor(watch.timeOf(frame)));
    put(where, !here ? 'It is about the place where the film stands when you begin to write.' : draft.from === draft.to ? `About ${time(draft.from)}, frame ${draft.from + 1}` : `About ${time(draft.from)} to ${time(draft.to)}`);
    undo.hidden = !here || !draft.lines.length;
    const [width, height] = [canvas.clientWidth, canvas.clientHeight].map(size => Math.round(size * devicePixelRatio));
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, width, height);
    if (!here || !video.paused) return;
    Object.assign(context, { strokeStyle: '#ffd23e', lineWidth: Math.max(3, width / 260), lineCap: 'round', lineJoin: 'round', shadowColor: '#000', shadowBlur: 4 });
    for (const { frame, points } of draft.lines) {
        if (frame !== now()) continue;
        context.beginPath();
        points.forEach(([x, y]) => context.lineTo(x * width, y * height));
        if (points.length === 1) context.lineTo(points[0][0] * width + 0.1, points[0][1] * height);
        context.stroke();
    }
}

const pointOf = ({ clientX, clientY }) => {
    const { left, top, width, height } = canvas.getBoundingClientRect(), share = (value) => Math.round(Math.min(1, Math.max(0, value)) * 1e4) / 1e4;
    return [share((clientX - left) / width), share((clientY - top) / height)];
};
canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button) return;
    begin();
    if (draft.lines.length >= MOST_LINES) return put(film_form.state, 'These are all the lines a note can hold.');
    canvas.setPointerCapture(event.pointerId);
    pen = { frame: now(), points: [pointOf(event)] };
    draft.lines.push(pen);
    draft.from = Math.min(draft.from, pen.frame);
    draft.to = Math.max(draft.to, pen.frame);
    drawFilm();
});
canvas.addEventListener('pointermove', event => {
    if (!pen || !event.isPrimary) return;
    const point = pointOf(event), last = pen.points.at(-1);
    if (Math.hypot(point[0] - last[0], point[1] - last[1]) < 0.006 || draft.lines.reduce((sum, { points }) => sum + points.length, 0) >= MOST_POINTS) return;
    pen.points.push(point);
    drawFilm();
});
for (const name of ['pointerup', 'pointercancel']) canvas.addEventListener(name, () => { pen = null; });
for (const name of ['seeked', 'play', 'pause', 'loadedmetadata']) video.addEventListener(name, drawFilm);
addEventListener('resize', drawFilm);
$('player').addEventListener('close', () => drawing(false));

// ---- at a live test ----

let live = null;
const live_form = form('Write about this test', 'What should be different?', text => ({ kind: 'live', live: live ?? watch.game, text }), () => { live = null; });
// it may end while they write
live_form.text.addEventListener('focus', () => { live ??= watch.game; });
$('game').addEventListener('close', () => { live = null; live_form.text.value = ''; });
document.querySelector('#game .facts').prepend(live_form.element);

film_form.element.hidden = live_form.element.hidden = room.hidden = true;
look().catch(() => {}); // it says itself what went wrong
setInterval(() => {
    if (document.hidden) return;
    if (me) learn().catch(error => { if ([401, 503].includes(error.status)) look().catch(() => {}); });
    else if (!way_in.querySelector('button.main_act, button:not(.link)')) look().catch(() => {}); // writing was off
}, NOTES_MS);
