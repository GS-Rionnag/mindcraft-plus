// The page for everyone. It only asks for what is there, and writes every word as text.

const $ = (id) => document.getElementById(id);
const NOW_MS = 1000, SLOW_MS = 12000, PAGE_MS = 30000;
const FIRST_ASKS = 4;
const HAND = [['W'], ['A'], ['S'], ['D'], ['Shift'], ['Ctrl'], ['Space', 'wide'], ['Left button', 'wide'], ['Right button', 'wide']];
const calm = matchMedia('(prefers-reduced-motion: reduce)');

let page = { films: [], asks: [], wishes: { there: [], checked: [], built: [] } };
let now = { runs: [], more: 0, reached: false, live: false };
let drawn = ''; // the page as it was drawn last
let all_asks = false;
let live_seen = true; // whether the live tests are on the screen

function make(tag, name = '', ...inside) {
    const element = document.createElement(tag);
    if (name) element.className = name;
    element.append(...inside.filter(part => part !== null && part !== undefined && part !== ''));
    return element;
}
/** Writes only what is different, so that nothing flickers. */
const put = (element, text) => { if (element.textContent !== (text ?? '')) element.textContent = text ?? ''; };
function button(name, text, does) {
    const element = make('button', name, text);
    element.type = 'button';
    element.addEventListener('click', does);
    return element;
}
const film_of = (id) => `/film/${id}.mp4`;
const picture_of = (id) => `/picture/${id}.jpg`;
const length = (s) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
const lasts = (s) => s < 90 ? `${s} seconds` : `${Math.round(s / 60)} minutes`;
const capital = (text) => text ? text[0].toUpperCase() + text.slice(1) : '';
const dayWords = (day) => new Date(`${day}T12:00`).toLocaleDateString([], { day: 'numeric', month: 'long' });
const titleOf = (film) => capital(film.name) || 'A film';

/** A picture that is asked for again when the page had too much to do. */
function pictureIn(name, id, words = '') {
    const image = make('img', name);
    image.alt = words;
    image.loading = 'lazy';
    let tries = 0;
    image.addEventListener('error', () => { if (tries++ < 5) setTimeout(() => { image.src = picture_of(id); }, 3000 * tries + Math.random() * 5000); });
    image.src = picture_of(id);
    return image;
}

async function get(where) {
    const answer = await fetch(where, { signal: AbortSignal.timeout(15000) });
    if (!answer.ok) throw new Error(answer.status === 503 ? await answer.text() || 'Many people are watching, try again in a minute.' : 'The page cannot be reached. It tries again by itself.');
    return answer.json();
}

// ---- live ----

const tiles = new Map(); // id: its elements
let game = null; // the id of the one that is open

function tileOf(id) {
    if (tiles.has(id)) return tiles.get(id);
    const tile = { image: make('img'), wait: make('span', 'wait', 'The picture comes in a moment'), doing: make('span', 'doing'), about: make('b'), part: make('small') };
    tile.image.alt = '';
    tile.image.hidden = true;
    tile.box = button('tile', '', () => { location.hash = `live-${id}`; });
    tile.box.append(make('span', 'view', tile.image, tile.wait, tile.doing), make('span', 'words', tile.about, tile.part));
    tiles.set(id, tile);
    return tile;
}

/** Shows a picture once it is there, so that the one before stays until then. */
function show(image, name, then = () => {}) {
    if (!name || image.dataset.name === name || image.dataset.next) return;
    image.dataset.next = name;
    const fresh = new Image();
    fresh.addEventListener('load', () => {
        delete image.dataset.next;
        image.dataset.name = name;
        image.src = fresh.src;
        image.hidden = false;
        then();
    });
    fresh.addEventListener('error', () => { delete image.dataset.next; });
    fresh.src = `/live/${name}.jpg`;
}

const partOf = ({ part }) => part ? `${part.of > 1 ? `Part ${part.n} of ${part.of}${part.about ? ': ' : ''}` : ''}${part.about ?? ''}` : '';

