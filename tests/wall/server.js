// The page that shows every test that runs, live. For this computer only: http://127.0.0.1:8600
//
// Usage: npm run wall            TEST_WALL_FAR=nzxt,other  computers to look at through ssh, none if empty
//
// README.md here says how it works. While no page is open it does nothing at all.

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from 'canvas';
import { WebSocketServer } from 'ws';
import { Feedback } from './feedback.js';
import { Films, sendFilm } from './films.js';
import { Far, Here } from './machines.js';
import { LiveVideo } from './video.js';
import { workspaces } from './orca.js';
import { commandWords, keyWords, withoutGame, momentWords, outcome, partWords } from './words.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SCAN_MS = 1000;
const WHO_MS = 60000;
const MAIL_MS = 15000;
const LEFT_OPEN_MS = 20000; // a page that is loaded again finds everything still there
const TILE = { fps: 1, now_ms: 1000 };
const BIG = { fps: 12, now_ms: 250 };
const MOST_TILES = 1000;
const SLOW_LINK = 512 * 1024; // bytes on the way to a page, above which it gets no more pictures
const FILES = { '/': ['index.html', 'text/html'], '/page.js': ['page.js', 'text/javascript'], '/page.css': ['page.css', 'text/css'],
    '/film': ['film.html', 'text/html'], '/film.js': ['film.js', 'text/javascript'], '/video.js': ['video.js', 'text/javascript'], '/film.css': ['film.css', 'text/css'], '/make.js': ['make.js', 'text/javascript'], '/seen.js': ['seen.js', 'text/javascript'] };
// workspaces that build tools: what they run is a check of those, whatever the bot does in it
const TOOL_MAKERS = (process.env.TEST_WALL_TOOLS ?? 'test-wall,test-client').split(',');
const MOST_BODY = 4 * 1024 * 1024; // words, with the one picture they are about
const MOST_NOTE = 24 * 1024 * 1024; // with the pictures that were drawn on
const HEADERS = { 'content-security-policy': "default-src 'self'; img-src 'self' blob: data:; frame-ancestors 'none'", 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' };

// an open page loads itself anew when the server that comes back has other files
const VERSION = readdirSync(path.join(here, 'page')).sort().reduce((hash, name) => hash.update(readFileSync(path.join(here, 'page', name))), createHash('sha256')).digest('hex').slice(0, 12);

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const folder = (text) => String(text ?? '').replaceAll('\\', '/').toLowerCase().replace(/\/$/, '');
const whoseName = (text) => String(text).replaceAll(/[^A-Za-z0-9]/g, '_');
/** Whether the test can be opened as a smooth video. null if its branch is older than that: only the machine without a screen has it at all. */
const givesVideo = ({ name }, { live, test }) => live && test && test.video === undefined && name !== 'here' ? null : !!(live && test?.video);

/** Any picture as a small JPEG. */
async function small(body, width) {
    const image = await loadImage(body);
    const by = Math.min(1, width / image.width);
    const canvas = createCanvas(Math.round(image.width * by), Math.round(image.height * by));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve, reject) => { canvas.toBuffer((error, data) => error ? reject(error) : resolve(data), 'image/jpeg', { quality: 0.75 }); });
}

/** What a page had on the screen when the owner began to write: {at, old, doing, keys, part, body}, the picture in body if it is one. */
function whatWasSeen({ at, old, doing, keys, part, jpeg }) {
    const words = (text, most = 400) => typeof text === 'string' ? text.slice(0, most) : null;
    const body = Buffer.from(typeof jpeg === 'string' ? jpeg : '', 'base64');
    return {
        at: Number(at) || Date.now(), old: !!old, doing: words(doing), keys: Array.isArray(keys) ? keys.slice(0, 20).map(key => words(String(key), 40)) : null,
        part: part ? { n: Number(part.n) || null, of: Number(part.of) || null, name: words(part.name), about: words(part.about) } : null,
        ...body[0] === 0xff && body[1] === 0xd8 && { body },
    };
}

