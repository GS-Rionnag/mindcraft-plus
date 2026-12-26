// The page for everyone: films, tests that run now, and what the owner asked for. To look at only.  http://127.0.0.1:8610
//
// Usage: npm run wall:public, which also starts public_copies.js, without which there are no new films.
//        TEST_PUBLIC_PORT=8610  TEST_WALL_PORT=8600, where the owner's page is
//
// It is a program of its own, and the only one that may ever be reached from the internet. README.md here says how it is kept safe.
// Before adding anything: no address, header or word of a visitor goes anywhere but into the look-ups in answer().

import { Buffer } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, readFileSync, realpathSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { PublicFilms, cleanJpeg, pictureName } from './public_films.js';
import { Limits } from './public_limits.js';
import { OwnerPage, WIDTH } from './public_owner.js';
import { PublicState } from './public_state.js';
import { NOW, PAGE, askForAll, filmForAll, gate, hasPicture, isAsk, isShown, isSure, quotesOf, runForAll } from './public_view.js';
import { addressFor, yesToAsk, yesToFilm, yesToWish } from './public_yes.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const TICK_MS = 500;
const NOW_MS = 400; // for which the answer to "what is live" is given again
const READ_MS = 30000; // between two looks at films, notes and wishes
const AGAIN_MS = 3000; // after which it tries again when the owner's page did not answer, as when both have just been started
const LOOKS_MS = 8000; // after which one who has not asked again does not look at the live tests any more
const STAYS_MS = 45000; // the same for the whole page
const PICTURE_MS = 950;
const HOPE_MS = 12000; // that a test is shown as one whose picture comes
const PICTURES_KEPT = 4; // of each game, for those whose line is slow
const MOST_LIVE = 200 * 1024;
const MOST_STILL = 1024 * 1024;
const MOST_GAMES = 24;
const LOOK_MS = 250; // between two looks at whether a film goes too slowly
const HEAD_BYTES = 1000; // that the headers of an answer are
const DAYS = 24 * 3600;

const HEADERS = {
    'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-resource-policy': 'same-origin',
    'x-robots-tag': 'noarchive', // it may be found, but what the owner takes back must not stay in an archive
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()', 'cache-control': 'no-store',
};
const forever = { 'cache-control': `public, max-age=${30 * DAYS}, immutable` }; // the page's own files
// films and pictures: five minutes at Cloudflare and an hour in a browser, so that what the owner takes back is gone soon
const a_while = { 'cache-control': 'public, max-age=3600, s-maxage=300', 'cdn-cache-control': 'public, max-age=300, must-revalidate, stale-if-error=0' };

const made_up = () => randomBytes(8).toString('hex');
const etagOf = (body) => `"${createHash('sha256').update(body).digest('hex').slice(0, 24)}"`;

/** Something to give out, made ready once for all who ask. */
function ready(body, type, headers = {}) {
    const plain = Buffer.from(body);
    return { plain, small: /^(?:text|application|image\/svg)/.test(type) ? gzipSync(plain) : null, headers: { 'content-type': type, etag: etagOf(plain), ...headers } };
}

/** The files of the page itself. Those with a hash in their name are kept by whoever has them. */
function pageFiles() {
    const read = (name) => readFileSync(path.join(here, 'public', name), 'utf8');
    const files = new Map();
    let html = read('index.html'), off = read('off.html');
    for (const [name, type] of [['style.css', 'text/css'], ['app.js', 'text/javascript'], ['icon.svg', 'image/svg+xml']]) {
        const body = read(name);
        const address = `/${name.replace('.', `-${createHash('sha256').update(body).digest('hex').slice(0, 12)}.`)}`;
        files.set(address, ready(body, `${type}; charset=utf-8`, forever));
        html = html.replaceAll(`/${name}`, address);
        off = off.replaceAll(`/${name}`, address);
    }
    files.set('/robots.txt', ready('User-agent: *\nAllow: /\n', 'text/plain; charset=utf-8', { 'cache-control': 'public, max-age=3600' }));
    files.set('/', ready(html, 'text/html; charset=utf-8', { 'cache-control': 'no-cache' }));
    const say = (title, words) => ready(off.replaceAll('TITLE', title).replaceAll('WORDS', words), 'text/html; charset=utf-8');
    return { files, off: say('This page is resting', 'It will be back later.'), busy: say('Many people are watching', 'Try again in a minute.') };
}

