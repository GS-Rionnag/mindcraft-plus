// The page that shows every test that runs, live. For this computer only: http://127.0.0.1:8600
//
// Usage: npm run wall            TEST_WALL_FAR=nzxt,other  computers to look at through ssh, none if empty
//
// README.md here says how it works. While no page is open it does nothing at all.

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from 'canvas';
import { WebSocketServer } from 'ws';
import { Feedback } from './feedback.js';
import { Films, sendFilm } from './films.js';
import { foundIn, reportOf, reportPicture } from './findings.js';
import { Far, Here } from './machines.js';
import { LiveVideo } from './video.js';
import { workspaces } from './orca.js';
import { cleanJpeg } from './public_films.js';
import { PublicSwitch } from './public_switch.js';
import { GuestBox } from './guest_box.js';
import { Recordings } from './recordings.js';
import { Wishes, commitAt } from './wishes.js';
import { commandWords, keyWords, withoutGame, momentWords, outcome, partWords } from './words.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SCAN_MS = 1000;
const WHO_MS = 60000;
const MAIL_MS = 15000;
const LEFT_OPEN_MS = 20000; // a page that is loaded again finds everything still there
const TILE = { fps: 1, now_ms: 1000 };
const BIG = { fps: 12, now_ms: 250 };
const SMALL = { width: 640, ms: 950 }; // for the public page, whatever the owner looks at
const MOST_TILES = 1000;
const SLOW_LINK = 512 * 1024; // bytes on the way to a page, above which it gets no more pictures
const FILES = { '/live': ['index.html', 'text/html'], '/page.js': ['page.js', 'text/javascript'], '/page.css': ['page.css', 'text/css'],
    '/film': ['film.html', 'text/html'], '/film.js': ['film.js', 'text/javascript'], '/film.css': ['film.css', 'text/css'], '/make.js': ['make.js', 'text/javascript'], '/video.js': ['video.js', 'text/javascript'], '/seen.js': ['seen.js', 'text/javascript'], '/notes.js': ['notes.js', 'text/javascript'],
    '/asked': ['asked.html', 'text/html'], '/asked.js': ['asked.js', 'text/javascript'], '/public.js': ['public.js', 'text/javascript'], '/guests.js': ['guests.js', 'text/javascript'],
    '/findings.js': ['findings.js', 'text/javascript'], '/findings.css': ['findings.css', 'text/css'], '/markdown.js': ['markdown.js', 'text/javascript'], '/study': ['study.html', 'text/html'], '/study.js': ['study.js', 'text/javascript'] };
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
    constructor({ machines = [new Here()], feedback = new Feedback(), who = workspaces, films = new Films(), recordings = new Recordings(), wishes = new Wishes(), for_all = null, guests = null } = {}) {
        this.machines = machines;
        this.feedback = feedback;
        this.who = who;
        this.films = films;
        this.recordings = recordings;
        this.wishes = wishes;
        this.for_all = for_all; // what of it the public page may show. Only the program itself gives it, so that no test writes into the owner's settings
        this.guests = guests; // the invited people (guest_box.js), by the same rule
        this.mail_at = 0;
        this.video = new LiveVideo(this);
        this.runs = new Map(); // key: {machine, run, now, view, watched}
        this.order = [];
        this.pages = new Map(); // socket: {tiles: {key: width}, big: key, told: what it was told of each run}
        this.places = []; // workspaces and their agents
        this.timers = [];
        this.closing = null;
        this.scanned = false; // whether it is known what runs
        this.learns = new Set(); // machines whose versions are being looked up
        this.sends = new Map(); // film: its letter that is being made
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
            this.for_all?.places(this.places);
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
            this.scanned = false;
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
        if (got) this.scanned = true;
        if (this.scanned) this._tellRuns();
        this._look();
        this._learnVersions(machine).catch(() => {});
    }

    /** Looks the versions up after the runs are told, since git takes its time for many. */
    async _learnVersions(machine) {
        if (this.learns.has(machine)) return;
        this.learns.add(machine);
        try {
            for (const entry of [...this.runs.values()]) {
                // of those that ended only the one that is open: there are many, and git is asked for each
                if (entry.machine !== machine || entry.run.state !== 'runs' && ![...this.pages.values()].some(({ big }) => big === entry.key)) continue;
                const before = JSON.stringify(entry.version);
                try { await this._learnVersion(entry); } catch (error) { if (process.env.TEST_WALL_DEBUG) console.error(error); }
                if (JSON.stringify(entry.version) === before) continue;
                entry.view = this._view(entry);
                this._tellRuns();
            }
        } finally { this.learns.delete(machine); }
    }

    /** Finds which version of the bot a run plays, and what of the owner's wishes is in it. */
    async _learnVersion(entry) {
        const { run, machine } = entry;
        const { about, parts, every } = commandWords(run.command ?? [], run.root);
        if (!(run.game ?? !withoutGame(run.command))) return;
        const { test } = run;
        // the code may be another than that of the folder it is started in, when versions are compared. What a folder of another computer was at, only that one knows
        const here_now = machine.name === 'here' && (!run.where || run.where === 'here');
        const commit = test?.part?.commit ?? (here_now ? await commitAt(run.root ?? test?.root, run.started) : null) ?? test?.commit ?? run.commit ?? null;
        const text = every ? null : [test?.about ?? about, ...parts, test?.part?.name, test?.part?.about].filter(words => words).join(' ');
        entry.version = await this.wishes.of(commit, text);
    }

    /** Whose run it is: the workspace, the agent and what it works on. */
    _whose({ by, for: for_whom, whose, root, why }) {
        // what the run says itself first. An agent may also run a copy of the code that lies in some other folder
        const place = this.places.find(({ name, path: at }) => for_whom && name && [name, path.basename(at)].some(text => whoseName(text) === whoseName(for_whom)))
            ?? this.places.find(({ agents }) => by && agents.some(({ id }) => id === by))
            ?? this.places.find(({ path: at }) => at && (root && folder(at) === folder(root) || whose && whoseName(path.basename(at)) === whose));
        const agent = place?.agents.find(({ id }) => id === by) ?? place?.agents.find(({ works, does }) => works && does) ?? place?.agents.find(({ does }) => does);
        // a copy of the code in some folder, started by nobody Orca knows, has only the name of that folder. Before Orca has
        // answered nobody is known, and that says nothing
        const name = place?.name ?? (this.places.length && for_whom && for_whom !== 'other' ? `folder ${for_whom}` : null);
        return { whose: name && name.replaceAll(/[_-]+/g, ' '), session: by ?? agent?.id ?? null, why: why ?? agent?.does ?? null };
    }

    _view({ key, machine, run, now, version = null }) {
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
            game: run.game ?? !withoutGame(run.command), sees: run.live || machine.windows && !elsewhere ? 'live' : run.shot_at ? 'shot' : null, told: !!(run.test || run.log?.lines.length), video: givesVideo(machine, run), version, ...ended,
            // for the public page: whether the queue started it, and whether about is said by the test or its command, not by the agent
            by_queue: run.placed === true || /^\d{13}-\d+$/.test(run.id), about_told: !!run.test?.about || !vague,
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
            for (const [socket, page] of this.pages) if (page.tiles[entry.key] && !page.small && socket.readyState === 1 && socket.bufferedAmount < SLOW_LINK) socket.send(entry.last);
            if ([...this.pages.values()].some(page => page.small && page.tiles[entry.key]) && Date.now() - (entry.small_at ?? 0) >= SMALL.ms) {
                entry.small_at = Date.now();
                // by what came and not by what was asked for: a game draws one width for all, also for another page that looks at it
                const picture = !(cleanJpeg(body)?.width <= SMALL.width) ? Buffer.concat([size, head, await small(body, SMALL.width)]) : entry.last;
                for (const [socket, page] of this.pages) if (page.small && page.tiles[entry.key] && socket.readyState === 1 && socket.bufferedAmount < SLOW_LINK) socket.send(picture);
            }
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
        if (this.scanned) this._tellRuns(); // before that it would say that nothing runs
        socket.on('message', data => {
            // whatever comes must not end the server
            try {
                const { look } = JSON.parse(data.toString()) ?? {};
                if (look) this._pageLooks(socket, page, { tiles: look.tiles ?? {}, big: look.big ?? null, small: look.small });
            } catch (error) { if (process.env.TEST_WALL_DEBUG) console.error(error); }
        });
        socket.on('close', () => {
            this.pages.delete(socket);
            this._sleepSoon();
        });
        socket.on('error', () => {});
    }

    /** @param {{tiles: Object<string, number>, big, small}} look - the runs in view with the width of their pictures, and the open one. small: one a second is enough. */
    _pageLooks(socket, page, { tiles = {}, big = null, small: only_small = false }) {
        const before = page.tiles;
        page.small = only_small === true;
        page.tiles = {};
        // also those that are not known yet: a page says it once, and another computer may answer later than that
        for (const [key, width] of Object.entries(tiles).slice(0, MOST_TILES)) page.tiles[key] = Math.min(1920, Math.max(160, Math.round(width) || 320));
        // the last picture, so that nothing is black for a second
        for (const key of Object.keys(page.tiles)) if (!before[key] && !page.small && this.runs.get(key)?.last && socket.readyState === 1) socket.send(this.runs.get(key).last);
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
                    ...note, test: { key, about: view.about, about_told: view.about_told, by_queue: view.by_queue, part: moment?.part ?? view.part, whose: view.whose, session: view.session, why: view.why, machine: view.machine, command: (run.command ?? []).join(' ') },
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

    // ---- films: runs that were filmed, and loose ones ----

    /** All of them, runs first: {id, name, at, seconds, notes, unsent, run, latest, best}. */
    filmList() {
        const { latest, best } = this.recordings.shown();
        const runs = this.recordings.list().map(({ id, name, at, end }) => {
            const notes = this.recordings.notes(id);
            return { id, name, at, seconds: end, notes: notes.length, unsent: notes.filter(note => this._isNew(note)).length, run: true, latest: id === latest, best: id === best };
        });
        return [...runs, ...this.films.list().map(film => ({ ...film, unsent: film.notes && this.films.notes(film.id).filter(note => this._isNew(note)).length, run: false }))];
    }

    /** Whether the big run was played yet. A trial only shows what the page can do. */
    hasBigRun() { return this.recordings.list().some(({ run }) => !run.trial); }

    /** A film, and who keeps its notes: {film, keeper}. */
    _film(id) {
        for (const keeper of [this.recordings, this.films]) {
            const film = keeper.get(id);
            if (film) return { film, keeper };
        }
        return null;
    }

    /** The film whose file has something beside it that an agent wrote, for a film that is still there. One that was made again has that of another. */
    _besides({ run, file, found_at }) { return run ? file : found_at ?? null; }

    /** Everything about a film: when each frame shows, its notes and what came back. */
    async film(id) {
        const found = this._film(id);
        if (!found) return null;
        this._mail().catch(() => {});
        const { file: _, was_at: __, kept: ___, found_at: ____, run, ...known } = found.film;
        // what the owner said to a note and nobody got
        const unsent = this.feedback.entries.filter(entry => entry.note && this.feedback.isUnsent(entry.id));
        const notes = found.keeper.notes(id).map(note => ({ ...note, not_sent: unsent.filter(entry => note.number && String(entry.note.number) === String(note.number)).map(({ id: letter, problem }) => ({ id: letter, problem })) }));
        const letters = this.feedback.entries.filter(entry => entry.film?.id === id && (!this.feedback.isUnsent(entry.id) || notes.some(note => note.letter === entry.id))).map(({ id: letter, state, problem, answers, at }) => ({ id: letter, state, problem, answers, at }));
        // older and gone are told for each, since the page puts one film over the other
        const beside = this._besides(found.film);
        return { older: null, gone: false, ...known, notes, letters, found: beside && foundIn(beside, found.film.end), run: run ? this.recordings.about(found.film) : null, version: await this._filmVersion(found.film) };
    }

    /** One whose letter did not go out counts as new: it can be changed, and goes with the next letter. */
    _isNew({ letter }) { return !letter || this.feedback.isUnsent(letter); }

    /** What of the owner's wishes is in the version a film shows. */
    _filmVersion({ name, run, commit = null, about = null }) {
        if (run) return this.wishes.of(run.commit ?? null); // it does everything
        const text = `${name} ${about ?? ''}`;
        // of a film whose name says nothing, nobody knows what it leaves out
        return this.wishes.of(commit, this.wishes.names(text) ? text : null);
    }

    /** What a page does with a film and its notes. */
    async noteFilm(id, what, { note, pictures, number, state, text }) {
        if (what === 'answer') return this._answer(number, state, text); // the film of an old note may be gone
        const found = this._film(id);
        if (!found) throw new Error('This film is not there any more.');
        const { film, keeper } = found;
        if (film.run && ['keep', 'drop'].includes(what)) {
            const before = keeper.notes(id).find(entry => entry.id === String(note?.id));
            if (before?.letter && this._isNew(before)) keeper.sent(id, [before.id], null);
        }
        if (what === 'keep') return { note: keeper.keep(film, note, pictures) };
        if (what === 'drop') return keeper.drop(id, note.id) ?? {};
        if (what === 'put-back') return keeper.putBack(id) ?? {};
        if (what === 'best' && film.run) return this.recordings.setBest(id) ?? {};
        if (what !== 'send') throw new Error('Not known');
        // two pages may ask for it at once, and both get the answer of the one letter. A note that was kept too late for it gets a letter of its own
        while (this.sends.has(id)) {
            const sent = await this.sends.get(id);
            if (sent.state !== 'sent' || !keeper.notes(id).some(entry => this._isNew(entry))) return sent;
        }
        this.sends.set(id, this._sendNotes(id, film, keeper).finally(() => this.sends.delete(id)));
        return await this.sends.get(id);
    }

    async _sendNotes(id, film, keeper) {
        // the clips come first, since they take a second each and the owner may change a note meanwhile. The letter has what stands there then
        const packed = new Map(); // number: when that note was kept
        for (;film.run;) {
            const fresh = keeper.notes(id).filter(entry => this._isNew(entry) && packed.get(entry.number) !== entry.at);
            if (!fresh.length) break;
            for (const { number, at } of fresh) packed.set(number, at);
            await this.recordings.pack(id, fresh.map(({ number }) => number));
        }
        // a letter that did not go out is written anew, since its notes may be changed or deleted by now
        const notes = keeper.notes(id).filter(entry => this._isNew(entry));
        if (!notes.length) throw new Error('There is no new note to send.');
        const files = keeper.pictures(id, notes);
        const told = notes.map(({ from, to, from_s, to_s, text: words, lines, finding, number: name, chapter, rows }, i) => ({ from, to, from_s, to_s, text: words, lines, finding, number: name, chapter, rows,
            pictures: files.map(file => file.name).filter(file => file.startsWith(`note-${name ?? i + 1}-`)) }));
        const summary = notes.length === 1 ? notes[0].text : `${notes.length} notes to a film: ${notes.map(entry => entry.text).filter(words => words).join(' / ')}`;
        const { id: letter } = this.feedback.keep({ at: Date.now(), text: summary, test: { about: `Film: ${film.name}`, part: null }, files,
            film: { id, name: film.name, frames: film.times.length, notes: told, ...film.run ? { file: film.file, run: { id, commit: film.run.commit } }
                : { file: this.films.lastingFile(film), was_at: film.was_at ?? film.file, gone: !!film.gone } } });
        keeper.sent(id, notes.map(kept => kept.id), letter);
        for (const { id: old, film: its } of [...this.feedback.entries]) if (old !== letter && its?.id === id && this.feedback.isUnsent(old)) this.feedback.replace(old, letter);
        const sent = await this._mailOut(letter);
        if (sent?.state === 'sent' && film.run) this.recordings.arrived(id, letter);
        return { state: sent?.state, problem: sent?.problem };
    }

    async _mailOut(letter) {
        const sending = this.feedback.send(letter);
        this._tellFeedback();
        const sent = await sending;
        this._tellFeedback();
        return sent;
    }

    /** What the owner says to a note that came back. It is kept, whether the mail goes out or not. */
    async _answer(number, state, text) {
        const { note, dir } = this.recordings.mayAnswer(number, state, text);
        // the letter first: if it cannot be written, the note stays as it was and can be answered again
        const entry = this.feedback.keep({ at: Date.now(), text: String(text ?? ''), test: { about: `Note ${number}: ${note.text.slice(0, 80)}`, part: null }, note: { number, state, text: note.text, dir } });
        try { this.recordings.answer(number, state, text); } catch (error) {
            this.feedback.replace(entry.id, null);
            throw error;
        }
        try { await this._mailOut(entry.id); } catch { /* it stands in the entry, and the page shows it at the note */ }
        return { state: entry.state, problem: entry.problem };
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

    /** What / shows. */
    const mainPage = () => wall.hasBigRun() ? '/film' : '/live';

    async function answer(req, res) {
        const { pathname } = new URL(req.url, 'http://127.0.0.1');
        const json = (value) => res.writeHead(200, { ...HEADERS, 'content-type': 'application/json' }).end(JSON.stringify(value));
        if (!ours(req, req.method !== 'GET')) return res.writeHead(403).end();
        if (req.method === 'POST' && pathname === '/feedback') {
            const { id, state, problem } = await wall.say(await said(req, MOST_BODY));
            return json({ id, state, problem });
        }
        const [, what, one, two, three, name] = pathname.split('/').map(decodeURIComponent);
        if (pathname === '/public' && wall.for_all) {
            if (req.method === 'POST') await wall.for_all.change(await said(req, MOST_BODY), wall);
            return json({ ...wall.for_all.told(wall), main: mainPage() });
        }
        if (pathname === '/guests' && wall.guests) {
            const got = req.method === 'POST' ? await wall.guests.change(await said(req, MOST_NOTE)) : null;
            return json({ ...wall.guests.told(), ...got });
        }
        if (req.method === 'POST' && what === 'films') return json(await wall.noteFilm(one, two, await said(req, MOST_NOTE)));
        if (req.method !== 'GET') return res.writeHead(405).end();
        const jpeg = (body) => body ? res.writeHead(200, { ...HEADERS, 'content-type': 'image/jpeg' }).end(body) : res.writeHead(404, HEADERS).end();
        const page = pathname === '/' ? mainPage() : pathname;
        if (FILES[page]) {
            const [file, type] = FILES[page];
            return res.writeHead(200, { ...HEADERS, 'content-type': `${type}; charset=utf-8` }).end(readFileSync(path.join(here, 'page', file)));
        }
        if (pathname === '/wishes') return json(wall.wishes.groups());
        if (what === 'changed') return json(wall.recordings.changed({ all: one === 'all' }));
        if (what === 'films') {
            if (!one) return json(wall.filmList());
            if (two === 'video') {
                const found = wall._film(one);
                if (found && !found.film.gone) return sendFilm(req, res, found.film, HEADERS);
            } else if (two === 'note') {
                const file = wall.recordings.file(one, three, name);
                if (file?.endsWith('.mp4')) return sendFilm(req, res, { file, size: statSync(file).size }, HEADERS);
                if (file) return res.writeHead(200, { ...HEADERS, 'content-type': file.endsWith('.png') ? 'image/png' : 'image/jpeg' }).end(readFileSync(file));
            } else if (two === 'report') {
                const film = wall._film(one)?.film;
                const beside = film && wall._besides(film);
                if (beside && three) {
                    const file = reportPicture(beside, film.end, three);
                    if (file) return res.writeHead(200, { ...HEADERS, 'content-type': 'image/png' }).end(readFileSync(file));
                } else {
                    const text = beside && reportOf(beside, film.end);
                    if (text !== null && text !== undefined) return json({ name: film.name, text });
                }
            } else {
                const film = await wall.film(one);
                if (film) return json(film);
            }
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
    const wall = new Wall({ machines: [new Here(), ...far.map(name => new Far(name))], for_all: new PublicSwitch() });
    wall.guests = new GuestBox(wall);
    serve(wall, port).then(
        () => {
            // only the one that has the port. Whatever is wrong with the guests, it says so and the rest of the page goes on
            wall.guests.start();
            console.log(`Films of the bot: http://127.0.0.1:${port}   Running tests: http://127.0.0.1:${port}/live`);
        },
        error => {
            console.error(error.code === 'EADDRINUSE' ? `The page runs already: http://127.0.0.1:${port}` : error.message);
            process.exit(1);
        });
}