export class Wall {
    constructor({ machines = [new Here()], feedback = new Feedback(), who = workspaces, films = new Films() } = {}) {
        this.machines = machines;
        this.feedback = feedback;
        this.who = who;
        this.films = films;
        this.mail_at = 0;
        this.video = new LiveVideo(this);
        this.runs = new Map(); // key: {machine, run, now, view, watched}
        this.order = [];
        this.pages = new Map(); // socket: {tiles: {key: width}, big: key, told: what it was told of each run}
        this.places = []; // workspaces and their agents
        this.timers = [];
        this.closing = null;
    }

    // ---- only while a page is open ----

    _wake() {
        clearTimeout(this.closing);
        this.closing = null;
        if (this.timers.length) return;
        for (const machine of this.machines) {
            machine.source?.forget();
            machine.open();
        }
        const every = (ms, work) => {
            let busy = false;
            const run = async () => {
                if (busy) return;
                busy = true;
                try { await work(); } catch (error) { if (process.env.TEST_WALL_DEBUG) console.error(error); }
                busy = false;
            };
            this.timers.push(setInterval(run, ms));
            run().catch(() => {});
        };
        every(WHO_MS, async () => {
            this.places = await this.who();
            const local = this.machines[0].source;
            if (local) local.root_of = whose => this.places.find(({ path: at }) => whoseName(path.basename(at)) === whose)?.path ?? null;
        });
        for (const machine of this.machines) every(SCAN_MS, () => this._scan(machine));
        every(MAIL_MS, () => this._mail());
    }

    /** Looks for answers, not more often than makes sense. */
    async _mail() {
        if (Date.now() - this.mail_at < MAIL_MS - 1000 || !this.feedback.waits) return;
        this.mail_at = Date.now();
        if (await this.feedback.look()) this._tellFeedback();
    }

    _sleepSoon() {
        if (this.pages.size || this.closing) return;
        this.closing = setTimeout(() => {
            this.closing = null;
            this.timers.splice(0).forEach(clearInterval);
            for (const machine of this.machines) machine.close();
        }, LEFT_OPEN_MS);
    }

    // ---- what runs ----

    async _scan(machine) {
        if (machine.name !== 'here') machine.open(); // again, when the connection broke
        const got = await machine.scan();
        if (got) {
            const keys = new Set(got.ids.map(id => `${machine.name}/${id}`));
            for (const [key, entry] of this.runs) if (entry.machine === machine && !keys.has(key)) this.runs.delete(key);
            for (const run of got.changed) {
                const key = `${machine.name}/${run.id}`;
                if (!this.runs.has(key)) this.runs.set(key, { key, machine, now: null, watched: new Set() });
                Object.assign(this.runs.get(key), { run });
                if (run.state === 'ended') this.runs.get(key).last = null;
            }
        }
        for (const entry of this.runs.values()) if (entry.machine === machine) entry.view = this._view(entry);
        this._tellRuns();
        this._look();
    }

    /** Whose run it is: the workspace, the agent and what it works on. */
    _whose({ by, for: for_whom, whose, root, why }) {
        // what the run says itself first. An agent may also run a copy of the code that lies in some other folder
        const place = this.places.find(({ name, path: at }) => for_whom && name && [name, path.basename(at)].some(text => whoseName(text) === whoseName(for_whom)))
            ?? this.places.find(({ agents }) => by && agents.some(({ id }) => id === by))
            ?? this.places.find(({ path: at }) => at && (root && folder(at) === folder(root) || whose && whoseName(path.basename(at)) === whose));
        const agent = place?.agents.find(({ id }) => id === by) ?? place?.agents.find(({ works, does }) => works && does) ?? place?.agents.find(({ does }) => does);
        // a copy of the code in some folder, started by nobody Orca knows, has only the name of that folder
        const name = place?.name ?? (for_whom && for_whom !== 'other' ? `folder ${for_whom}` : null);
        return { whose: name && name.replaceAll(/[_-]+/g, ' '), session: by ?? agent?.id ?? null, why: why ?? agent?.does ?? null };
    }