export class PublicPage {
    constructor({ state = new PublicState(), limits = new Limits(), owner_port = 8600, films = null } = {}) {
        this.state = state;
        this.limits = limits;
        this.films = films ?? new PublicFilms(path.join(state.dir, 'films'));
        this.owner = new OwnerPage({ port: owner_port, told: () => { this.now_at = 0; }, picture: (key, picture) => this._picture(key, picture) });
        this.page_files = pageFiles();
        this.on = state.settings().on;
        this.shown_known = JSON.stringify(state.settings().shown);
        this.ids = new Map(); // inner name: the made-up one, the same as long as the program runs
        this.live = new Map(); // key: {pictures: [names], at}
        this.live_pictures = new Map(); // name: Buffer
        this.still_of = new Map(); // id of a letter: its picture, or null
        this.asked = new Map(); // key: when pictures were asked for first
        this.now_at = 0;
        this.now = null;
        this.page = this._ready(PAGE, { films: [], asks: [], wishes: {} });
        this.inner = { listed: [], known: new Map(), changed: [], wishes: {} }; // the last that was read
        this.read_at = 0;
        this.reading = null;
        this.shows_live = false;
        this.has_read = false; // whether the last time went well
        this.watching = null;
        this.timer = null;
    }

    _id(inner) {
        if (!this.ids.has(inner)) this.ids.set(inner, made_up());
        return this.ids.get(inner);
    }

    _ready(form, value) { return ready(JSON.stringify(gate(form, value, this.state.names())), 'application/json; charset=utf-8'); }

    // ---- once in a while ----

    start() {
        this.watching = 0;
        this._tell();
        this.timer = setInterval(() => {
            // what the owner's page says may be odd, and must not end this one
            try { this._tick(); } catch (error) { this._odd(error); }
        }, TICK_MS);
        if (this.on) this._read(); // so that the first visitor finds everything there
    }

    /** Tells the owner's page how many watch, and under which names the tests are shown. */
    _tell() {
        const live = Object.fromEntries((this.on ? this._shownRuns() : []).map(({ key }) => [this._id(key), key]));
        const state = { pid: process.pid, port: this.port, watching: this.watching, live }, text = JSON.stringify(state);
        if (text === this.told) return;
        this.state.tell(state);
        this.told = text;
    }

    _odd(error) { if (process.env.TEST_WALL_DEBUG) console.error(error); }

    stop() {
        clearInterval(this.timer);
        this.owner.close();
    }

    _tick() {
        const settings = this.state.settings();
        if (settings.on !== this.on) {
            this.on = settings.on;
            if (!this.on) {
                this.closeAll?.(); // also films that are on their way
                this.owner.close();
                this.live.clear();
                this.live_pictures.clear();
            }
        }
        const shown = settings.on ? JSON.stringify(settings.shown) : this.shown_known;
        if (this.shown_known !== shown) {
            // if it cannot be built anew, nothing is shown rather than what is taken back, and it is tried again
            this.page = this._ready(PAGE, { films: [], asks: [], wishes: {} });
            this.pictures = this.shown_films = null;
            this._build();
            this.shown_known = shown;
            this.read_at = 0; // the pictures that were allowed are fetched
        } else if (this.films.refresh()) this._build();
        if (settings.live !== this.shows_live) {
            this.shows_live = settings.live;
            this.live.clear();
            this.live_pictures.clear();
            this.now_at = 0;
        }
        const watching = this.on ? this.limits.count('seen', STAYS_MS) : 0;
        this.watching = watching;
        try { this._tell(); } catch { /* the owner's page has the old number */ }
        this.limits.forget();
        // also when nobody looks, so that the first visitor finds everything there
        if (this.on && !this.has_read && Date.now() - this.read_at > AGAIN_MS) this._read();
        if (!watching) {
            if (!this.reading) this.owner.close();
            return;
        }
        this.owner.open();
        this._look();
        if (Date.now() - this.read_at > READ_MS) this._read();
    }

