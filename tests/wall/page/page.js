// The page: a tile for each test that runs, and one of them big. The server says what is, and sends pictures only of what
// this page says it shows.

import { $, LOST, allBegun, begun, drawVersion, make, put, setBegun } from '/make.js';
import { Video } from '/video.js';

const runs = new Map(); // key: what the server says of it
let keys = [];
let notes = [];
let socket = null;
const video = new Video($('big_video'), () => drawBig());
let connected = false;

const tiles = new Map(); // key: {box, ...its parts}
const pictures = new Map(); // key: {url, at, old}, the newest
const nows = new Map(); // key: {doing, keys, health, food, ...}
const in_view = new Set();

const two = (n) => String(n).padStart(2, '0');
function length(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    return s < 3600 ? `${Math.floor(s / 60)}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}
function span(ms) {
    const minutes = Math.round(ms / 60000);
    if (minutes < 1) return 'less than a minute';
    if (minutes < 90) return minutes === 1 ? '1 minute' : `${minutes} minutes`;
    return `${Math.round(minutes / 60)} hours`;
}
const ago = (ms) => ms < 90000 ? `${Math.max(0, Math.round(ms / 1000))} s` : span(ms);
/** Facts one after the other, each a sentence. */
const facts = (...parts) => parts.filter(text => text).map(text => capital(text).replace(/\.$/, '')).join('. ');
const clock = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const capital = (text) => text ? text[0].toUpperCase() + text.slice(1) : '';

/** Why it runs, and whose it is. The reason first: a workspace keeps the name of its first job through many others. */
const whoText = ({ whose, why }) => capital(why ? `${why}${inWhose({ whose, why })}` : whose ?? '');
const inWhose = ({ whose, why }) => why && whose && whose !== why ? ` (${whose})` : '';

const several = () => new Set([...runs.values()].map(({ machine }) => machine)).size > 1;

function partText(part) {
    if (!part) return '';
    const about = part.about ?? (part.name && capital(part.name));
    const which = part.of > 1 ? `${part.n} of ${part.of}` : '';
    return [which, about].filter(text => text).join(': ');
}

/** How one of several ways stands against the best. */
function attemptText(part) {
    const { name, by, score, best } = part?.attempt ?? {};
    if (!name) return '';
    const stands = score === null || score === undefined ? 'no score yet' : score >= best ? `${score} points, the best so far` : `${score} points, best ${best}`;
    return `Try "${name}"${by ? ` by ${by}` : ''}: ${stands}`;
}

// ---- the wall ----

const watcher = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
        if (isIntersecting) in_view.add(target.dataset.key);
        else in_view.delete(target.dataset.key);
    }
    look();
}, { rootMargin: '50px' });

function newTile(key) {
    const box = make('button', 'tile');
    box.type = 'button';
    box.dataset.key = key;
    const tile = { box, image: make('img'), none: make('p', 'none'), time: make('span', 'mark time'), machine: make('span', 'mark'), age: make('span', 'mark'), older: make('span', 'mark', 'Older version'), doing: make('p', 'doing'),
        about: make('p', 'about'), part: make('p', 'part'), bar: make('i'), who: make('p', 'who') };
    tile.image.alt = '';
    tile.image.hidden = true;
    tile.track = make('div', 'bar', tile.bar);
    box.append(make('div', 'view', tile.image, tile.none, tile.time, make('div', 'marks', tile.machine, tile.age, tile.older), tile.doing), make('div', 'words', tile.about, tile.part, tile.track, tile.who));
    box.addEventListener('click', () => { location.hash = encodeURIComponent(key); });
    watcher.observe(box);
    tiles.set(key, tile);
    return tile;
}

const waits_since = new Map(); // since when a running test is on the page without a picture

/** Why there is no picture, in words: a tile that is only black tells the owner nothing. */
function noPicture(run) {
    if (run.state === 'ended') return 'No picture of it was kept';
    if (!run.sees) return 'This one cannot show a picture yet';
    if (!waits_since.has(run.key)) waits_since.set(run.key, Date.now());
    const waited = Date.now() - waits_since.get(run.key);
    // several games beside each other take a minute or two to open
    const opens = !run.doing || run.doing === 'The game is starting';
    if (waited > (opens ? 240000 : 20000)) return 'No picture comes from this game. The test goes on all the same';
    return opens ? 'The game is not open yet' : 'The picture comes in a moment';
}

function drawTile(key) {
    const run = runs.get(key), tile = tiles.get(key);
    const picture = pictures.get(key);
    // what the bot tries now says more than what the whole test is about
    put(tile.about, run.part?.about ?? run.about);
    tile.box.title = run.part?.about ? run.about : '';
    put(tile.doing, capital((nows.get(key)?.doing ?? run.doing ?? '').replace(/^The bot (is )?/, ''))); // there is little room
    put(tile.none, picture ? '' : noPicture(run));
    put(tile.machine, run.machine);
    tile.machine.hidden = !several();
    tile.older.hidden = !run.version?.older;
    const attempt = attemptText(run.part);
    const text = attempt || partText(run.part && { ...run.part, about: run.part.about ? '' : null });
    const wrong = run.failed ? `${run.failed} wrong` : '';
    const say = `${wrong}|${text}`;
    if (tile.said !== say) {
        tile.said = say;
        tile.part.replaceChildren(...[wrong && make('span', 'count', wrong), wrong && text ? '. ' : '', text].filter(part => part));
        tile.part.title = text;
    }
    tile.track.style.visibility = run.part?.of > 1 ? '' : 'hidden';
    tile.bar.style.width = run.part ? `${100 * (run.part.n - 1) / run.part.of}%` : '0';
    const who = `${run.whose ?? ''}|${run.why ?? ''}`;
    if (tile.who_said !== who) {
        tile.who_said = who;
        tile.who.replaceChildren(capital(run.why ?? run.whose ?? ''), make('span', 'whose', inWhose(run)));
        tile.who.title = whoText(run);
    }
    tile.box.classList.toggle('faults', run.failed > 0);
}

const SORTS = {
    started: (a, b) => b.started - a.started,
    longest: (a, b) => a.started - b.started,
    failed: (a, b) => b.failed - a.failed || b.started - a.started,
    whose: (a, b) => (a.whose ?? '').localeCompare(b.whose ?? '') || b.started - a.started,
};
const sifted = (run) => ($('tools').checked || !run.tool) && (!$('whose').value || run.whose === $('whose').value) && (!$('where').value || run.machine === $('where').value);

/** Whether there is, or will be, something to see. */
const hasPicture = ({ game, sees }) => game && !!sees;

/** Fits all tiles on the screen, as large as they can be. */
function layOut(count) {
    if (!count) return;
    const wall = $('wall');
    const width = wall.clientWidth - 32;
    const whole = innerHeight - wall.getBoundingClientRect().top - scrollY - 14;
    // what waits and what ended stays in view, as long as the tiles do not get small for it
    const fits = [whole * 0.62, whole].map(height => fitIn(width, height, count));
    const best = fits[0].size >= 300 ? fits[0] : fits[1];
    // on a small screen it scrolls rather than show tiles nobody can read
    const size = Math.floor(Math.max(best.size, Math.min(190, width)));
    const columns = best.size >= 190 ? best.columns : Math.max(1, Math.floor((width + 10) / (size + 10)));
    wall.style.gridTemplateColumns = `repeat(${columns}, ${size}px)`;
    wall.classList.toggle('tight', best.tight);
}

/** The largest tiles of which count fit: {size, columns, tight}. */
function fitIn(width, height, count) {
    let best = { size: 0, columns: 1, tight: false };
    for (const [tight, words] of [[false, 108], [true, 88]]) {
        for (let columns = 1; columns <= count; columns++) {
            const rows = Math.ceil(count / columns);
            const across = (width - 10 * (columns - 1)) / columns;
            const down = ((height - 10 * (rows - 1)) / rows - words) * 16 / 9;
            const size = Math.min(across, down, 720);
            if (size > best.size * (tight ? 1.08 : 1)) best = { size, columns, tight: size < 270 };
        }
        if (best.size >= 270) break;
    }
    return best;
}

function drawWall() {
    const running = keys.map(key => runs.get(key)).filter(run => run?.state === 'runs' && hasPicture(run) && sifted(run)).sort(SORTS[$('sort').value]);
    const shown = new Set(running.map(({ key }) => key));
    for (const [key, { box }] of tiles) {
        if (shown.has(key)) continue;
        watcher.unobserve(box);
        in_view.delete(key);
        box.remove();
        tiles.delete(key);
    }
    running.forEach(({ key }, i) => {
        const { box } = tiles.get(key) ?? newTile(key);
        if ($('wall').children[i] !== box) $('wall').insertBefore(box, $('wall').children[i] ?? null);
        drawTile(key);
        if (pictures.has(key)) showIn(tiles.get(key), pictures.get(key));
    });
    $('nothing').hidden = running.length > 0;
    const listed = [...runs.values()].some(run => run.state === 'runs' && sifted(run));
    put($('nothing'), listed ? 'None of the tests that run now can show a picture. They are in the list below.' : 'The bot plays in no test now. The next one shows up here by itself.');
    layOut(running.length);
    tick();
}

function fillSelect(select, first, values) {
    const now = [...select.options].slice(1).map(({ value }) => value);
    if (now.join('|') === values.join('|')) return;
    const { value } = select;
    select.replaceChildren(new Option(first, ''), ...values.map(name => new Option(capital(name), name)));
    select.value = values.includes(value) ? value : '';
}

const WORDS = { passed: 'Passed', failed: 'Failed', stopped: 'Stopped', scored: 'Finished', unknown: 'Ended' };

function row(run, ...inside) {
    const open = make('button', 'open', ...inside);
    open.type = 'button';
    open.addEventListener('click', () => { location.hash = encodeURIComponent(run.key); });
    return make('li', run.how ?? '', open);
}

function drawBelow() {
    const all = keys.map(key => runs.get(key)).filter(run => run && sifted(run));
    const now = Date.now();
    const quiet = all.filter(run => run.state === 'runs' && !hasPicture(run));
    $('quiet_box').hidden = !quiet.length;
    $('quiet').replaceChildren(...quiet.map(run => row(run, make('b', '', run.part?.about ?? run.about), make('p', '', facts(whoText(run), `runs for ${span(now - run.started)}`, several() && run.machine)))));
    const waiting = all.filter(({ state }) => state === 'waits').sort((a, b) => a.machine.localeCompare(b.machine) || a.place - b.place);
    put($('waiting_count'), waiting.length ? String(waiting.length) : '');
    $('waiting').replaceChildren(...waiting.map(run => make('li', '', make('b', '', run.about), make('p', '', facts(
        whoText(run), `waits ${span(now - run.queued)}`, run.alone && 'needs the computer for itself', run.first && 'goes before the others',
        run.last && 'only when nothing else waits', several() && run.machine)))));
    if (!waiting.length) $('waiting').append(make('li', 'empty', 'Nobody waits.'));
    const ended = all.filter(({ state }) => state === 'ended').sort((a, b) => b.ended - a.ended);
    $('ended').replaceChildren(...ended.map(run => row(run, make('span', 'how', WORDS[run.how]), ' ', make('b', '', run.about), make('p', '', run.reason),
        make('p', '', facts(whoText(run), run.started && `took ${length(run.ended - run.started)}`, `${span(now - run.ended)} ago`, several() && run.machine)))));
    if (!ended.length) $('ended').append(make('li', 'empty', 'No test has ended yet.'));
    const count = (state) => [...runs.values()].filter(run => run.state === state && ($('tools').checked || !run.tool)).length;
    const tools = [...runs.values()].filter(({ tool, state }) => tool && state === 'runs').length;
    put($('tools_count'), tools ? ` (${tools} now)` : '');
    const [run_now, wait] = [count('runs'), count('waits')];
    put($('summary'), `${run_now === 1 ? '1 test runs' : `${run_now || 'No'} tests run`}${wait ? `, ${wait} ${wait === 1 ? 'waits' : 'wait'}` : ''}`);
    fillSelect($('whose'), 'all agents', [...new Set([...runs.values()].map(({ whose }) => whose).filter(name => name))].sort());
    fillSelect($('where'), 'all computers', [...new Set([...runs.values()].map(({ machine }) => machine))].sort());
    $('where_label').hidden = !several();
}

const STATES = { kept: 'Kept, and not sent yet', sending: 'Being sent', sent: 'Sent to mindcraft+. No answer yet', failed: 'Not sent' };

const plain = (text, does) => {
    const made = make('button', 'act', text);
    made.type = 'button';
    made.addEventListener('click', does);
    return made;
};

/** What was begun to other tests than the one that is open, also when they are gone from the page. */
function begunRows() {
    return allBegun('live-').filter(([key, { text }]) => key !== `live-${big.key}` && !on_way.has(key.slice(5)) && text?.trim()).map(([key, { text, at, typed_at, note }]) => {
        const test = key.slice(5);
        const { about } = testOf(test);
        const row = make('div', '', make('b', '', text), make('p', '', `${about ? `${about}. ` : ''}You began this and did not send it`), not_sent.has(test) ? make('p', 'bad', `It could not be sent: ${not_sent.get(test)}`) : null,
            runs.has(test) ? plain('Go on writing', () => { location.hash = encodeURIComponent(test); }) : null, ' ',
            plain('Send', () => { deliver(test, text, typed_at ?? at, note).catch(() => { /* it stands in the list */ }); }), ' ',
            plain('Delete', () => { setBegun(key, null); not_sent.delete(test); drawNotes(); }));
        return make('li', '', row);
    });
}

function drawNotes() {
    const rows = begunRows();
    $('said').replaceChildren(...rows, ...notes.map(note => {
        const words = make('div', '', make('b', '', note.text || 'This looks wrong'), make('p', '', `${note.test.about}${note.test.part ? `. ${partText(note.test.part)}` : ''}. ${new Date(note.at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}`));
        if (note.answers.length) for (const { text } of note.answers) words.append(make('blockquote', '', text));
        else words.append(make('p', note.state === 'failed' ? 'bad' : '', `${STATES[note.state]}${note.problem ? `: ${note.problem}` : ''}`));
        // those to a film are sent from there, where they can still be changed
        if (['kept', 'failed'].includes(note.state) && !note.film) words.append(plain('Send', () => { say({ id: note.id }).catch(error => put($('trouble'), wrongWords(error))); }));
        const picture = note.picture ? make('img') : null;
        if (picture) {
            picture.src = `/kept/${encodeURIComponent(note.id)}`;
            picture.alt = 'The moment you marked';
            picture.loading = 'lazy';
        }
        return make('li', '', picture, words);
    }));
    if (!notes.length && !rows.length) $('said').append(make('li', 'empty', 'Open a test and tell what looks wrong. The answers come here.'));
}

/** What goes with the time. */
function tick() {
    const now = Date.now();
    for (const [key, tile] of tiles) {
        const picture = pictures.get(key);
        put(tile.time, length(now - runs.get(key).started));
        put(tile.age, picture?.old ? `Picture of ${ago(now - picture.at)} ago` : '');
        tile.age.hidden = !picture?.old;
        if (!picture) put(tile.none, noPicture(runs.get(key)));
    }
    drawBig();
}

function showIn(tile, { url }) {
    if (tile.image.src === url) return;
    tile.image.src = url;
    tile.image.hidden = false;
    put(tile.none, '');
}

// ---- one test, big ----

const big = { key: null, moments: [], at: null, more: null, note: null, typed_at: null, strip: '' };

function openBig(key) {
    if (big.key === key) return;
    if (!key) {
        big.key = null;
        if ($('big').open) $('big').close();
        drawNotes();
        return look();
    }
    const words = begun(`live-${key}`);
    Object.assign(big, { key, moments: [], at: null, more: null, note: words?.note ?? null, typed_at: words?.typed_at ?? null, strip: '', test: null });
    $('note_text').value = words?.text ?? '';
    put($('note_state'), on_way.has(key) ? 'Being sent' : words?.text ? 'You began this and did not send it.' : '');
    // a test that is gone from the list has nothing else to show, and what stood here was about another one
    const { about, whose, machine } = testOf(key);
    put($('big_about'), about ?? '');
    put($('big_who'), facts(whose, machine && `on ${machine}`));
    put($('big_doing'), '');
    $('big_picture').hidden = true;
    for (const id of ['past', 'big_part_box', 'body_box']) $(id).hidden = true;
    drawNotes();
    $('strip').replaceChildren();
    if (!$('big').open) $('big').showModal();
    $('big').scrollTop = 0;
    look();
    drawBig();
}

function timeText(moment) {
    return `${clock(moment.at)}, ${ago(Date.now() - moment.at)} ago`;
}

const KEYS = [['W'], ['A'], ['S'], ['D'], ['Shift'], ['Ctrl'], ['Space', 'wide'], ['Left button', 'wide'], ['Right button', 'wide']];

function drawKeys(held) {
    const others = held.filter(key => !KEYS.some(([name]) => name === key));
    const rows = [...KEYS, ...others.map(name => [name, 'wide'])];
    const text = JSON.stringify([rows, held]);
    if (big.keys_drawn === text) return;
    big.keys_drawn = text;
    $('keys').replaceChildren(...rows.map(([name, wide]) => make('kbd', `${wide ?? ''}${held.includes(name) ? ' down' : ''}`, name)));
}

function gauge(name, value) {
    $(name).parentElement.hidden = value === null || value === undefined;
    put($(name), `${Math.round(value * 10) / 10} of 20`);
    $(`${name}_bar`).style.width = `${5 * (value ?? 0)}%`;
}

const SPEAKERS = { bot: 'Bot', owner: 'Owner in the test', report: 'What came of it' };

function drawBig() {
    const run = runs.get(big.key);
    if (!big.key) return;
    if (!run) {
        $('send').disabled = on_way.has(big.key);
        if (connected && keys.length) put($('big_doing'), 'This test is gone from the list.');
        return;
    }
    big.test = testOf(big.key);
    $('send').disabled = on_way.has(big.key);
    const past = big.at !== null ? big.moments.find(({ at }) => at === big.at) : null;
    const shown = past ?? nows.get(big.key);
    const live = pictures.get(big.key);
    put($('big_about'), run.about);
    const time = run.state === 'ended' ? `${WORDS[run.how]}. ${run.reason}` : run.started ? `runs for ${length(Date.now() - run.started)}` : 'waits for its turn';
    put($('big_who'), facts(whoText(run), `on ${run.machine}`, time));
    drawVersion($('big_version'), run.version);
    const newest = big.moments.at(-1);
    const from_past = past ?? (run.state === 'ended' ? newest : null);
    const url = from_past ? `/moment/${big.key.split('/').map(encodeURIComponent).join('/')}/${from_past.at}` : live?.url;
    const image = $('big_picture');
    // the video is on top while it comes and the owner has not gone back
    const moves = video.shows && !from_past;
    $('big_video').hidden = !moves;
    image.hidden = !url || moves;
    if (url && image.getAttribute('src') !== url) image.src = url;
    put($('big_no_picture'), url || moves ? '' : noPicture(run));
    put($('big_doing'), (shown?.doing ?? run.doing ?? (run.state === 'ended' ? newest?.doing : '')) || '');

    $('past').hidden = !big.moments.length;
    $('time').max = Math.max(0, big.moments.length - 1);
    if (!past) $('time').value = $('time').max;
    put($('time_text'), from_past ? timeText(from_past) : live?.old && !moves ? `Picture of ${clock(live.at)}` : 'Now');
    $('live').hidden = !past || run.state === 'ended';
    drawStrip();

    const part = past?.part ?? run.part;
    $('big_part_box').hidden = !part;
    if (part) {
        put($('big_part_n'), part.of > 1 ? `Part ${part.n} of ${part.of}` : 'What it is about');
        put($('big_part'), [part.about ?? capital(part.name ?? ''), attemptText(part)].filter(text => text).join('. '));
        $('big_bar').style.width = `${100 * (run.state === 'ended' ? part.n : part.n - 1) / (part.of || 1)}%`;
    }
    $('body_box').hidden = !(shown ?? from_past)?.keys;
    drawKeys((shown ?? from_past)?.keys ?? []);
    gauge('health', (shown ?? from_past)?.health);
    gauge('food', (shown ?? from_past)?.food);
    drawMore(run);
}

function drawMore(run) {
    const { more } = big;
    if (!more || big.more_drawn === more) return;
    big.more_drawn = more;
    $('messages_box').hidden = !more.messages.length;
    $('messages').replaceChildren(...[...more.messages].reverse().map(({ at, who, text }) => make('li', '', make('span', 'from', `${clock(at)} ${SPEAKERS[who] ?? who}: `), text)));
    const checks = [...more.checks].reverse();
    put($('checks_count'), checks.length ? `${run.passed} good${run.failed ? `, ${run.failed} wrong` : ''}` : 'none yet');
    // what went wrong first
    checks.sort((a, b) => a.ok - b.ok);
    $('checks').replaceChildren(...checks.map(({ what, ok, detail }) => make('li', '', make('span', ok ? 'good' : 'bad', ok ? 'Good: ' : 'Wrong: '), what, detail ? make('p', '', detail) : null)));
    put($('command'), more.command);
    put($('lines'), more.lines.join('\n'));
}

/** A few pictures from all of the time that is kept, to find a moment by. */
function drawStrip() {
    const count = Math.min(10, big.moments.length);
    const chosen = Array.from({ length: count }, (_, i) => big.moments[Math.round(i * (big.moments.length - 1) / Math.max(1, count - 1))]);
    // not anew each second
    const text = big.moments.length < 20 ? String(big.moments.length) : String(Math.floor(big.moments.at(-1)?.at / 10000));
    if (big.strip === text) return;
    big.strip = text;
    $('strip').replaceChildren(...chosen.map(({ at }) => {
        const button = make('button');
        const image = make('img');
        image.src = `/moment/${big.key.split('/').map(encodeURIComponent).join('/')}/${at}`;
        image.alt = clock(at);
        button.type = 'button';
        button.title = clock(at);
        button.append(image);
        button.addEventListener('click', () => goTo(at));
        return button;
    }));
}

function goTo(at) {
    big.at = at;
    if (at !== null) $('time').value = big.moments.findIndex(moment => moment.at === at);
    drawBig();
}

$('time').addEventListener('input', () => {
    const i = Number($('time').value);
    const last = i >= big.moments.length - 1;
    goTo(last && runs.get(big.key)?.state === 'runs' ? null : big.moments[i]?.at ?? null);
});
$('live').addEventListener('click', () => goTo(null));
$('big_close').addEventListener('click', () => { location.hash = ''; });
// Esc leaves the text first, as on the page with films
$('big').addEventListener('cancel', event => {
    if (document.activeElement !== $('note_text')) return;
    event.preventDefault();
    $('note_text').blur();
});
$('big').addEventListener('close', () => { if (big.key) location.hash = ''; });

// ---- feedback ----

const wrongWords = (error) => error instanceof TypeError ? LOST : error.message;

// tests to which words are on their way now, and what went wrong with the others
const on_way = new Set();
const not_sent = new Map();

/** Which test it is, also when it has left the list since: as it was when it was open, or when the words were begun. */
function testOf(key) {
    const { about, whose, session, machine, why } = runs.get(key) ?? (big.key === key ? big.test : null) ?? begun(`live-${key}`) ?? {};
    return { about, whose, session, machine, why };
}

/** Every word goes to the browser's storage as it is written: Esc, Close and a reload must not cost one. */
function remember() {
    const text = $('note_text').value;
    setBegun(`live-${big.key}`, text.trim() ? { text, note: big.note, typed_at: big.typed_at, ...testOf(big.key), at: Date.now() } : null);
}

async function say(what) {
    const answer = await fetch('/feedback', { method: 'POST', body: JSON.stringify(what) });
    if (!answer.ok) throw new Error(await answer.text());
    return answer.json();
}

/** Sends what was written to a test, from the open test or from the list. Only what was sent goes: the owner may write on meanwhile. */
async function deliver(key, written, at, id) {
    if (on_way.has(key)) throw new Error('It is being sent already.');
    const test = testOf(key);
    on_way.add(key);
    not_sent.delete(key);
    drawNotes();
    try {
        const kept = await say({ key, at, text: written.trim(), id, ...test });
        const words = begun(`live-${key}`);
        if (words) setBegun(`live-${key}`, words.text === written ? null : { ...words, note: null });
        if (big.key === key) {
            big.note = null;
            const more = $('note_text').value !== written && $('note_text').value.trim() ? ' What you wrote since then is not sent yet.' : '';
            if (!more) {
                $('note_text').value = '';
                big.typed_at = null;
            }
            put($('note_state'), kept.state === 'sent' ? `Sent to mindcraft+. The answer comes under "What you said".${more}` : `It is kept, but was not sent: ${kept.problem}. You can send it again under "What you said".`);
        }
    } catch (error) {
        not_sent.set(key, wrongWords(error));
        if (big.key === key) put($('note_state'), `It could not be sent: ${wrongWords(error)}`);
        throw error;
    } finally {
        on_way.delete(key);
        if (big.key === key) $('send').disabled = false;
        drawNotes();
    }
}

/** The moment the owner sees now. */
const seenAt = () => big.at ?? (video.shows ? Math.round(video.at) : null) ?? pictures.get(big.key)?.at ?? big.moments.at(-1)?.at ?? Date.now();

/** The video stands still at this picture: it is kept as sharp as it is, since the moments kept by themselves are a second apart. */
async function keepSeen() {
    const { key } = big;
    const seen = big.at === null && await video.take();
    if (!seen) return;
    const jpeg = await new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.readAsDataURL(seen.body);
    });
    const answer = await fetch(`/moment/${key.split('/').map(encodeURIComponent).join('/')}/${seen.at}`, { method: 'POST', body: JSON.stringify({ jpeg }) }).catch(() => null);
    if (!answer?.ok || big.key !== key) return;
    const moment = await answer.json();
    big.moments = [...big.moments.filter(({ at }) => at !== moment.at), moment].sort((a, b) => a.at - b.at);
}

function hold(at) {
    if (big.moments.length) goTo(big.moments.reduce((best, moment) => Math.abs(moment.at - at) < Math.abs(best.at - at) ? moment : best).at);
}

$('wrong').addEventListener('click', async () => {
    const { key } = big;
    const at = seenAt();
    await keepSeen();
    hold(at);
    $('wrong').disabled = true;
    try {
        const { id } = await say({ key, at, text: $('note_text').value, send: false, ...testOf(key) });
        const words = begun(`live-${key}`);
        if (words) setBegun(`live-${key}`, { ...words, note: id });
        if (big.key !== key) return;
        big.note = id;
        put($('note_state'), `The moment of ${clock(at)} is kept. Say what is wrong, or send it as it is.`);
        $('note_text').focus();
    } catch (error) {
        if (big.key === key) put($('note_state'), `It could not be kept: ${wrongWords(error)}`);
    } finally {
        $('wrong').disabled = false;
    }
});

// who begins to write means what is on the screen then, not when they are done
$('note_text').addEventListener('input', () => {
    if (!$('note_text').value) big.typed_at = null;
    else if (!big.typed_at) {
        big.typed_at = seenAt();
        keepSeen().catch(() => {}); // else the note has the picture of the nearest second
    }
    remember();
});

$('note').addEventListener('submit', event => {
    event.preventDefault();
    const { key } = big;
    const written = $('note_text').value;
    if (on_way.has(key)) return;
    if (!written.trim() && !big.note) {
        put($('note_state'), 'Write something first, or press "This looks wrong".');
        return;
    }
    $('send').disabled = true;
    put($('note_state'), 'Being sent');
    deliver(key, written, big.typed_at ?? seenAt(), big.note).catch(() => { /* it is said beside the button */ });
});

// ---- the server ----

/** Tells the server what is on the screen: only of that does it want pictures. */
function look() {
    // only for the one that is opened, and only while it is seen
    video.open(!document.hidden && runs.get(big.key)?.video ? big.key : null);
    clearTimeout(look.timer);
    look.timer = setTimeout(() => {
        if (socket?.readyState !== WebSocket.OPEN) return;
        const wanted = {};
        const sharp = Math.min(devicePixelRatio, 2);
        if (!document.hidden) {
            if (big.key) wanted[big.key] = Math.min(1280, Math.ceil(($('big_picture').parentElement.clientWidth || 960) * sharp / 160) * 160);
            else for (const key of in_view) if (tiles.has(key)) wanted[key] = Math.min(640, Math.ceil(tiles.get(key).box.clientWidth * sharp / 160) * 160);
        }
        const text = JSON.stringify({ look: { tiles: wanted, big: document.hidden ? null : big.key } });
        if (look.said === text) return;
        look.said = text;
        socket.send(text);
    }, 50);
}

function gotPicture(data) {
    const size = new DataView(data).getUint32(0);
    const { key, at, old, kept } = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, size)));
    const before = pictures.get(key);
    const picture = { url: URL.createObjectURL(new Blob([new Uint8Array(data, 4 + size)], { type: 'image/jpeg' })), at, old };
    pictures.set(key, picture);
    if (before) setTimeout(() => URL.revokeObjectURL(before.url), 2000);
    if (key === big.key) {
        if (kept && kept.at > (big.moments.at(-1)?.at ?? 0)) big.moments.push(kept);
        drawBig();
    }
    if (tiles.has(key)) showIn(tiles.get(key), picture);
}

function got(message) {
    if (message.keys) {
        for (const run of message.runs) runs.set(run.key, run);
        keys = message.keys;
        const there = new Set(keys);
        for (const key of [...runs.keys()]) {
            if (there.has(key)) continue;
            runs.delete(key);
            waits_since.delete(key);
        }
        for (const [key, { url }] of pictures) {
            if (there.has(key) && (runs.get(key).state === 'runs' || key === big.key)) continue;
            URL.revokeObjectURL(url);
            pictures.delete(key);
            nows.delete(key);
        }
        put($('trouble'), message.problems.map(({ label, problem }) => `${capital(label)} ${problem}`).join('. '));
        drawBelow();
        drawWall();
        if (big.key) look(); // it may have begun or ended
    }
    // the hands go with the picture, which shows later than it comes
    if (message.now && !message.late && message.now.key === big.key && video.shows) setTimeout(() => got({ now: message.now, late: true }), Math.max(0, Math.round(video.delay)));
    else if (message.now) {
        nows.set(message.now.key, message.now);
        if (tiles.has(message.now.key)) drawTile(message.now.key);
        if (message.now.key === big.key) drawBig();
    }
    if (message.big?.key === big.key) {
        big.more = message.big;
        drawBig();
    }
    if (message.history?.key === big.key) {
        big.moments = message.history.moments;
        drawBig();
    }
    if (message.feedback) {
        notes = message.feedback;
        drawNotes();
    }
}

function connect() {
    socket = new WebSocket(`ws://${location.host}/live`);
    socket.binaryType = 'arraybuffer';
    socket.addEventListener('open', () => {
        connected = true;
        look.said = null;
        put($('trouble'), '');
        look();
    });
    socket.addEventListener('message', ({ data }) => { if (typeof data === 'string') got(JSON.parse(data)); else gotPicture(data); });
    socket.addEventListener('close', () => {
        connected = false;
        put($('trouble'), 'The page has lost its server. Start it again with: npm run wall');
        setTimeout(connect, 2000);
    });
}

const fromHash = () => openBig(decodeURIComponent(location.hash.slice(1)) || null);
addEventListener('hashchange', fromHash);
addEventListener('resize', () => { layOut(tiles.size); look(); });
document.addEventListener('visibilitychange', look);
try { $('tools').checked = localStorage.getItem('tools') === '1'; } catch { /* asked for anew each time */ }
$('tools').addEventListener('change', () => { try { localStorage.setItem('tools', $('tools').checked ? '1' : '0'); } catch { /* as above */ } });
for (const id of ['whose', 'where', 'sort', 'tools']) {
    $(id).addEventListener('change', () => { drawBelow(); drawWall(); });
}
setInterval(tick, 1000);
drawNotes();
connect();
fromHash();