    _view({ key, machine, run, now }) {
        const { about, parts, each, vague, tool } = commandWords(run.command ?? [], run.root);
        const known = { ...run, parts, each };
        // one that plays on another computer has no window here, and shows a picture only if it can be asked itself
        const elsewhere = run.where && run.where !== 'here' ? run.where : null;
        const ended = run.state === 'ended' ? { ended: run.ended, ...outcome(known) } : {};
        const told = run.test?.passed || run.test?.failed ? run.test : run.log;
        const { why, ...whose } = this._whose(run);
        // when the command says nothing, what the agent works on says more
        const instead = vague && !run.test?.about ? why ?? (run.game === false ? 'Something is worked out without a game' : null) : null;
        return {
            key, machine: elsewhere ?? machine.label, far: machine.name !== 'here', state: run.state, place: run.place, alone: run.alone, about: run.test?.about ?? instead ?? about, part: partWords(known),
            doing: run.state === 'runs' ? momentWords(known, now) : null, ...whose, why: instead ? null : why,
            tool: run.test?.tool ?? (!!tool || TOOL_MAKERS.some(name => whose.whose === name.replaceAll(/[_-]+/g, ' '))),
            queued: run.queued, started: run.started, first: run.kind === 0, last: run.kind === 3, passed: told?.passed ?? 0, failed: told?.failed ?? 0,
            game: run.game ?? !withoutGame(run.command), sees: run.live || machine.windows && !elsewhere ? 'live' : run.shot_at ? 'shot' : null, told: !!(run.test || run.log?.lines.length), video: givesVideo(machine, run), ...ended,
        };
    }

    // ---- what a page is told ----

    _tellRuns() {
        // the queue here sends some runs to another computer. There it can be seen, so that one is shown
        const there = new Set([...this.runs.values()].map(({ run }) => run?.sent_by).filter(id => id));
        const order = [...this.runs.values()].filter(({ view, run }) => view && !there.has(run.id));
        const problems = this.machines.filter(({ problem }) => problem).map(({ label, problem }) => ({ label, problem }));
        const keys = order.map(({ key }) => key);
        for (const [socket, page] of this.pages) {
            const changed = [];
            for (const { key, view } of order) {
                const text = JSON.stringify(view);
                if (page.told.get(key) === text) continue;
                page.told.set(key, text);
                changed.push(view);
            }
            const state = JSON.stringify([keys, problems]);
            if (changed.length || page.state !== state) this._send(socket, { runs: changed, keys, problems, time: Date.now() });
            page.state = state;
            this._tellBig(socket, page);
        }
    }

    /** The one that is open gets everything. */
    _tellBig(socket, page) {
        const entry = page.big && this.runs.get(page.big);
        if (!entry?.run) return;
        const { run, now } = entry;
        const source = run.test?.checks?.length ? run.test : run.log;
        const big = { key: page.big, checks: source?.checks ?? [], lines: run.log?.lines ?? [], messages: now?.messages ?? [], waits_for: now?.waits_for ?? null, command: (run.command ?? []).join(' '), result: run.log?.result ?? null };
        const text = JSON.stringify(big);
        if (page.big_told === text) return;
        page.big_told = text;
        this._send(socket, { big });
    }

    _tellFeedback(only = null) {
        for (const socket of only ? [only] : this.pages.keys()) this._send(socket, { feedback: [...this.feedback.entries].reverse() });
    }

    _send(socket, message) {
        if (socket.readyState === 1) socket.send(JSON.stringify(message));
    }

    // ---- pictures, of what somebody looks at ----

    /** How a run is looked at now: {width, fps, now_ms}, or null when nobody does. */
    _wanted(key) {
        let wanted = null;
        for (const { tiles, big } of this.pages.values()) {
            if (!tiles[key]) continue;
            // while the video comes, single pictures are only there for when it breaks off
            const { fps, now_ms } = big === key && !this.video.comes(key) ? BIG : TILE;
            wanted = { width: Math.max(tiles[key], wanted?.width ?? 0), fps: Math.max(fps, wanted?.fps ?? 0), now_ms: Math.min(now_ms, wanted?.now_ms ?? Infinity) };
        }
        return wanted;
    }

    _look() {
        for (const entry of this.runs.values()) {
            if (entry.run?.state !== 'runs' || !entry.view?.sees || !this._wanted(entry.key)) continue;
            // each by itself: while a page is loaded again the quick one may end and the slow one not notice
            for (const watch of ['_watchState', '_watchPicture']) {
                if (entry.watched.has(watch)) continue;
                entry.watched.add(watch);
                this[watch](entry).catch(() => {}).finally(() => entry.watched.delete(watch));
            }
        }
    }