    /** Asks for pictures of the games, if somebody sees them. */
    _look() {
        const seen = this.limits.count('looked', LOOKS_MS) > 0;
        const shown = seen ? this._shownRuns().filter(isSure).map(view => view.key) : [];
        this.owner.look(shown);
        for (const key of shown) if (!this.asked.has(key)) this.asked.set(key, Date.now());
        for (const key of this.asked.keys()) if (!shown.includes(key)) this.asked.delete(key);
        for (const key of this.live.keys()) if (!shown.includes(key)) this._forgetPictures(key);
    }

    // ---- what is live ----

    /** None before the owner said yes: they show the game's chat, and nobody has read that. */
    _shownRuns() { return !this.state.settings().live ? [] : [...this.owner.runs.values()].map(({ view }) => view).filter(isShown).sort((a, b) => (b.started ?? 0) - (a.started ?? 0)); }

    _forgetPictures(key) {
        for (const name of this.live.get(key)?.pictures ?? []) this.live_pictures.delete(name);
        this.live.delete(key);
    }

    _picture(key, { old, body }) {
        const view = this.owner.runs.get(key)?.view;
        // an old one is a file that lay somewhere, and nobody knows surely what it shows
        if (!this.on || !this.state.settings().live || old || !view || !isShown(view) || !isSure(view) || body.length > MOST_LIVE) return;
        const known = this.live.get(key) ?? { pictures: [], at: 0 };
        if (Date.now() - known.at < PICTURE_MS) return;
        const clean = cleanJpeg(body, WIDTH);
        if (!clean) return;
        const name = made_up();
        known.pictures.push(name);
        known.at = Date.now();
        this.live_pictures.set(name, ready(clean.body, 'image/jpeg', { 'cache-control': 'public, max-age=60, must-revalidate' }));
        if (known.pictures.length > PICTURES_KEPT) this.live_pictures.delete(known.pictures.shift());
        this.live.set(key, known);
        this.now_at = 0;
    }

    _now() {
        if (this.now && Date.now() - this.now_at < NOW_MS) return this.now;
        const all = this._shownRuns();
        // one that gives no picture for some seconds has none
        const hopes = ({ key, sees }) => sees === 'live' && Date.now() - (this.asked.get(key) ?? Infinity) < HOPE_MS;
        const runs = all.filter(view => isSure(view) && (this.live.has(view.key) || !this.asked.has(view.key) && view.sees === 'live' || hopes(view))).slice(0, MOST_GAMES);
        this.now = this._ready(NOW, { live: this.state.settings().live, reached: this.owner.reached, more: all.length - runs.length,
            runs: runs.map(view => runForAll({ id: this._id(view.key), view, names: this.state.names(), now: this.owner.runs.get(view.key).now, picture: this.live.get(view.key)?.pictures.at(-1) ?? null })) });
        this.now_at = Date.now();
        return this.now;
    }

    // ---- films, notes, wishes ----

    /** Reads them from the owner's page. What cannot be read stays as it was. */
    _read() {
        if (this.reading) return;
        this.read_at = Date.now();
        this.reading = this._readAll().then(() => { this.has_read = true; }, error => {
            this.has_read = false;
            this._odd(error);
        }).then(() => {
            this.reading = null;
            this._build();
        }).catch(error => this._odd(error));
    }

    async _readAll() {
        const { owner, inner } = this;
        owner.open();
        const [listed, wishes, changed] = await Promise.all([owner.films(), owner.wishes().catch(() => inner.wishes), owner.changed().catch(() => inner.changed)]);
        const known = new Map();
        for (const { id } of listed) {
            try { known.set(id, await owner.film(id)); } catch { /* it is gone, or an odd one */ }
        }
        Object.assign(inner, { listed, wishes, changed, known });
        for (let tries = 0; !owner.letters && tries < 50; tries++) await new Promise(resolve => { setTimeout(resolve, 100); });
        await this._readStills();
        this._build();
    }

