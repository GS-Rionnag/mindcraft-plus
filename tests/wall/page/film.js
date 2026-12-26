// A film of the bot, frame by frame: the owner marks stretches, draws on the picture and writes what a person would do.
// A frame is known by its number. The server read from the file when each one shows.

import { $, LOST, allBegun, begun, dayOf, drawVersion, make, put, setBegun } from '/make.js';
import { Findings } from '/findings.js';
import { MOST_TEXT, NoteList, afterWords, begunTo, button, canBeAbout, fullWords, isFixed, isNew, oneAtATime, pairOf, placeOf as placeIn, restOf, strayWords } from '/notes.js';

const video = $('video');
const film = { id: null, times: [], notes: [], letters: [], run: null };
const BEFORE_S = 3; // what N marks: one sees a fault first and stops then
let frame = 0; // the one on the screen, or on its way there
let note = null; // the one being written: {id, from, to, text, lines, pictures}
let repeats = false;
let draws = false;
let dropped = null; // the note that was deleted last, to put it back, with words: what was begun to change in it
let go_on = null; // the note to open with the next film, since the owner wants to write on
let near_count = 120; // frames in the lower strip
let near_from = 0;
let answers_timer = null;
let once = null; // the frame where it stops, when only a stretch is played

const two = (n) => String(n).padStart(2, '0');
const clock = (s) => `${Math.floor(s / 60)}:${two(Math.floor(s % 60 + 1e-6))}.${two(Math.floor((s + 1e-6) * 100 % 100))}`;
const last = () => film.times.length - 1;
const within = (value, low, high) => Math.min(high, Math.max(low, value));
// begun: the frame that was on the screen at the first word, which a note without a stretch belongs to
// finding: the title of what an agent found, when the note is about that
const empty = () => ({ id: null, from: null, to: null, begun: null, text: '', lines: [], pictures: {}, finding: null });
const capital = (text) => text ? text[0].toUpperCase() + text.slice(1) : '';
const failed = (error) => put($('state'), wrongWords(error));

async function ask(where, what) {
    const answer = await fetch(where, what && { method: 'POST', body: JSON.stringify(what) });
    if (!answer.ok) throw new Error(await answer.text() || 'The page has lost its server. Start it again with: npm run wall');
    return answer.json();
}

// ---- time ----

/** The frame that shows at a time of the film. */
function frameAt(time) {
    let low = 0, high = last();
    while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (film.times[middle] <= time + 1e-4) low = middle;
        else high = middle - 1;
    }
    return low;
}

/** The middle of a frame: at its very beginning a browser may show the one before. */
const middleOf = (at) => (film.times[at] + (film.times[at + 1] ?? film.end)) / 2;

/** The frame on the screen, also in the middle of playing. */
const onScreen = () => video.paused || video.seeking ? frame : frameAt(video.currentTime);

/** For when the page is loaded again, or this film opened again: it goes on where it was, and not at the beginning. */
function rememberPlace() {
    try { if (film.id) sessionStorage.setItem(`at-${film.id}`, String(onScreen())); } catch { /* then it begins anew */ }
}
addEventListener('pagehide', rememberPlace);

let wanted = null; // where to go when the browser is done with the last jump
function goTo(at) {
    once = null;
    frame = within(Math.round(at), 0, last());
    if (video.seeking) wanted = frame;
    else video.currentTime = middleOf(frame);
    draw();
}
video.addEventListener('seeked', () => {
    if (wanted !== null) video.currentTime = middleOf(wanted);
    wanted = null;
    rememberPlace();
    draw();
});

function stop() {
    if (!video.paused) video.pause();
}
video.addEventListener('pause', () => {
    if (video.ended) frame = last();
    else if (!video.seeking) goTo(frameAt(video.currentTime));
    rememberPlace();
});
for (const event of ['play', 'pause', 'ended']) video.addEventListener(event, () => { put($('play'), video.paused ? 'Play' : 'Stop'); draw(); });

/** Plays a stretch from its beginning and stops at its end, at the speed that is chosen. */
function playOnce({ from, to }) {
    setDraws(false);
    setRepeats(false);
    goTo(from);
    once = to;
    if (video.paused) video.play().catch(failed);
}

function play() {
    if (!video.paused) return video.pause();
    setDraws(false);
    if (repeats && marked() && (frame < note.from || frame >= note.to)) goTo(note.from);
    else if (frame >= last()) goTo(0);
    video.play().catch(failed);
}

function shown(_, { mediaTime }) {
    // on its way to another place it may still show one of before, and that is not where the owner went
    if (!video.paused && !video.seeking) {
        frame = frameAt(mediaTime);
        if (once !== null) {
            if (frame >= once) {
                const end = once;
                stop();
                goTo(end);
            }
        } else if (repeats && marked()) {
            if (frame >= note.to) goTo(note.from);
        } else jumpPause();
        draw();
    }
    video.requestVideoFrameCallback(shown);
}

/** Over thinking and being stuck, and says so. */
function jumpPause() {
    if (!film.run || $('full').checked) return;
    const pause = film.run.pauses.find(({ from, to }) => frame >= from && frame < to);
    if (!pause) return;
    put($('skipped'), capital(pause.text));
    $('skipped').hidden = false;
    clearTimeout(jumpPause.timer);
    jumpPause.timer = setTimeout(() => { $('skipped').hidden = true; }, 2000);
    if (pause.to >= last()) stop();
    goTo(pause.to + 1);
}
video.requestVideoFrameCallback(shown);

function step(count) {
    stop();
    goTo((wanted ?? frame) + count);
}

function setSpeed(value) {
    $('speed').value = value;
    video.playbackRate = Number(value);
}
function faster(by) {
    const { options, selectedIndex } = $('speed');
    setSpeed(options[within(selectedIndex + by, 0, options.length - 1)].value);
}