function drawNow() {
    const { runs, more } = now;
    put($('live_count'), runs.length ? String(runs.length) : '');
    put($('to_live'), runs.length ? `Live now (${runs.length})` : 'Live now');
    const ids = new Set(runs.map(({ id }) => id));
    for (const [id, { box }] of tiles) if (!ids.has(id)) { box.remove(); tiles.delete(id); }
    runs.forEach((run, i) => {
        const tile = tileOf(run.id);
        if ($('tiles').children[i] !== tile.box) $('tiles').insertBefore(tile.box, $('tiles').children[i] ?? null);
        put(tile.about, run.about);
        put(tile.part, partOf(run));
        put(tile.doing, run.doing);
        if (!game) show(tile.image, run.picture, () => { tile.wait.hidden = true; });
    });
    const quiet = more > 0 ? `${more} ${runs.length ? 'more ' : ''}${more === 1 ? 'test plays' : 'tests play'} without a picture.` : '';
    $('more').hidden = !runs.length || !quiet;
    put($('more'), quiet);
    $('live_none').hidden = !!runs.length;
    put($('live_none'), !now.reached ? 'Looking for tests.' : !now.live ? 'The running tests are not shown at the moment. Here are the last films.' : `${quiet || 'The bot plays in no test at the moment.'} The next one you can watch shows up here by itself. Until then, here are the last films.`);
    if (game) drawGame();
}

function drawGame() {
    const run = now.runs.find(({ id }) => id === game);
    if (!run) {
        put($('game_doing'), 'This test is over.');
        for (const key of $('keys').children) key.classList.remove('down');
        return;
    }
    put($('game_about'), run.about);
    put($('game_part'), partOf(run));
    put($('game_doing'), run.doing);
    put($('game_time'), run.seconds === null ? '' : `Has run for ${lasts(run.seconds)}`);
    show($('game_picture'), run.picture, () => put($('game_none'), ''));
    $('hands').hidden = !run.hands;
    $('gauges').hidden = run.health === null && run.food === null;
    const more = run.keys.filter(key => !HAND.some(([name]) => name === key));
    $('keys').replaceChildren(...[...HAND, ...more.map(key => [key])].map(([key, wide = '']) => make('kbd', `${wide} ${run.keys.includes(key) ? 'down' : ''}`, key)));
    for (const name of ['health', 'food']) {
        put($(name), run[name] === null ? 'not known' : String(Math.round(run[name])));
        $(`${name}_bar`).value = run[name] ?? 0;
    }
}

// ---- films ----

function filmCard(film) {
    const image = pictureIn(film.width / film.height > 2 ? 'whole' : '', film.poster);
    const facts = [film.older ? 'An earlier version of the bot' : film.best ? 'The best run so far' : dayWords(film.day), film.notes.length ? `${film.notes.length} ${film.notes.length === 1 ? 'note' : 'notes'}` : ''].filter(text => text);
    const box = button('tile', '', () => { location.hash = `film-${film.id}`; });
    box.append(make('span', 'view', image, make('span', 'long', length(film.seconds))), make('span', 'words', make('b', '', titleOf(film)), make('small', '', facts.join(', '))));
    return box;
}

function drawFirst() {
    // the big run, or else the newest that does not show an earlier version
    const film = page.films.find(({ big, best }) => big && best) ?? page.films.find(({ big }) => big) ?? page.films.find(({ older }) => !older) ?? page.films[0];
    $('first').hidden = !film;
    if (!film || $('first').dataset.film === film.id) return;
    $('first').dataset.film = film.id;
    $('top').classList.toggle('wide', film.width / film.height > 2);
    $('first_video').width = film.width; // so that nothing moves when it comes
    $('first_video').height = film.height;
    $('first_video').poster = picture_of(film.poster);
    $('first_video').src = film_of(film.id);
    put($('first_words'), film.big ? `${/^the big run/i.test(titleOf(film)) ? '' : 'The big run: '}${titleOf(film)}, ${length(film.seconds)}` : `The newest film: ${titleOf(film)}, ${length(film.seconds)}`);
}

const video = $('video');
let film = null; // the one that is open
let stretch = null; // {from, to}, which is repeated
let step_to = null; // the frame that is on its way to the screen
let skip_timer = null;

const countOf = (one) => one.step ? Math.round(one.seconds / one.step) : one.times.length;
const timeOf = (frame) => film.step ? frame * film.step : film.times[frame];
function frameAt(s) {
    if (film.step) return Math.min(countOf(film) - 1, Math.max(0, Math.floor(s / film.step + 1e-3)));
    const after = film.times.findIndex(at => at > s + 1e-4);
    return Math.max(0, (after < 0 ? film.times.length : after) - 1);
}
/** To the middle of a frame, since its edge can show the one before. */
function goTo(frame) {
    const to = Math.min(countOf(film) - 1, Math.max(0, frame));
    step_to = to;
    video.currentTime = (timeOf(to) + (to + 1 < countOf(film) ? timeOf(to + 1) : film.seconds)) / 2;
    drawTime();
}
const frameNow = () => step_to ?? frameAt(video.currentTime);