    /** Calls work again and again, as often as it says, while somebody looks at the run. */
    async _while(entry, work) {
        while (this.runs.get(entry.key) === entry && entry.run.state === 'runs' && this._wanted(entry.key)) {
            const began = Date.now();
            const wanted = this._wanted(entry.key);
            let rest;
            try {
                rest = await work(wanted);
            } catch {
                rest = 1000; // the game is starting, or going
            }
            // when the answers take long the PC has much to do, and is asked less
            const took = Date.now() - began;
            await new Promise(resolve => { setTimeout(resolve, Math.max(rest - took, took / 2, 5)); });
        }
    }

    _watchState(entry) {
        return this._while(entry, async ({ now_ms }) => {
            if (!entry.run.live) return 2000;
            if (!this.video.tells(entry.key)) this._isNow(entry, await entry.machine.now(entry.run.id));
            return now_ms;
        });
    }

    /** What the test says it does now goes to all who look at it. */
    _isNow(entry, now) {
        entry.now = now;
        entry.view = this._view(entry);
        const moment = this._moment(entry);
        if (!same(entry.moment_told, moment)) {
            entry.moment_told = moment;
            for (const [socket, { tiles }] of this.pages) if (tiles[entry.key]) this._send(socket, { now: { key: entry.key, ...moment } });
        }
        for (const [socket, page] of this.pages) if (page.big === entry.key) this._tellBig(socket, page);
    }

    _moment({ view, now }) {
        const { status } = now ?? {};
        const keys = status ? keyWords(status.down) : null; // null is not known
        return { doing: view.doing, keys, bot: status?.bot ?? null, health: status?.health ?? null, food: status?.food ?? null };
    }

    _watchPicture(entry) {
        return this._while(entry, async ({ width, fps }) => {
            const got = await entry.machine.picture(entry.run.id, { width, fps, have: entry.have });
            const rest = 1000 / fps;
            // it can show nothing yet, or nothing new
            if (!got) return entry.run.live ? Math.max(rest, 60) : 1500;
            entry.have = got.n;
            const body = got.type === 'image/jpeg' ? got.body : await small(got.body, width);
            const head = Buffer.from(JSON.stringify({ key: entry.key, at: got.at, old: !!got.old }));
            const size = Buffer.alloc(4);
            size.writeUInt32BE(head.length);
            entry.last = Buffer.concat([size, head, body]);
            for (const [socket, { tiles }] of this.pages) if (tiles[entry.key] && socket.readyState === 1 && socket.bufferedAmount < SLOW_LINK) socket.send(entry.last);
            // without the small pictures of the game, each costs it a whole one
            return got.type === 'image/jpeg' ? rest : Math.max(rest, 500);
        });
    }

    // ---- what a page says ----

    connect(socket) {
        const page = { tiles: {}, big: null, told: new Map() };
        this.pages.set(socket, page);
        this._send(socket, { version: VERSION });
        this._wake();
        this._tellFeedback(socket);
        this._tellRuns();
        socket.on('message', data => {
            // whatever else comes must not end the server
            try {
                const { look } = JSON.parse(data.toString()) ?? {};
                if (look) this._pageLooks(socket, page, { tiles: look.tiles ?? {}, big: look.big ?? null });
            } catch { /* not ours */ }
        });
        socket.on('close', () => {
            this.pages.delete(socket);
            this._sleepSoon();
        });
        socket.on('error', () => {});
    }

    /** @param {{tiles: Object<string, number>, big}} look - the runs in view with the width of their pictures, and the open one. */
    _pageLooks(socket, page, { tiles = {}, big = null }) {
        const before = page.tiles;
        page.tiles = {};
        // also those that are not known yet: a page says it once, and another computer may answer later than that
        for (const [key, width] of Object.entries(tiles).slice(0, MOST_TILES)) page.tiles[key] = Math.min(1920, Math.max(160, Math.round(width) || 320));
        // the last picture, so that nothing is black for a second
        for (const key of Object.keys(page.tiles)) if (!before[key] && this.runs.get(key)?.last && socket.readyState === 1) socket.send(this.runs.get(key).last);
        if (page.big !== big) {
            page.big = big;
            page.big_told = null;
            this._tellBig(socket, page);
        }
        this._look();
    }