// ---- the stretch and the note ----

const marked = () => note !== null && note.from !== null;

const placeOf = (id) => placeIn(film.id, id);
/** Whether the note in the form was sent since it was opened. Then it stays as it is, and what is in the form becomes a new one. */
const isMore = ({ id }) => !!id && isFixed(film.notes.find(kept => kept.id === id), film);
const same = (a, b) => a.text === b.text && a.from === b.from && a.to === b.to && (a.finding ?? null) === (b.finding ?? null) && JSON.stringify(a.lines) === JSON.stringify(b.lines);

/** Every word is stored as it is written, so that no click, key or closed page costs one. */
function remember() {
    const { pictures: _, ...words } = note;
    const kept = note.id && film.notes.find(({ id }) => id === note.id);
    const nothing = kept ? same(kept, note) : !marked() && !note.text;
    setBegun(placeOf(note.id), nothing ? null : { ...words, film_id: film.id, film: film.name });
}

function mark(from, to) {
    const [a, b] = [from, to].map(value => within(value, 0, last()));
    Object.assign(note, { from: Math.min(a, b), to: Math.max(a, b) });
    put($('state'), '');
    changed();
}
/** The beginning or the end, by the keyboard. The other end follows when it would be on the wrong side. */
function markBegin() { mark(frame, marked() ? Math.max(frame, note.to) : frame); }
function markEnd() { mark(marked() ? Math.min(frame, note.from) : frame, frame); }

/** Stops, marks what was just seen, and lets the owner write. */
function noteHere() {
    stop();
    setLarge(false); // the field is beside the small picture
    if (!marked() && !note.text) mark(frame - Math.round(BEFORE_S * perSecond()), frame);
    $('text').focus();
}

function changed() {
    remember();
    drawNote();
    draw();
}

function openNote(kept) {
    note = { ...empty(), ...kept, lines: [...kept?.lines ?? []] };
    const words = begun(placeOf(kept?.id));
    if (words && (words.from === null || words.to <= last())) Object.assign(note, { text: words.text, from: words.from, to: words.to, begun: words.begun ?? null, lines: words.lines ?? [], finding: words.finding ?? null });
    $('text').value = note.text;
    setDraws(false);
    setRepeats(repeats && marked());
    if (kept) {
        stop();
        goTo(note.from);
        showNear(note.from, note.to);
    }
    changed();
    drawNotes();
}

/** Takes the stretch away with what is drawn in it. What is written stays. */
function unmark() {
    if (note.id) {
        setBegun(placeOf(note.id), null);
        return openNote(null);
    }
    // the words stay where they were begun, as those without a stretch do
    Object.assign(note, { begun: note.text ? note.begun ?? note.from : null, from: null, to: null, lines: [], pictures: {}, finding: null });
    setRepeats(false);
    changed();
}

/** Begins a note about something an agent found. */
function writeAbout(finding) {
    const { title, from, to } = finding;
    if (note.id) openNote(null); // what was begun there stays there
    stop();
    setLarge(false);
    if (!canBeAbout(note, finding)) put($('state'), 'Keep what stands in the field first, or delete it.');
    else {
        note.finding = title;
        mark(from, to);
        goTo(from);
        showNear(from, to);
    }
    $('text').focus();
}

function setRepeats(on) {
    repeats = on;
    $('again').setAttribute('aria-pressed', on);
}

const keep = oneAtATime(async () => {
    note.text = $('text').value;
    if (!note.text.trim() && !note.lines.length) {
        put($('state'), 'Write something first, or draw on the picture.');
        return $('text').focus();
    }
    const more = isMore(note);
    if (more && same(film.notes.find(({ id }) => id === note.id), note)) {
        openNote(null);
        return put($('state'), 'This note is sent already.');
    }
    // words without a stretch are about what was on the screen when they were begun
    if (!marked()) mark(note.begun ?? onScreen(), note.begun ?? onScreen());
    $('keep').disabled = $('text').readOnly = true;
    const mine = note;
    const place_of_mine = placeOf(mine.id), film_id = film.id;
    try {
        await makePictures();
        const { id, from, to, text, lines, pictures, finding } = mine;
        const kept = await ask(`/films/${film_id}/keep`, { note: { id: more ? null : id, from, to, text, lines, finding }, pictures });
        setBegun(place_of_mine, null);
        if (film.id !== film_id) return drawBegun();
        film.notes = [...film.notes.filter(other => other.id !== kept.note.id), kept.note].sort((a, b) => a.from - b.from || a.to - b.to);
        if (note !== mine) return drawNotes(); // another one was opened meanwhile
        openNote(null);
        $('text').blur(); // the keys are the film's again
        put($('state'), 'Kept.');
    } catch (error) {
        failed(error);
        again().catch(() => {}); // it may be sent or gone by now, and then the form says what can be done
    } finally {
        $('keep').disabled = $('text').readOnly = false;
    }
});

/** Makes the pictures of drawings that have none: after the page was loaded again, or a line was taken back from another frame. */
async function makePictures() {
    const mine = note, before = frame;
    const kept = isMore(mine) ? null : film.notes.find(({ id }) => id === mine.id);
    const on = (lines, at) => JSON.stringify(lines?.filter(entry => entry.frame === at));
    for (const at of new Set(mine.lines.map(entry => entry.frame))) {
        if (mine.pictures[at] || film.gone || on(kept?.lines, at) === on(mine.lines, at)) continue;
        stop();
        goTo(at);
        for (const end = Date.now() + 5000; (video.seeking || wanted !== null) && Date.now() < end;) await new Promise(resolve => { setTimeout(resolve, 30); });
        if (note !== mine) return;
        keepPicture(at);
    }
    if (frame !== before) goTo(before);
}