    _yesToFilm(film) {
        const known = this.inner.known.get(film.id);
        return known ? yesToFilm(this.state.settings().shown, film, known.run, this.state.names()) : null;
    }

    _yesToAsk(entry) { return yesToAsk(this.state.settings().shown, entry, this.inner.known.get(entry.film?.id)?.notes ?? [], this.state.names()); }

    async _readStills() {
        for (const entry of this._letters()) {
            if (!hasPicture(entry) || this.still_of.has(entry.id)) continue;
            const body = cleanJpeg(await this.owner.kept(entry.id).catch(() => Buffer.alloc(0)))?.body;
            this.still_of.set(entry.id, body && body.length < MOST_STILL ? body : null);
        }
    }

    /** The letters the owner has allowed, the newest first. */
    _letters() { return (this.owner.letters ?? []).filter(entry => isAsk(entry) && this._yesToAsk(entry)).sort((a, b) => b.at - a.at); }

    _build() {
        const names = this.state.names();
        const { shown } = this.state.settings();
        const { listed, known, changed, wishes } = this.inner;
        const pictures = new Map(), files = new Map(); // public name: what is there
        const add = (key, what, body) => {
            const name = addressFor(key, what);
            pictures.set(name, { plain: body, small: null, headers: { 'content-type': 'image/jpeg', etag: `"${name}"`, ...a_while } });
            return name;
        };
        const copies = new Map(); // inner id of a film: its copy under its public names
        for (const film of listed) {
            const yes = this._yesToFilm(film), copy = yes && this.films.get(yes.sha);
            if (!copy) continue;
            const id = addressFor(yes.key, copy.id);
            files.set(id, this.films.files.get(copy.id));
            copies.set(film.id, { ...copy, id, poster: add(yes.key, copy.poster, this.films.posters.get(copy.poster)) });
        }
        // only where the newer run came to the same part. Without it there is nothing to compare, or its film is gone
        const pairOf = ({ before, after }) => {
            const [old, now] = [before.film ? copies.get(before.id) : null, copies.get(after.id)];
            return old && now && { before: { film: old.id, from_s: before.from_s, to_s: before.to_s }, now: { film: now.id, from_s: after.from_s, to_s: after.to_s }, place: !after.same ? 'start' : after.other_task ? 'other' : 'same' };
        };
        const asks = [], ask_ids = new Map();
        for (const entry of this._letters()) {
            const { key, answers } = this._yesToAsk(entry);
            const pairs = changed.filter(({ note, after }) => note.letter === entry.id && after?.found).map(pairOf).filter(pair => pair);
            const still = this.still_of.get(entry.id);
            const ask = askForAll({ id: addressFor(key, entry.id), entry, answers, film: copies.get(entry.film?.id)?.id, picture: still ? add(key, 'picture', still) : null, pairs, names });
            if (!ask) continue;
            asks.push(ask);
            ask_ids.set(entry.id, { id: ask.id, texts: quotesOf(entry).map(({ text }) => text) });
        }
        const films = listed.filter(({ id }) => copies.has(id)).map(film => filmForAll({ listed: film, known: known.get(film.id), kept: copies.get(film.id), asks: ask_ids }));
        const allowed = Object.fromEntries(Object.entries(wishes).map(([group, all]) => [group, all.filter(wish => yesToWish(shown, wish, names))]));
        const page = gate(PAGE, { films, asks, wishes: allowed }, names);
        for (const group of Object.values(page.wishes)) group.splice(0, group.length, ...group.filter(({ say }) => say));
        this.page = ready(JSON.stringify(page), 'application/json; charset=utf-8');
        // what is not on the page any more cannot be got either
        this.pictures = pictures;
        this.shown_films = files;
    }

    // ---- a visitor ----