    /**
     * Keeps what the owner wrote to a test, with the picture they saw, and mails it. With the id of one that did not go out, that one is sent again.
     * @param {Object} seen - what was on the screen when they began to write, with the picture as `jpeg`, or null
     */
    async say({ id = null, key, text, seen = null, ...told_test }) {
        let entry = id ? this.feedback.entries.find(kept => kept.id === id) : null;
        if (id && !entry) throw new Error('This note is not known any more.');
        // a page that was opened before the server was replaced may still mark a moment first, and send the words with its id
        const added = entry && String(text ?? '').trim();
        if (added && added !== entry.text) {
            if (this.feedback.isUnsent(id)) entry.text = added;
            else entry = null;
        }
        if (!entry) {
            if (!String(text ?? '').trim()) throw new Error('There are no words to send.');
            const known = this.runs.get(key);
            const moment = seen && whatWasSeen(seen);
            const note = { at: moment?.at ?? Date.now(), text: String(text), moment };
            if (known?.view) {
                const { view, run, now } = known;
                const { port, token, ...told } = run;
                entry = this.feedback.keep({
                    ...note, test: { key, about: view.about, part: moment?.part ?? view.part, whose: view.whose, session: view.session, why: view.why, machine: view.machine, command: (run.command ?? []).join(' ') },
                    more: { key, run: told, now },
                });
            } else {
                // the test is gone from the list, and what was written to it is not. Which one it was the page still knows
                const words = (name) => told_test[name] ? String(told_test[name]).slice(0, 400) : null;
                entry = this.feedback.keep({
                    ...note, test: { key: String(key ?? '').slice(0, 400), about: words('about') ?? 'A test that is gone from the page', part: moment?.part ?? null, whose: words('whose'), session: words('session'), why: words('why'), machine: words('machine'), command: '' },
                    more: { key },
                });
            }
        }
        const sending = this.feedback.send(entry.id);
        this._tellFeedback();
        await sending;
        this._tellFeedback();
        return entry;
    }

    // ---- films ----

    /** Everything about a film: when each frame shows, its notes and what came back. */
    film(id) {
        const film = this.films.get(id);
        if (!film) return null;
        this._mail().catch(() => {});
        const { file: _, was_at: __, ...known } = film;
        const notes = this.films.notes(id);
        const letters = this.feedback.entries.filter(entry => entry.film?.id === id && (!this.feedback.isUnsent(entry.id) || notes.some(note => note.letter === entry.id))).map(({ id: letter, state, problem, answers, at }) => ({ id: letter, state, problem, answers, at }));
        return { ...known, notes, letters };
    }

    /** What a page does with the notes of a film. */
    async noteFilm(id, what, { note, pictures }) {
        const film = this.films.get(id);
        if (!film) throw new Error('This film is not there any more.');
        if (what === 'keep') return { note: this.films.keep(film, note, pictures) };
        if (what === 'drop') return this.films.drop(id, note.id) ?? {};
        if (what === 'put-back') return this.films.putBack(id) ?? {};
        if (what !== 'send') throw new Error('Not known');
        // a letter that did not go out is written anew, since its notes may be changed or deleted by now
        const notes = this.films.notes(id).filter(entry => !entry.letter || this.feedback.isUnsent(entry.letter));
        if (!notes.length) throw new Error('There is no new note to send.');
        const files = this.films.pictures(id, notes);
        const told = notes.map(({ from, to, from_s, to_s, text, lines }, i) => ({ from, to, from_s, to_s, text, lines, pictures: files.map(({ name }) => name).filter(name => name.startsWith(`note-${i + 1}-`)) }));
        const text = notes.length === 1 ? notes[0].text : `${notes.length} notes to a film: ${notes.map(entry => entry.text).filter(words => words).join(' / ')}`;
        const { id: letter } = this.feedback.keep({ at: Date.now(), text, test: { about: `Film: ${film.name}`, part: null }, files,
            film: { id, name: film.name, file: this.films.lastingFile(film), was_at: film.was_at ?? film.file, gone: !!film.gone, frames: film.times.length, notes: told } });
        this.films.sent(id, notes.map(kept => kept.id), letter);
        for (const { id: old, film: its } of [...this.feedback.entries]) if (old !== letter && its?.id === id && this.feedback.isUnsent(old)) this.feedback.replace(old, letter);
        const sending = this.feedback.send(letter);
        this._tellFeedback();
        const sent = await sending;
        this._tellFeedback();
        return { state: sent?.state, problem: sent?.problem };
    }
}