function openFilm(id, note = null) {
    film = page.films.find(one => one.id === id) ?? null;
    if (!film) return;
    stretch = null;
    step_to = null;
    $('stage').style.aspectRatio = `${film.width} / ${film.height}`;
    video.poster = picture_of(film.poster);
    video.src = film_of(film.id);
    video.playbackRate = video.defaultPlaybackRate = Number($('speed').value);
    put($('film_name'), titleOf(film));
    put($('film_summary'), [film.older ? 'This shows an earlier version of the bot' : '', film.summary, ...film.notices].filter(text => text).map(text => text.replace(/\.$/, '')).join('. '));
    $('time').max = countOf(film) - 1;
    $('notes_box').hidden = !film.notes.length;
    $('no_notes').hidden = !!film.notes.length;
    $('notes').replaceChildren(...film.notes.map(entry => {
        const where = entry.from === entry.to ? `At ${length(timeOf(entry.from))}` : `${length(timeOf(entry.from))} to ${length(timeOf(entry.to))}`;
        return make('li', '', button('link', where, () => showNote(entry)), make('p', '', entry.text),
            entry.ask ? make('div', 'links', button('link', 'What came of it', () => { location.hash = `ask-${entry.ask}`; })) : null);
    }));
    $('chapters').replaceChildren(...film.chapters.map(chapter => {
        const facts = [chapter.result, chapter.against].filter(text => text).join(', ');
        const box = button('', '', () => { stretch = null; goTo(chapter.from); video.play().catch(() => {}); });
        box.append(make('b', '', chapter.title ?? 'A chapter'), make('small', '', facts));
        return make('li', '', box);
    }));
    open($('player'));
    drawMarks();
    if (note) showNote(note);
    else video.play().catch(() => {});
}

/** One frame is shown still. A stretch is played again and again. */
function showNote(entry) {
    stretch = entry.to > entry.from ? entry : null;
    goTo(entry.from);
    [...$('notes').children].forEach((item, i) => item.classList.toggle('on', film.notes[i] === entry));
    if (stretch) video.play().catch(() => {});
    else video.pause();
}

function drawMarks() {
    const canvas = $('marks');
    const [width, height] = [canvas.clientWidth, canvas.clientHeight].map(size => Math.round(size * devicePixelRatio));
    if (!film || !width) return;
    Object.assign(canvas, { width, height });
    const draw = canvas.getContext('2d');
    const colour = (name) => { draw.fillStyle = getComputedStyle(canvas).getPropertyValue(name); };
    // the knob of the line above does not go to the very ends
    const edge = 8 * devicePixelRatio, x = (frame) => edge + frame / countOf(film) * (width - 2 * edge);
    canvas.style.color = 'var(--mark)';
    draw.fillStyle = getComputedStyle(canvas).color;
    for (const { from, to } of film.notes) draw.fillRect(x(from), 0, Math.max(3 * devicePixelRatio, x(to + 1) - x(from)), height);
}

function drawTime() {
    if (!film) return;
    const frame = frameNow();
    $('time').value = frame;
    put($('clock'), `${length(Math.floor(timeOf(frame)))} of ${length(film.seconds)}, frame ${frame + 1}`);
    put($('play'), video.paused ? 'Play' : 'Stop');
    [...$('chapters').children].forEach((item, i) => item.firstChild.classList.toggle('on', frame >= film.chapters[i].from && frame <= film.chapters[i].to));
}

function followFilm() {
    if (!$('player').open) return;
    if (film && !video.paused && !video.seeking) {
        const frame = frameAt(video.currentTime);
        // where it only thinks there is nothing to see
        const pause = !stretch && film.pauses.find(({ from, to }) => frame >= from && frame < to - 2);
        if (stretch && (frame > stretch.to || frame < stretch.from - 1)) goTo(stretch.from);
        else if (pause) {
            goTo(pause.to);
            put($('skipped'), capital(pause.text));
            $('skipped').hidden = false;
            clearTimeout(skip_timer);
            skip_timer = setTimeout(() => { $('skipped').hidden = true; }, 2200);
        }
        drawTime();
    }
    requestAnimationFrame(followFilm);
}