async function drop(kept) {
    try {
        await ask(`/films/${film.id}/drop`, { note: { id: kept.id } });
        dropped = { ...kept, words: begun(placeOf(kept.id)) };
        setBegun(placeOf(kept.id), null);
        film.notes = film.notes.filter(other => other !== kept);
        if (note.id === kept.id) openNote(null);
        drawNotes();
        draw();
    } catch (error) { failed(error); }
}

async function putBack() {
    try {
        await ask(`/films/${film.id}/put-back`, {});
        const { words, ...kept } = dropped;
        if (words) setBegun(placeOf(kept.id), words);
        film.notes = [...film.notes, kept].sort((a, b) => a.from - b.from);
        dropped = null;
        drawNotes();
        draw();
    } catch (error) { failed(error); }
}

async function send() {
    const { id } = film;
    $('send').disabled = true;
    put($('state'), 'Being sent');
    try {
        const { state, problem } = await ask(`/films/${id}/send`, {});
        // this stands under the field, and is not to be read as if what is in it was sent
        const more = begun(placeOf(note?.id)) ? ' What stands in the field is not kept yet, and was not sent.' : '';
        if (film.id === id) put($('state'), state === 'sent' ? `Sent to mindcraft+. The answer comes below.${more}` : `The notes are kept, but were not sent: ${problem}`);
    } catch (error) { if (film.id === id) failed(error); }
    $('send').disabled = false;
    await again();
}

/** What is new: that notes are sent, and what came back. */
async function again() {
    clearTimeout(answers_timer);
    const { id } = film;
    try {
        const { notes, letters, run, version, found } = await ask(`/films/${id}`);
        if (id !== film.id) return;
        Object.assign(film, { notes, letters, run, version, found });
        setFound();
        drawVersion($('version'), version);
        put($('trouble'), '');
        drawRun();
        drawNote();
        drawNotes();
        await lookForChanged();
        draw();
        await lookForFilms();
    } catch (error) { put($('trouble'), error instanceof TypeError ? 'The page has lost its server. Start it again with: npm run wall' : error.message); }
    answers_timer = setTimeout(again, 10000);
}

// ---- drawing on the picture ----

let line = null;

function setDraws(on) {
    draws = on;
    if (on) stop();
    $('draw').setAttribute('aria-pressed', on);
    $('stage').classList.toggle('draws', on);
    draw();
}

const place = ({ clientX, clientY }) => {
    const { left, top, width, height } = $('drawing').getBoundingClientRect();
    return [(clientX - left) / width, (clientY - top) / height].map(value => Math.round(within(value, 0, 1) * 10000) / 10000);
};
$('drawing').addEventListener('pointerdown', event => {
    if (!draws || event.button) return;
    $('drawing').setPointerCapture(event.pointerId);
    line = { frame, points: [place(event)] };
    note.lines.push(line);
});
$('drawing').addEventListener('pointermove', event => {
    if (!line) return;
    for (const part of event.getCoalescedEvents?.() ?? [event]) line.points.push(place(part));
    draw();
});
for (const event of ['pointerup', 'pointercancel']) $('drawing').addEventListener(event, () => {
    if (!line) return;
    const at = line.frame;
    line = null;
    keepPicture(at);
    if (!marked()) return mark(at, at);
    // what is drawn on belongs to the stretch
    mark(Math.min(note.from, at), Math.max(note.to, at));
});

function undo() {
    const gone = note.lines.pop();
    if (!gone) return;
    delete note.pictures[gone.frame]; // the line is still in it
    keepPicture(gone.frame);
    changed();
}

/** The picture with what was drawn, for the agent, while it is on the screen. */
function keepPicture(at) {
    if (!note.lines.some(entry => entry.frame === at)) return delete note.pictures[at];
    if (at !== frame || video.seeking) return;
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [video.videoWidth, video.videoHeight];
    const pen = canvas.getContext('2d');
    pen.drawImage(video, 0, 0);
    drawLines(pen, note.lines.filter(entry => entry.frame === at), canvas.width, canvas.height);
    note.pictures[at] = canvas.toDataURL('image/jpeg', 0.85);
}

function drawLines(pen, lines, width, height) {
    const thick = Math.max(3, width / 320);
    pen.lineCap = pen.lineJoin = 'round';
    // dark around bright, to be seen on snow and in a cave
    for (const [colour, extra] of [['#1a0d14cc', 2.5], ['#ff5fa8', 0]]) {
        pen.strokeStyle = colour;
        pen.lineWidth = thick + extra;
        for (const { points } of lines) {
            pen.beginPath();
            pen.moveTo(points[0][0] * width, points[0][1] * height);
            for (const [x, y] of points) pen.lineTo(x * width + 0.1, y * height); // a line without any length would show no dot
            pen.stroke();
        }
    }
}

// ---- what is on the screen ----

const colour = (name) => { // canvases know no light-dark()
    const probe = colour.probe ??= document.body.appendChild(make('i'));
    probe.style.color = `var(${name})`;
    return getComputedStyle(probe).color;
};

/** Clears a canvas that is as large as it is shown, and gives the pen. */
function sheet(canvas) {
    const { clientWidth: width, clientHeight: height } = canvas;
    const sharp = devicePixelRatio;
    if (canvas.width !== Math.round(width * sharp) || canvas.height !== Math.round(height * sharp)) [canvas.width, canvas.height] = [Math.round(width * sharp), Math.round(height * sharp)];
    const pen = canvas.getContext('2d');
    pen.setTransform(sharp, 0, 0, sharp, 0, 0);
    pen.clearRect(0, 0, width, height);
    return { pen, width, height };
}

function showNear(from, to = from) {
    if (to - from + 1 > near_count * 0.9) near_count = Math.min(film.times.length, Math.ceil((to - from + 1) * 1.25));
    near_from = (from + to - near_count) / 2;
}

