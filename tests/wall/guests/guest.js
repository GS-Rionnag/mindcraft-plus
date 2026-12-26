// The page for people the owner has invited: that for everyone, and they can write to it.  http://127.0.0.1:8611/guest/
//
// Usage: start.mjs starts it, after npm ci --ignore-scripts in this folder. By itself it answers only at /guest/: films and what is live come
//        from public.js under the same name, so to try it both are needed behind one address (router.js).
//        TEST_GUEST_PORT=8611  TEST_GUEST_DIR, the folder it shares with the owner's page (box.js)
//
// It is the only program that takes words from the internet. It writes them into its box and does nothing else: it calls nobody (lock.js),
// starts nothing and reads nothing private (guestFlags in public_start.js). README.md in the folder above says how it is kept safe.

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Limits } from '../public_limits.js';
import { Box, Told } from './box.js';
import { lock } from './lock.js';
import { MOST } from './notes.js';
import { SignIn } from './sign_in.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const TICK_MS = 250;
const HEADERS = {
    'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-resource-policy': 'same-origin',
    'x-robots-tag': 'noindex, noarchive', 'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()', 'cache-control': 'no-store',
};
// few people write here, and each of them slowly
const FEW = { visitor: { per_s: 2, most: 60 }, all: { per_s: 60, most: 600 }, word_bytes: { per_s: 300e3, most: 2e6 }, visitor_words: { per_s: 20e3, most: 400e3 }, refusal_bytes: { per_s: 20e3, most: 100e3 }, visitors: 5000 };
const WRONG = 'This did not work. Try again.';
const RESTS = 'Writing is switched off at the moment. You can still watch.';

/** The page: that for everyone, with what writes in place of what only shows. */
export function guestFiles() {
    const everyone = path.join(here, '..', 'public');
    const files = new Map(), read = (folder, name) => readFileSync(path.join(folder, name), 'utf8');
    const add = (name, type, body) => {
        const address = `/guest/${name.replace('.', `-${createHash('sha256').update(body).digest('hex').slice(0, 12)}.`)}`;
        files.set(address, { type, body: Buffer.from(body), keep: true });
        return address;
    };
    const style = add('style.css', 'text/css', read(everyone, 'style.css')), more = add('guest.css', 'text/css', read(path.join(here, 'page'), 'guest.css'));
    const icon = add('icon.svg', 'image/svg+xml', read(everyone, 'icon.svg')), app = add('app.js', 'text/javascript', read(everyone, 'app.js'));
    const script = add('guest.js', 'text/javascript', read(path.join(here, 'page'), 'guest.js').replace("'./app.js'", `'${app}'`));
    const html = read(everyone, 'index.html').replace('<link rel="stylesheet" href="/style.css">', `<link rel="stylesheet" href="${style}">\n<link rel="stylesheet" href="${more}">`).replace('/icon.svg', icon).replace('/app.js', script);
    files.set('/guest/', { type: 'text/html', body: Buffer.from(html) });
    return files;
}

const only = (value, fields) => !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(field => fields.includes(field));

/** What a page may ask for: the fields it may send, and what is done with them. Nothing else is understood. */
export const ASKS = {
    '/guest/me': { fields: [], does: ({ who }) => who ? { name: who.name, paused: who.paused } : { name: null } },
    '/guest/notes': { fields: [], signed: true, does: ({ box, who }) => ({ paused: who.paused, notes: box.notes(who.id).slice(0, 100).map(({ id, at, text, place, state, answers, coming }) => ({ id, at, text, place, state, answers, coming })) }) },
    '/guest/look': { fields: ['invite'], does: ({ sign, said }) => ({ name: sign.invited(said.invite).guest.name }) },
    '/guest/join': { fields: ['invite'], does: ({ sign, said, at }) => sign.join(said.invite, at) },
    '/guest/joined': { fields: ['invite', 'answer'], cookie: true, does: ({ sign, said, at }) => sign.joined(said.invite, said.answer, at) },
    '/guest/enter': { fields: [], does: ({ sign, at }) => sign.enter(at) },
    '/guest/entered': { fields: ['answer'], cookie: true, does: ({ sign, said, at }) => sign.entered(said.answer, at) },
    '/guest/leave': { fields: [], cookie: true, does: ({ sign, headers }) => sign.leave(headers) },
    '/guest/write': { fields: ['note'], signed: true, does: ({ box, who, said }) => ({ id: box.put(who.id, said.note) }) },
};