const toggle = () => { if (video.paused) video.play().catch(() => {}); else video.pause(); };
function stepBy(frames) {
    video.pause();
    goTo(frameNow() + frames);
}
video.addEventListener('seeked', () => { if (step_to !== null && frameAt(video.currentTime) === step_to) step_to = null; drawTime(); });
for (const event of ['play', 'pause', 'ended']) video.addEventListener(event, drawTime);
$('play').addEventListener('click', toggle);
$('back').addEventListener('click', () => stepBy(-1));
$('next').addEventListener('click', () => stepBy(1));
$('speed').addEventListener('change', () => { video.playbackRate = Number($('speed').value); });
$('time').addEventListener('input', () => { stretch = null; goTo(Number($('time').value)); });
$('player').addEventListener('keydown', event => {
    if (event.target.matches('select, input, textarea') || event.ctrlKey || event.metaKey || event.altKey) return;
    const does = { ArrowLeft: () => stepBy(event.shiftKey ? -20 : -1), ArrowRight: () => stepBy(event.shiftKey ? 20 : 1), ' ': event.target.matches('button') ? null : toggle }[event.key];
    if (!does) return;
    event.preventDefault();
    does();
});
addEventListener('resize', drawMarks);

// ---- what was asked ----

/** Two pieces of film side by side, which begin again together. */
const PLACES = { other: 'Now, at the same place. It did something else there', start: 'Now, from the start of this part' };

function pairOf({ before, now: after, place }) {
    const both = [['Before', before], [PLACES[place] ?? 'Now', after]].map(([words, { film: id, from_s, to_s }]) => {
        const player = make('video');
        Object.assign(player, { muted: true, playsInline: true, preload: 'metadata', src: `${film_of(id)}#t=${from_s}` });
        return { words, player, from_s, to_s };
    });
    const again = () => {
        for (const { player, from_s } of both) {
            player.currentTime = from_s;
            player.play().catch(() => {});
        }
    };
    for (const { player, to_s } of both) player.addEventListener('timeupdate', () => {
        if (player.currentTime >= to_s) player.pause();
        if (both.every(one => one.player.paused || one.player.ended)) again();
    });
    const box = make('div', 'pair', ...both.map(({ words, player }) => make('figure', '', make('figcaption', '', words), player)));
    new IntersectionObserver(([{ isIntersecting }]) => {
        if (isIntersecting && !calm.matches) again();
        else both.forEach(({ player }) => player.pause());
    }, { threshold: 0.4 }).observe(box);
    box.addEventListener('click', again);
    return box;
}

/** Long words are folded until somebody wants to read them. */
function foldable(element, text) {
    if (text.length < 700) return [element];
    element.classList.add('folded');
    const more = button('link', 'Read all of it', () => {
        element.classList.remove('folded');
        more.remove();
    });
    return [element, more];
}

function askItem(ask) {
    const { id, about, quotes, answers, picture, pairs } = ask;
    const shown = page.films.find(one => one.id === ask.film);
    const said = make('div', 'said', make('h3', '', `${dayWords(ask.day)}, ${ask.guest ? 'from a guest' : shown ? 'about a film' : 'about a live test'}`));
    if (picture) said.append(pictureIn('', picture, 'What was on the screen at that moment'));
    if (about) said.append(make('p', 'none', about));
    for (const quote of quotes) said.append(...foldable(make('blockquote', '', quote.text), quote.text));
    if (shown) {
        const first = shown.notes.find(note => note.ask === id);
        said.append(button('link', `See it in the film "${titleOf(shown)}"`, () => { location.hash = `film-${shown.id}${first ? `-${shown.notes.indexOf(first)}` : ''}`; }));
    }
    const came = make('div', 'came', make('h3', '', answers.length ? 'What came of it' : 'No answer yet'));
    for (const { text } of answers) came.append(...foldable(make('p', '', text), text));
    const item = make('li', '', said, came, ...pairs.map(pairOf));
    item.id = `ask-${id}`;
    return item;
}