function draw() {
    if (!draw.waits) draw.waits = requestAnimationFrame(() => { draw.waits = null; drawNow(); });
}

function drawNow() {
    if (!film.id) return;
    drawChapterOn();
    // while it jumps, the picture is still the one of before
    const late = video.seeking && performance.now() - (draw.jumps ??= performance.now()) > 400;
    if (!video.seeking) draw.jumps = null;
    else setTimeout(draw, 200);
    put($('clock'), `${clock(film.times[frame])} of ${clock(film.end)}, frame ${frame}${late ? '. The picture is still coming' : ''}`);
    drawPlace();
    const { pen, width, height } = sheet($('drawing'));
    // while it plays a drawing stays for a moment, or nobody would see it
    const lines = [...film.notes.filter(({ id }) => id !== note.id).flatMap(kept => kept.lines), ...note.lines]
        .filter(({ frame: at }) => at === frame || !video.paused && at < frame && film.times[frame] - film.times[at] < 0.7);
    findings.drawAt(frame, pen, width, height);
    drawLines(pen, lines, width, height);
    $('undo').style.visibility = note.lines.length ? '' : 'hidden';
    drawWhole();
    if (!isLarge()) drawNear(); // it has no place then
}

const spans = () => [...film.notes.filter(({ id }) => id !== note.id).map(({ from, to }) => ({ from, to, name: '--kept' })), ...marked() ? [{ from: note.from, to: note.to, name: '--mark' }] : []];

function drawWhole() {
    const { pen, width, height } = sheet($('whole'));
    const x = (at) => at / film.times.length * width;
    pen.fillStyle = colour('--edge');
    for (const { from, to } of film.run?.pauses ?? []) pen.fillRect(x(from), 0, x(to + 1) - x(from), height);
    pen.fillStyle = colour('--quiet');
    for (const { from } of chaptersOf().slice(1)) pen.fillRect(x(from), 0, 1, height);
    pen.fillStyle = colour('--edge');
    pen.fillRect(0, height / 2 - 2, width, 4);
    pen.fillStyle = colour('--quiet');
    pen.fillRect(0, height / 2 - 2, x(frame), 4);
    for (const { from, to, name } of spans()) {
        pen.fillStyle = colour(name);
        pen.fillRect(x(from), height / 2 - 7, Math.max(3, x(to + 1) - x(from)), 14);
    }
    pen.fillStyle = colour('--found');
    for (const { from, to } of findings.spans) pen.fillRect(x(from), 3, Math.max(3, x(to + 1) - x(from) - 1), 5);
    // which part of it the lower strip shows
    pen.strokeStyle = colour('--quiet');
    pen.strokeRect(x(Math.max(0, near_from)) + 0.5, 2.5, Math.max(4, x(Math.min(last() + 1, near_from + near_count)) - x(Math.max(0, near_from))) - 1, height - 5);
    pen.fillStyle = colour('--ink');
    pen.fillRect(x(frame) - 1, 0, 3, height);
    $('whole').setAttribute('aria-valuemax', last());
    $('whole').setAttribute('aria-valuenow', frame);
    $('whole').setAttribute('aria-valuetext', clock(film.times[frame]));
}

function drawNear() {
    if (!marking) {
        // it follows when the frame gets near its ends
        const edge = near_count * 0.1;
        if (frame < near_from + edge || frame > near_from + near_count - edge) near_from = frame - near_count * (video.paused ? 0.5 : 0.2);
        near_from = Math.round(near_count >= film.times.length ? (film.times.length - near_count) / 2 : within(near_from, 0, film.times.length - near_count));
    }
    const { pen, width, height } = sheet($('near'));
    const each = width / near_count;
    const x = (at) => (at - near_from) * each;
    const top = 20, tall = height - top - 6;
    pen.font = '11px "Segoe UI", system-ui, sans-serif';
    for (let at = Math.max(0, Math.floor(near_from)); at <= Math.min(last(), near_from + near_count); at++) {
        pen.fillStyle = colour('--edge');
        if (each >= 4) pen.fillRect(x(at) + 0.5, top, each - 1, tall);
        const second = Math.floor(film.times[at] + 1e-4);
        if (at && second === Math.floor(film.times[at - 1] + 1e-4)) continue;
        if (each < 4) pen.fillRect(x(at), top, 1, tall);
        if (second % Math.ceil(50 / (each * near_count / Math.max(1, film.times[within(Math.round(near_from + near_count), 0, last())] - film.times[within(Math.round(near_from), 0, last())])))) continue;
        pen.fillStyle = colour('--quiet');
        pen.fillText(`${Math.floor(second / 60)}:${two(second % 60)}`, x(at) + 1, 13);
    }
    for (const { from, to, name } of spans()) {
        const mine = name === '--mark';
        pen.fillStyle = colour(mine ? '--mark_ground' : name);
        if (mine) pen.fillRect(x(from), top, x(to + 1) - x(from), tall);
        else pen.fillRect(x(from), height - 5, x(to + 1) - x(from), 5);
        if (!mine) continue;
        pen.fillStyle = colour(name);
        for (const at of [x(from), x(to + 1) - 3]) pen.fillRect(at, top - 3, 3, tall + 6);
    }
    pen.fillStyle = colour('--found');
    for (const { from, to } of findings.spans) pen.fillRect(x(from), top - 4, x(to + 1) - x(from) - 1, 4);
    pen.fillStyle = colour('--ink');
    pen.fillRect(x(frame), top, Math.max(2, each), tall);
}

const plural = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
const whereText = ({ from, to }) => from === to ? clock(film.times[from]) : `${clock(film.times[from])} to ${clock(film.times[to])}`;