/** @param {{hosts: string[]}} options - the names the page is reached under. Only on this PC it may be without https. */
export function serveGuests(box, port, { hosts = (process.env.TEST_PUBLIC_HOSTS ?? 'mindcraft.rionnag.net').split(','), limits = new Limits(FEW), clock = Date.now, locked = false } = {}) {
    const sign = new SignIn(box, clock), files = guestFiles();
    const odd = error => { if (process.env.TEST_WALL_DEBUG) console.error(error); };

    function send(req, res, visitor, status, type, body, more = {}) {
        const data = Buffer.from(body);
        if (!limits.words(visitor, 1000 + data.length)) return refuse(res);
        res.writeHead(status, { ...HEADERS, 'content-type': `${type}; charset=utf-8`, 'content-length': data.length, ...more }).end(req.method === 'HEAD' ? undefined : data);
    }
    const refuse = (res) => {
        res.sendDate = false;
        res.writeHead(503, { 'retry-after': 60, 'cache-control': 'no-store', connection: 'close', 'content-length': 0 }).end();
    };
    const say = (req, res, visitor, status, words) => send(req, res, visitor, status, 'text/plain', words, req.method === 'POST' && !req.complete ? { connection: 'close' } : {});

    async function read(req) {
        const parts = [];
        let length = 0;
        for await (const part of req) {
            length += part.length;
            if (length > MOST.body) throw new Told('This is too long.');
            parts.push(part);
        }
        return JSON.parse(Buffer.concat(parts).toString('utf8'));
    }

    async function answer(req, res) {
        const visitor = limits.ask(req.headers);
        if (!visitor) return refuse(res);
        const nothing = () => say(req, res, visitor, 404, 'There is nothing here.');
        const { host } = req.headers;
        if (!hosts.includes(host)) return nothing();
        if (['GET', 'HEAD'].includes(req.method)) {
            // the page is there also while writing is off, and says so itself
            const file = files.get(req.url);
            return file ? send(req, res, visitor, 200, file.type, file.body, file.keep ? { 'cache-control': 'public, max-age=2592000, immutable' } : {}) : nothing();
        }
        const ask = req.method === 'POST' && Object.hasOwn(ASKS, req.url) ? ASKS[req.url] : null;
        if (!ask) return nothing();
        const rp = host.replace(/:\d+$/, ''), origin = `${rp === 'localhost' ? 'http' : 'https'}://${host}`;
        // another page in the guest's browser may not write in their name
        if (req.headers.origin !== origin || req.headers['content-type'] !== 'application/json' || Number(req.headers['content-length'] ?? Infinity) > MOST.body) return say(req, res, visitor, 403, WRONG);
        if (!box.on) return say(req, res, visitor, 503, RESTS);
        try {
            const said = await read(req);
            if (!box.on) return say(req, res, visitor, 503, RESTS); // it can be switched off while a slow one speaks
            if (!only(said, ask.fields)) throw new Error('not known');
            const who = sign.who(req.headers);
            if (ask.signed && !who) return say(req, res, visitor, 401, 'You are not signed in any more.');
            if (req.url === '/guest/write' && who.paused) throw new Told('Writing is paused for you at the moment.');
            const got = await ask.does({ box, sign, who, said, at: { rp, origin }, headers: req.headers });
            return send(req, res, visitor, 200, 'application/json', ask.cookie ? '{}' : JSON.stringify(got), ask.cookie ? { 'set-cookie': got } : {});
        } catch (error) {
            odd(error);
            return say(req, res, visitor, 400, error instanceof Told ? error.message : WRONG);
        }
    }

    const server = http.createServer({ maxHeaderSize: 16 * 1024, headersTimeout: 5000, requestTimeout: 10000, keepAliveTimeout: 100000, connectionsCheckingInterval: 2000 }, (req, res) => {
        req.on('error', () => {});
        res.on('error', () => {});
        answer(req, res).catch(error => {
            odd(error);
            res.destroy();
        });
    });
    server.maxConnections = 300;
    server.setTimeout(120000, socket => socket.destroy());
    server.on('clientError', (error, socket) => socket.destroy());
    server.on('checkExpectation', (req, res) => refuse(res));
    const timer = setInterval(() => {
        box.refresh();
        limits.forget();
    }, TICK_MS);
    server.on('close', () => clearInterval(timer));
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
            if (locked) lock(server); // before the first word from outside
            resolve(server);
        });
    });
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
    const port = Number(process.env.TEST_GUEST_PORT ?? 8611);
    try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* then as all others */ }
    serveGuests(new Box(process.env.TEST_GUEST_DIR), port, { locked: true }).then(() => console.log(`The page for guests: http://127.0.0.1:${port}/guest/`), error => {
        console.error(error.code === 'EADDRINUSE' ? `It runs already: http://127.0.0.1:${port}` : error.message);
        process.exit(1);
    });
}