/** Serves the page. Only for browsers on this computer that opened it from here. */
export function serve(wall, port) {
    const server = http.createServer((req, res) => {
        answer(req, res).catch(error => {
            if (!res.headersSent) res.writeHead(400, HEADERS);
            res.end(error.message);
        });
    });
    const hosts = () => [`127.0.0.1:${server.address().port}`, `localhost:${server.address().port}`];
    // another page in the browser can send requests here, and a name that points to this computer would be in Host
    const ours = (req, must_say) => hosts().includes(req.headers.host) && (req.headers.origin ? hosts().some(host => req.headers.origin === `http://${host}`) : !must_say);

    async function said(req, most) {
        const parts = [];
        let length = 0;
        for await (const part of req) {
            length += part.length;
            if (length > most) throw new Error('too long');
            parts.push(part);
        }
        return JSON.parse(Buffer.concat(parts).toString());
    }

    async function answer(req, res) {
        const { pathname } = new URL(req.url, 'http://127.0.0.1');
        const json = (value) => res.writeHead(200, { ...HEADERS, 'content-type': 'application/json' }).end(JSON.stringify(value));
        if (!ours(req, req.method !== 'GET')) return res.writeHead(403).end();
        if (req.method === 'POST' && pathname === '/feedback') {
            const { id, state, problem } = await wall.say(await said(req, MOST_BODY));
            return json({ id, state, problem });
        }
        const [, what, one, two] = pathname.split('/').map(decodeURIComponent);
        if (req.method === 'POST' && what === 'films') return json(await wall.noteFilm(one, two, await said(req, MOST_NOTE)));
        if (req.method !== 'GET') return res.writeHead(405).end();
        const jpeg = (body) => body ? res.writeHead(200, { ...HEADERS, 'content-type': 'image/jpeg' }).end(body) : res.writeHead(404, HEADERS).end();
        if (FILES[pathname]) {
            const [name, type] = FILES[pathname];
            return res.writeHead(200, { ...HEADERS, 'content-type': `${type}; charset=utf-8` }).end(readFileSync(path.join(here, 'page', name)));
        }
        if (what === 'films') {
            if (!one) return json(wall.films.list());
            const film = two === 'video' ? wall.films.get(one) : wall.film(one);
            if (film && !(two === 'video' && film.gone)) return two === 'video' ? sendFilm(req, res, film, HEADERS) : json(film);
        }
        if (what === 'kept' && wall.feedback.entries.some(({ id, picture }) => id === one && picture)) return jpeg(readFileSync(path.join(wall.feedback.dir, one, 'picture.jpg')));
        return res.writeHead(404, HEADERS).end();
    }

    const sockets = new WebSocketServer({ noServer: true, maxPayload: 100000, perMessageDeflate: false });
    server.on('upgrade', (req, socket, head) => {
        socket.on('error', () => {}); // whoever is refused may be gone before the answer
        const connect = { '/live': page => wall.connect(page), '/video': page => wall.video.connect(page) }[req.url];
        if (!connect || !ours(req, true)) return socket.end(`HTTP/1.1 ${connect ? '401 Unauthorized' : '404 Not Found'}\r\n\r\n`);
        sockets.handleUpgrade(req, socket, head, connect);
    });
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => resolve(server));
    });
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
    const port = Number(process.env.TEST_WALL_PORT ?? 8600);
    const far = (process.env.TEST_WALL_FAR ?? 'nzxt').split(',').filter(name => name);
    serve(new Wall({ machines: [new Here(), ...far.map(name => new Far(name))] }), port).then(
        () => console.log(`All running tests: http://127.0.0.1:${port}`),
        error => {
            console.error(error.code === 'EADDRINUSE' ? `The page runs already: http://127.0.0.1:${port}` : error.message);
            process.exit(1);
        });
}