function drawAsks() {
    const { asks } = page;
    // with something to see first
    const sorted = [...asks].sort((a, b) => !!b.pairs.length - !!a.pairs.length);
    $('asks').replaceChildren(...(all_asks ? sorted : sorted.slice(0, FIRST_ASKS)).map(askItem));
    $('all_asks').hidden = all_asks || asks.length <= FIRST_ASKS;
    put($('all_asks'), `Show all ${asks.length}`);
    $('wishes').hidden = !Object.values(page.wishes).some(group => group.length);
    for (const [name, group] of Object.entries(page.wishes)) {
        put($(`${name}_count`), group.length ? String(group.length) : '');
        $(name).replaceChildren(...group.length ? group.map(({ say }) => make('li', '', say)) : [make('li', 'none', 'Nothing at the moment.')]);
    }
}
$('all_asks').addEventListener('click', () => { all_asks = true; drawAsks(); });

// ---- what is open is in the address, so that it can be sent to somebody ----

function open(dialog) { if (!dialog.open) dialog.showModal(); }

function follow() {
    const [, kind, id, number] = location.hash.match(/^#(live|film|ask)-([0-9a-f]+)(?:-(\d+))?$/) ?? [];
    game = kind === 'live' && now.runs.some(run => run.id === id) ? id : null;
    const film_there = kind === 'film' && page.films.some(one => one.id === id);
    if (!game && $('game').open) $('game').close();
    if (!film_there && $('player').open) $('player').close();
    if (game) {
        for (const name of ['name', 'next']) delete $('game_picture').dataset[name];
        $('game_picture').removeAttribute('src');
        put($('game_none'), 'The picture comes in a moment');
        open($('game'));
        drawGame();
    } else if (film_there) {
        openFilm(id, page.films.find(one => one.id === id).notes[number]);
        followFilm();
    } else if (kind === 'ask') {
        if (!$(`ask-${id}`)) { all_asks = true; drawAsks(); }
        document.querySelectorAll('#asks > .on').forEach(item => item.classList.remove('on'));
        $(`ask-${id}`)?.classList.add('on');
        $(`ask-${id}`)?.scrollIntoView();
    }
}
addEventListener('hashchange', follow);
for (const dialog of [$('game'), $('player')]) {
    dialog.querySelector('.close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
        video.pause();
        if (/^#(live|film)-/.test(location.hash)) history.replaceState(null, '', location.pathname);
        game = null;
    });
}

// ---- asking again ----

/** Does work now and again after each rest, but not while nobody sees the page. */
function again(work, rest) {
    let timer = null, busy = false;
    const run = async () => {
        if (busy) return;
        clearTimeout(timer);
        busy = true;
        let failed = false;
        try {
            if (!document.hidden) await work();
        } catch (error) {
            failed = true;
            put($('trouble'), error.name === 'Error' ? error.message : 'The page cannot be reached. It tries again by itself.');
        }
        busy = false;
        // many who all ask again at once would make it worse
        timer = setTimeout(run, failed ? 15000 + Math.random() * 30000 : rest());
    };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) run(); });
    run();
    return run;
}

async function readPage() {
    const fresh = await get('/page.json');
    const text = JSON.stringify(fresh);
    put($('trouble'), '');
    if (text === drawn) return;
    const first = !drawn;
    drawn = text;
    page = fresh;
    drawFirst();
    $('film_list').replaceChildren(...page.films.map(filmCard));
    drawAsks();
    if (first && location.hash) follow();
}
async function readNow() {
    now = await get('/now.json');
    put($('trouble'), '');
    const wanted = !game && location.hash.startsWith('#live-') && !$('game').open;
    drawNow();
    if (wanted) follow();
}
again(readPage, () => PAGE_MS);
const askNow = again(readNow, () => (live_seen || game) && !$('player').open ? NOW_MS : SLOW_MS);
new IntersectionObserver(([{ isIntersecting }]) => {
    if (isIntersecting && !live_seen) askNow();
    live_seen = isIntersecting;
}, { rootMargin: '200px' }).observe($('live'));
new IntersectionObserver(([{ isIntersecting }]) => {
    if (isIntersecting && !calm.matches) $('first_video').play().catch(() => {});
    else $('first_video').pause();
}).observe($('first'));
$('first').addEventListener('click', () => { location.hash = `film-${$('first').dataset.film}`; });

// for the page of invited guests, which is this one and more
export { $, make, put, button, length, video, film, game, frameNow, goTo, timeOf };