    /** What there is at an address, looked up in lists of our own: something ready, {film}, or null. */
    find(address, visitor) {
        const now = Date.now();
        if (address === '/now.json') {
            visitor.seen = visitor.looked = now;
            return this._now();
        }
        if (address === '/page.json') {
            visitor.seen = now;
            return this.page;
        }
        if (this.page_files.files.has(address)) return this.page_files.files.get(address);
        const [, kind, name] = address.match(/^\/(live|picture|film)\/([0-9a-f]{16}|[0-9a-f]{32})\.(?:jpg|mp4)$/) ?? [];
        if (kind === 'live' && address.endsWith('.jpg')) return this.live_pictures.get(name) ?? null;
        if (kind === 'picture' && address.endsWith('.jpg')) return this.pictures?.get(name) ?? null;
        if (kind === 'film' && address.endsWith('.mp4') && this.shown_films?.has(name)) return { film: this.shown_films.get(name), name };
        return null;
    }
}

/** Sends a film, or the piece of it that was asked for, no faster than all films together may go. It breaks off when it takes too long. */
async function sendFilm(req, res, { film: { file, size }, name }, limits, visitor) {
    const etag = `"${name}"`;
    const headers = { ...HEADERS, ...a_while, 'content-type': 'video/mp4', 'accept-ranges': 'bytes', etag };
    // who has it already, as Cloudflare after five minutes, does not get it again
    if (req.headers['if-none-match'] === etag) return res.writeHead(304, headers).end();
    let from = 0, to = size - 1;
    const range = req.headers.range?.match(/^bytes=(\d{0,15})-(\d{0,15})$/);
    const part = !!(range && (range[1] || range[2]));
    if (part) {
        if (range[1]) [from, to] = [Number(range[1]), range[2] ? Math.min(Number(range[2]), size - 1) : size - 1];
        else from = Math.max(0, size - Number(range[2]));
        if (from > to) return res.writeHead(416, { ...HEADERS, 'content-range': `bytes */${size}` }).end();
    }
    const over = req.method === 'HEAD' ? () => {} : limits.film(visitor);
    if (!over) return false;
    const { longest_ms, slow_ms, slow_per_s } = limits.limits.films;
    const began = Date.now();
    let stream = null, since = began, sent = 0, ours = false;
    const watch = setInterval(() => {
        const now = Date.now();
        if (ours) since += LOOK_MS; // while it waits for its turn, the visitor is not slow
        if (now - began > longest_ms || now - since >= slow_ms && sent < (now - since) / 1000 * slow_per_s) return res.destroy();
        if (now - since >= slow_ms) [since, sent] = [now, 0];
    }, LOOK_MS);
    try {
        res.writeHead(part ? 206 : 200, { ...headers, 'content-length': to - from + 1, ...part ? { 'content-range': `bytes ${from}-${to}/${size}` } : {} });
        if (req.method === 'HEAD') return res.end();
        stream = createReadStream(file, { start: from, end: to, highWaterMark: 64 * 1024 });
        res.once('close', () => stream.destroy());
        for await (const piece of stream) {
            const wait = limits.film_bytes.borrow(piece.length);
            ours = true;
            if (wait > 0) await new Promise(resolve => { setTimeout(resolve, wait); });
            ours = false;
            if (res.destroyed) return;
            sent += piece.length;
            if (!res.write(piece)) await new Promise(resolve => { // until it has gone out, or the visitor has
                const done = () => { res.off('drain', done); res.off('close', done); resolve(); };
                res.on('drain', done);
                res.on('close', done);
            });
        }
        res.end();
    } catch {
        res.destroy(); // most break off films in the middle
    } finally {
        clearInterval(watch);
        stream?.destroy();
        over();
    }
}