/** What the note belongs to, by name, so that nobody has to guess. */
function drawPlace() {
    if (!note) return;
    const at = note.begun ?? frame;
    const lines = note.lines.length ? `, ${plural(note.lines.length, 'line')} drawn` : '';
    put($('stretch'), marked() ? `${whereText(note)}, ${note.from === note.to ? `frame ${note.from}` : `frames ${note.from} to ${note.to}`}${lines}`
        : `${note.begun === null ? 'It will belong to the frame on the screen' : 'It belongs to the frame where you began to write'}: ${clock(film.times[at])}, frame ${at}`);
    findings.drawNote(note);
    $('here').hidden = marked() || note.begun === null || note.begun === frame;
}

function drawNote() {
    if (!note) return;
    const more = isMore(note);
    put($('note_title'), more ? 'More to a note that is sent' : note.id ? 'Change this note' : 'New note');
    drawPlace();
    $('stretch_tools').hidden = !marked() && !note.id;
    put($('clear'), more ? 'Delete these words' : note.id ? 'Leave it as it was' : 'Unmark');
    put($('keep'), more ? 'Keep as a new note' : note.id ? 'Keep the change' : 'Keep note');
}

const findings = new Findings({ frameAt, where: whereText, play: playOnce, write: writeAbout, changed: () => layOut(), forget() {
    note.finding = null;
    changed();
} });
/** What an agent wrote beside the film, which may come or change while the page is open. */
function setFound() {
    const { room } = findings;
    findings.set(film);
    if (findings.room !== room) layOut();
}

const answer = (number, state, text = '') => ask(`/films/${film.id}/answer`, { number, state, text });
const wrongWords = (error) => error instanceof TypeError ? LOST : error.message;

const list = new NoteList($('notes'), {
    where: whereText, open: (kept) => openNote(kept), drop: (kept) => drop(kept), putBack: () => putBack(), look: (number) => showChanged(number).catch(failed),
    show(kept) {
        stop();
        goTo(kept.from);
        showNear(kept.from, kept.to);
    },
    answer, sendAgain: (id) => ask('/feedback', { id }), again: () => again(), wrong: wrongWords,
});

function drawNotes() {
    const fresh = film.notes.filter(kept => isNew(kept, film)).length;
    $('send').hidden = !fresh;
    put($('send'), `Send ${plural(fresh, 'new note')}`);
    list.draw(film, note?.id, dropped);
    const letters = JSON.stringify(film.letters);
    if (letters === drawNotes.letters) return;
    drawNotes.letters = letters;
    $('letters_box').hidden = !film.letters.length;
    $('letters').replaceChildren(...[...film.letters].reverse().map(({ state, problem, answers, at }) => {
        const when = new Date(at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
        const row = make('li', '', make('p', '', state === 'sent' ? `Sent ${when}.${answers.length ? '' : ' No answer yet.'}` : state === 'sending' ? 'Being sent' : `Not sent: ${problem ?? 'the page was closed'}`));
        for (const { text } of answers) row.append(make('blockquote', '', text));
        return row;
    }));
}

// ---- the run ----

function drawRun() {
    const { run } = film;
    $('told').hidden = !run;
    drawChapters();
    $('full_label').hidden = !run?.pauses.length;
    if (!run) return;
    put($('summary'), run.summary);
    put($('best'), run.best ? run.best_by === 'owner' ? 'The best, as you said' : 'The best so far' : 'This is the best');
    $('best').disabled = run.best;
    $('newer').hidden = !run.newer;
    if (run.newer) $('newer').href = `#${run.newer}`;
    const [first, ...others] = run.warnings;
    $('notices_box').hidden = !first;
    put($('notice'), first ? `${first}${others.length ? ` And ${others.length} more` : ''}` : '');
    $('notices').replaceChildren(...run.warnings.map(text => make('li', '', text)));
}

const chaptersOf = () => film.run?.chapters ?? findings.chapters;

function drawChapters() {
    const chapters = chaptersOf();
    $('chapters_box').hidden = !chapters.length;
    $('chapters').replaceChildren(...chapters.map(({ title, from, seconds, against, open, result }) => {
        const facts = [clock(seconds).slice(0, -3), against, result && result !== 'done' ? result : null].filter(text => text).join(', ');
        const row = button('', () => {
            stop();
            goTo(from);
        });
        row.append(make('b', '', title), make('span', '', facts), open ? make('span', 'open', `. ${plural(open, 'open note')}`) : '');
        return make('li', '', row);
    }));
    drawChapterOn();
}

function drawChapterOn() {
    const on = chaptersOf().findLastIndex(({ from }) => from <= frame);
    [...$('chapters').children].forEach((row, i) => row.firstChild.classList.toggle('on', i === on));
}

$('best').addEventListener('click', () => { ask(`/films/${film.id}/best`, {}).then(again).catch(failed); });

// ---- before and now ----

let pairs = [];
let pair = null; // the one on the screen

async function lookForChanged() {
    pairs = await ask('/changed');
    $('changed').hidden = !pairs.length;
    put($('changed'), `Show me what changed (${pairs.length})`);
}

async function showChanged(number = null) {
    if (!pairOf(pairs, number)) await lookForChanged();
    const chosen = pairOf(pairs, number);
    if (!chosen) return put($('state'), 'There is nothing to look at again now.');
    stop();
    pair = chosen;
    const { note: { number: n, text, states }, before, after } = pair;
    put($('again_title'), `Note ${n}${pairs.length > 1 ? `, ${pairs.indexOf(pair) + 1} of ${pairs.length}` : ''}`);
    put($('again_said'), text ? `You said: ${text}` : 'You drew on the picture.');
    put($('again_told'), states.at(-1).text ?? '');
    put($('after_words'), afterWords(after));
    put($('again_state'), '');
    $('because').value = begunTo(pair.note, `because-${n}`);
    $('again_next').hidden = pairs.length < 2;
    $('before').src = before.clip ? `/films/${before.id}/note/${n}/clip.mp4` : before.film ? `/films/${before.id}/video` : '';
    if (after) $('after').src = `/films/${after.id}/video`;
    else $('after').removeAttribute('src');
    if (!$('again_box').open) $('again_box').showModal();
    put($('pair_play'), 'Stop');
    fromStart();
}

/** Both from the beginning, together. */
function fromStart() {
    const { before, after } = pair;
    for (const [id, from] of [['before', before.clip ? 0 : before.from_s], ['after', after?.from_s ?? 0]]) {
        const film_of = $(id);
        film_of.currentTime = from + 0.001;
        film_of.playbackRate = Number($('pair_speed').value);
        film_of.play().catch(() => {}); // a film that cannot be played shows nothing, and the other goes on
    }
}

/** Each stops at its end, and when both have, they begin anew. */
function watchPair() {
    if (!pair || !$('again_box').open) return;
    const { before, after } = pair;
    const over = (id, end) => {
        const { currentTime, ended, error, src } = $(id);
        const done = !src || ended || !!error || currentTime >= end;
        if (done && !$(id).paused) $(id).pause();
        return done;
    };
    const done = [over('before', before.clip ? Infinity : before.to_s), over('after', after?.to_s ?? 0)].every(value => value);
    if (done && $('pair_play').textContent === 'Stop' && !watchPair.waits) watchPair.waits = setTimeout(() => { watchPair.waits = null; if (pair) fromStart(); }, 600);
}
setInterval(watchPair, 30);

$('because').maxLength = MOST_TEXT;
$('because').addEventListener('input', () => {
    if (pair) setBegun(`because-${pair.note.number}`, $('because').value.trim() ? { text: $('because').value } : null);
    put($('again_state'), fullWords($('because').value, 'Press "Not yet", and say the rest in another answer.'));
});

/** Whether the window still shows this note. */
const isOn = (number) => $('again_box').open && pair?.note.number === number;

const judge = oneAtATime(async (state) => {
    if (!pair) return;
    const text = $('because').value;
    if (state === 'not_yet' && !text.trim()) {
        put($('again_state'), 'Say in a few words what is still different.');
        return $('because').focus();
    }
    const { number } = pair.note;
    put($('again_state'), 'Being sent');
    try {
        const { problem } = await answer(number, state, text);
        // only what went out: the owner may have written on
        const rest = restOf(begun(`because-${number}`)?.text ?? '', text);
        setBegun(`because-${number}`, rest ? { text: rest } : null);
        await again();
        // the window may be closed by now, or show another note the owner is writing to
        if (isOn(number)) {
            if (pairs.length) await showChanged();
            else $('again_box').close();
        }
        const words = [problem && `Your answer to note ${number} is kept, but was not sent: ${problem}`, rest && `What you wrote to note ${number} after that was not sent. It stands at the note.`].filter(part => part).join(' ');
        if (words) for (const id of ['again_state', 'state']) put($(id), words);
    } catch (error) {
        put($(isOn(number) ? 'again_state' : 'state'), `Note ${number}: ${wrongWords(error)}`);
        await again();
    }
}, { rest: 800, tell: (busy) => { for (const id of ['good', 'not_yet', 'again_next']) $(id).disabled = busy; } }); // the next note comes up under the mouse
$('good').addEventListener('click', () => judge('good'));
$('not_yet').addEventListener('click', () => judge('not_yet'));
$('again_next').addEventListener('click', () => {
    const at = pairs.findIndex(({ note: { number } }) => number === pair?.note.number);
    if (pairs.length) showChanged(pairs[(at + 1) % pairs.length].note.number).catch(failed);
});
$('again_close').addEventListener('click', () => $('again_box').close());
$('again_box').addEventListener('close', () => {
    pair = null;
    for (const id of ['before', 'after']) {
        $(id).pause();
        $(id).removeAttribute('src');
    }
});
$('pair_play').addEventListener('click', () => {
    const plays = $('pair_play').textContent === 'Stop';
    put($('pair_play'), plays ? 'Play' : 'Stop');
    if (plays) for (const id of ['before', 'after']) $(id).pause();
    else fromStart();
});
$('pair_speed').addEventListener('change', fromStart);
$('changed').addEventListener('click', () => { showChanged().catch(failed); });

/** The picture as large as fits, in its own shape, so that a place on it is a place in the film. */
function layOut() {
    if (!film.id) return;
    const { clientWidth } = $('watch');
    // the strips stay in view below it, and the chapters too where there is room
    const below = (isLarge() ? 100 : chaptersOf().length && innerHeight > 850 ? 330 : 230) + findings.room;
    const height = Math.max(200, innerHeight - $('watch').getBoundingClientRect().top - scrollY - below);
    const width = Math.min(clientWidth, height * film.width / film.height);
    Object.assign($('stage').style, { width: `${width}px`, height: `${width * film.height / film.width}px` });
    draw();
}

const isLarge = () => document.body.classList.contains('large');
/** The picture in the whole window, with only what it is played by. */
function setLarge(on) {
    if (on === isLarge()) return;
    document.body.classList.toggle('large', on);
    $('large').setAttribute('aria-pressed', on);
    put($('large'), on ? 'Smaller' : 'Whole window');
    scrollTo(0, 0);
    layOut();
}

// ---- mouse ----

/** Calls move with where the mouse is over a strip, from 0 to 1, from the press until it is let go. */
function drag(canvas, { begin, move, end }) {
    let down = false;
    const at = ({ clientX }) => {
        const { left, width } = canvas.getBoundingClientRect();
        return (clientX - left) / width;
    };
    canvas.addEventListener('pointerdown', event => {
        if (event.button) return;
        down = true;
        canvas.setPointerCapture(event.pointerId);
        stop();
        begin(at(event), event);
    });
    canvas.addEventListener('pointermove', event => { if (down) move(at(event)); });
    for (const name of ['pointerup', 'pointercancel']) canvas.addEventListener(name, () => {
        if (down) end?.();
        down = false;
    });
}

const inWhole = (part) => goTo(Math.floor(part * film.times.length));
drag($('whole'), { begin: inWhole, move: inWhole });

let marking = null; // {from: the end that stays, moved, part, timer}
const inNear = (part) => within(Math.floor(near_from + part * near_count), 0, last());
function markTo(part) {
    marking.part = part;
    const at = inNear(part);
    if (!marking.moved && at === marking.first) return;
    marking.moved = true;
    mark(marking.from, at);
    goTo(at);
}
drag($('near'), {
    begin(part) {
        const at = inNear(part);
        const close = 8 / $('near').clientWidth * near_count; // frames within 8 pixels
        // an end that is there already is taken and moved
        const from = marked() && note.to > note.from ? Math.abs(near_from + part * near_count - note.from) < close ? note.to : Math.abs(near_from + part * near_count - note.to - 1) < close ? note.from : at : at;
        marking = { from, first: at, moved: false, part };
        goTo(at);
        // past the end of the strip it moves on
        marking.timer = setInterval(() => {
            const past = marking.part > 1 ? marking.part - 1 : marking.part < 0 ? marking.part : 0;
            if (!past || !marking.moved) return;
            near_from = within(near_from + Math.sign(past) * Math.ceil(near_count * Math.min(0.05, Math.abs(past))), 0, Math.max(0, film.times.length - near_count));
            markTo(marking.part);
        }, 50);
    },
    move: markTo,
    end() {
        clearInterval(marking.timer);
        const { moved } = marking;
        marking = null;
        if (moved && matchMedia('(pointer: fine)').matches) $('text').focus();
        draw();
    },
});
$('near').addEventListener('wheel', event => {
    event.preventDefault();
    const at = (event.clientX - $('near').getBoundingClientRect().left) / $('near').clientWidth;
    const under = near_from + at * near_count;
    near_count = Math.round(within(near_count * (event.deltaY > 0 ? 1.25 : 0.8), 20, Math.max(20, film.times.length)));
    near_from = under - at * near_count;
    draw();
}, { passive: false });

// a click must not leave the keyboard on a button, where Space would press it again. It may land on the words in the button
for (const id of ['controls', 'stretch_tools', 'chapters', 'notes', 'told', 'version']) $(id).addEventListener('mousedown', event => {
    if (!event.target.closest('button, summary')) return;
    event.preventDefault();
    // whoever goes to a chapter or a note is done writing, and Space is not meant for the text
    if (!['controls', 'stretch_tools'].includes(id)) document.activeElement?.blur();
});
$('large').addEventListener('click', () => setLarge(!isLarge()));
$('back').addEventListener('click', () => step(-1));
$('next').addEventListener('click', () => step(1));
$('play').addEventListener('click', play);
$('draw').addEventListener('click', () => setDraws(!draws));
$('undo').addEventListener('click', undo);
$('again').addEventListener('click', () => {
    setRepeats(!repeats);
    if (repeats && video.paused) play();
});
$('clear').addEventListener('click', unmark);
$('speed').addEventListener('change', () => {
    setSpeed($('speed').value);
    $('speed').blur();
});
$('text').addEventListener('input', () => {
    note.text = $('text').value;
    if (!note.text) note.begun = null;
    else if (!marked()) note.begun ??= onScreen();
    drawNote();
    put($('state'), fullWords(note.text, 'Keep it, and write on in a new one.'));
    remember();
});
$('note').addEventListener('submit', event => {
    event.preventDefault();
    keep().catch(failed);
});
$('here').addEventListener('click', () => {
    note.begun = onScreen();
    changed();
});
$('send').addEventListener('click', () => send());
$('which').addEventListener('change', () => {
    location.hash = $('which').value;
    $('which').blur(); // the keys are the film's
});

// ---- keyboard ----

const KEYS = {
    ' ': play, ArrowLeft: (event) => step(event.shiftKey ? -perSecond() : -1), ArrowRight: (event) => step(event.shiftKey ? perSecond() : 1),
    ArrowUp: () => faster(1), ArrowDown: () => faster(-1), Home: () => step(-Infinity), End: () => step(Infinity),
    i: markBegin, o: markEnd, d: () => setDraws(!draws), n: noteHere, f: () => setLarge(!isLarge()), r: () => { if (marked()) $('again').click(); },
    Escape: () => { if (draws) setDraws(false); else if (isLarge()) setLarge(false); else if (note.id) openNote(null); else if (!note.lines.length) unmark(); }, // a drawing is not lost by a key
};
const perSecond = () => Math.max(1, Math.round(film.times.length / film.end));

addEventListener('keydown', event => {
    if (!film.id || $('again_box').open) return;
    const { target, key } = event;
    if (key === 'Enter' && event.ctrlKey) {
        event.preventDefault();
        return keep();
    }
    if (['TEXTAREA', 'INPUT'].includes(target.tagName) && target.type !== 'checkbox') {
        if (key === 'Escape') target.blur();
        return;
    }
    if (event.ctrlKey && key === 'z') {
        event.preventDefault();
        return undo();
    }
    if (event.ctrlKey || event.altKey || event.metaKey || target.tagName === 'SELECT' || key === ' ' && ['BUTTON', 'SUMMARY'].includes(target.tagName)) return;
    const does = KEYS[key.length === 1 ? key.toLowerCase() : key];
    if (!does) return;
    event.preventDefault();
    does(event);
});

// ---- which film ----

async function open(id) {
    rememberPlace(); // of the film that was open
    const got = await ask(`/films/${id}`);
    clearTimeout(answers_timer);
    Object.assign(film, got);
    $('public_film').dataset.public = `film ${film.id}`;
    dropped = note = null;
    list.forget();
    findings.set(film);
    put($('state'), '');
    // so that a reload shows this film again, also when a newer one has come
    history.replaceState(null, '', `#${id}`);
    near_count = Math.min(120, Math.max(20, film.times.length));
    near_from = 0;
    frame = 0;
    try { frame = within(Number(sessionStorage.getItem(`at-${id}`)) || 0, 0, last()); } catch { /* from the beginning */ }
    wanted = null;
    video.src = `/films/${id}/video`;
    setSpeed($('speed').value);
    $('film').hidden = false;
    $('older').hidden = !film.older && !film.gone;
    if (film.gone) {
        put($('older'), 'This film is gone, or was made again under the same name, so it cannot be played. Your notes to it are here, and can still be sent.');
    } else if (film.older) {
        const { newer } = film.older;
        const link = newer && make('a', '', capital(newer.name));
        if (link) link.href = `#${newer.id}`;
        $('older').replaceChildren(...newer ? ['This shows an older version. The newer one is ', link, '.'] : ['This shows an older version.']);
    }
    // an earlier version of the page kept a changed note in the place of the new one
    const old = begun(placeOf(null));
    if (old?.id) {
        setBegun(placeOf(null), film.notes.some(kept => kept.id === old.id) ? null : { ...old, id: null });
        if (film.notes.some(kept => kept.id === old.id)) setBegun(placeOf(old.id), old);
    }
    openNote(film.notes.find(kept => kept.id === go_on) ?? null);
    go_on = null;
    drawBegun();
    if (marked()) goTo(note.from);
    $('which').value = id;
    document.title = film.run ? capital(film.name) : `${capital(film.name)}, a film of the bot`;
    drawRun();
    drawVersion($('version'), film.version);
    layOut();
    drawNotes();
    answers_timer = setTimeout(again, 10000);
}
video.addEventListener('error', () => { if (!film.gone) put($('trouble'), 'The browser cannot play this film.'); });
video.addEventListener('loadeddata', () => goTo(frame));

/** Words that were begun and have no field here: to other films, also those that are gone, and to notes that are gone. Without this the owner takes them for lost. */
let films_there = [];
function drawBegun() {
    const rows = strayWords(allBegun('note-'), film, dropped);
    $('begun_box').hidden = !rows.length;
    $('begun').replaceChildren(...rows.map(([key, words]) => {
        const { text, film: name, film_id, id: to_note } = words;
        const away = make('button', '', 'Delete');
        away.type = 'button';
        away.addEventListener('click', () => {
            setBegun(key, null);
            drawBegun();
        });
        const there = films_there.find(({ id }) => id === film_id);
        const mine = film_id === film.id;
        const back = mine ? button('Go on writing', () => {
            if (note.id || note.text) return put($('state'), 'Keep what stands in the field first, or delete it.');
            setBegun(placeOf(null), { ...words, id: null });
            setBegun(key, null);
            openNote(null);
            drawBegun();
        }) : there && make('a', '', 'Go on writing');
        if (back && !mine) {
            back.href = `#${film_id}`;
            back.addEventListener('click', () => { go_on = to_note ?? null; });
        }
        return make('li', '', make('p', '', text), make('div', 'foot', `${mine ? 'To a note that is gone' : `To "${there?.name ?? name}"${there ? '' : ', a film that is gone'}`}. Not kept yet.`, back, away));
    }));
}

let listed = '';
/** Puts the films in the list, unless they are there already. */
async function lookForFilms() {
    const films = await ask('/films');
    films_there = films;
    drawBegun();
    const text = JSON.stringify(films);
    if (text === listed || document.activeElement === $('which')) return films;
    listed = text;
    $('nothing').hidden = films.length > 0;
    $('which_label').hidden = !films.length;
    const option = ({ id, name, at, seconds, notes, latest, best }) => new Option([latest && 'Latest', best && 'Best so far', capital(name), `${clock(seconds).slice(0, -3)} long`,
        dayOf(at), notes && plural(notes, 'note')].filter(text => text).join(', '), id);
    const groups = [['The big run', films.filter(({ run }) => run)], ['Other films', films.filter(({ run, older }) => !run && !older)], ['Older versions', films.filter(({ older }) => older)]].filter(([, some]) => some.length);
    $('which').replaceChildren(...groups.map(([label, some]) => {
        const group = make('optgroup', '', ...some.map(option));
        group.label = label;
        return group;
    }));
    if (film.id) $('which').value = film.id;
    return films;
}

async function begin() {
    clearTimeout(begin.again);
    try {
        const films = await lookForFilms();
        put($('trouble'), '');
        const id = location.hash.slice(1);
        // what the owner has begun comes first, and then the newest
        const first = films.find(entry => entry.id === id) ?? films.find(({ unsent }) => unsent) ?? films.find(({ latest }) => latest) ?? films[0];
        if (first) await open(first.id);
        else begin.again = setTimeout(begin, 5000);
        await lookForChanged();
    } catch (error) {
        put($('trouble'), error instanceof TypeError ? 'The page has no server. Start it with: npm run wall' : error.message);
        if (!film.id) return;
        // the list names the film that is shown, so that the other one can be chosen again
        $('which').value = film.id;
        history.replaceState(null, '', `#${film.id}`);
    }
}
addEventListener('hashchange', begin);
new ResizeObserver(layOut).observe($('watch'));
addEventListener('resize', layOut);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', draw);
begin().catch(() => {});