export function servePublic(page, port, { hosts = (process.env.TEST_PUBLIC_HOSTS ?? 'mindcraft.rionnag.net').split(',') } = {}) {
    const { limits } = page;

    // what is not sent costs as little as can be: whoever harms asks for these thousands of times
    const refuse = (res, seconds = 60) => {
        res.sendDate = false;
        res.writeHead(503, { 'retry-after': seconds, 'cache-control': 'no-store', 'content-length': 0 }).end();
    };

    /** Each answer goes out here but for films. visitor is null for one who has asked too much. */
    function send(req, res, visitor, status, { plain, small, headers }, more = {}) {
        const known = status === 200 && req.headers['if-none-match'] === headers.etag;
        const squeezed = small && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
        const body = squeezed ? small : plain;
        const whole = !known && req.method !== 'HEAD', bytes = HEAD_BYTES + (whole ? body.length : 0);
        // a picture takes nothing from the words, also when there are too many: the page itself comes first
        if (!(whole && headers['content-type'] === 'image/jpeg' ? limits.picture_bytes.take(bytes) : limits.words(visitor, bytes))) return refuse(res);
        if (known) return res.writeHead(304, { ...HEADERS, ...headers }).end();
        res.writeHead(status, { ...HEADERS, ...headers, ...squeezed && { 'content-encoding': 'gzip' }, ...small && { vary: 'accept-encoding' }, 'content-length': body.length, ...more });
        res.end(req.method === 'HEAD' ? undefined : body);
    }

    const said = { nothing: ready('There is nothing here.', 'text/plain'), off: ready('This page is resting.', 'text/plain') };
    const nothing = (req, res, visitor = null) => send(req, res, visitor, 404, said.nothing);
    const busy = (req, res) => req.url === '/' ? send(req, res, null, 503, page.page_files.busy, { 'retry-after': 60, 'cache-control': 'no-store' }) : refuse(res);
    const off = (req, res, visitor) => send(req, res, visitor, 503, req.url === '/' ? page.page_files.off : said.off, { 'retry-after': 600, 'cache-control': 'no-store' });

    async function answer(req, res) {
        // nothing is read from what comes with a request
        if (req.headers['content-length'] > 0 || req.headers['transfer-encoding']) res.setHeader('connection', 'close');
        const visitor = limits.ask(req.headers);
        if (!visitor) return busy(req, res);
        if (!['GET', 'HEAD'].includes(req.method)) return nothing(req, res, visitor);
        if (![...hosts, `127.0.0.1:${server.address()?.port}`, `localhost:${server.address()?.port}`].includes(req.headers.host)) return nothing(req, res, visitor);
        if (!page.on) return /^\/(?:style|icon)-[0-9a-f]{12}\.(?:css|svg)$/.test(req.url) ? send(req, res, visitor, 200, page.page_files.files.get(req.url) ?? said.nothing)
            // not 503: with that Cloudflare may go on giving out the copy it has
            : /^\/(?:film|picture|live)\//.test(req.url) ? nothing(req, res, visitor) : off(req, res, visitor);
        const found = page.find(req.url, visitor);
        if (!found) return nothing(req, res, visitor);
        if (!found.film) return send(req, res, visitor, 200, found);
        if (!limits.words(visitor, HEAD_BYTES) || await sendFilm(req, res, found, limits, visitor) === false) refuse(res);
    }

    const server = http.createServer({ maxHeaderSize: 16 * 1024, headersTimeout: 5000, requestTimeout: 10000, keepAliveTimeout: 100000, connectionsCheckingInterval: 2000 }, (req, res) => {
        req.on('error', () => {});
        res.on('error', () => {});
        answer(req, res).catch(() => { // what went wrong is nobody's business
            if (res.headersSent) res.destroy();
            else nothing(req, res);
        });
    });
    server.maxConnections = 1500; // through Cloudflare's tunnel there are some hundred at most
    server.setTimeout(120000, socket => socket.destroy());
    server.on('clientError', (error, socket) => socket.destroy());
    server.on('checkExpectation', (req, res) => nothing(req, res));
    page.closeAll = () => server.closeAllConnections();
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
            page.port = server.address().port;
            page.start();
            server.on('close', () => page.stop());
            resolve(server);
        });
    });
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
    const port = Number(process.env.TEST_PUBLIC_PORT ?? 8610);
    // whatever comes from outside, the tests and the owner's page go first
    try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* then as all others */ }
    const state = new PublicState();
    state.begin();
    servePublic(new PublicPage({ state, owner_port: Number(process.env.TEST_WALL_PORT ?? 8600) }), port).then(
        () => console.log(`The page for everyone: http://127.0.0.1:${port}${state.settings().on ? '' : '   It is switched off.'}`),
        error => {
            console.error(error.code === 'EADDRINUSE' ? `It runs already: http://127.0.0.1:${port}` : error.message);
            process.exit(1);
        });
}
