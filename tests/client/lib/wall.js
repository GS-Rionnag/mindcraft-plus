// Tells the page that shows all running tests (tests/wall/README.md) what this test is about and what it does now.
//
// A test says about(), part() and doing(). Sections, checks, commands to the bot and its reports are told by the rest of the
// library. It is written to a small file, and a server on this computer only gives pictures and the state of the game to
// the page. Nothing is drawn or asked while nobody looks, and nothing that goes wrong here may be noticed by the test.

import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const dir = path.join(process.env.MINDCRAFT_TESTS_DIR || path.join(tmpdir(), 'mindcraft-plus-tests'), 'tests');
const file = path.join(dir, `${Date.now()}-${process.pid}.json`);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const token = randomBytes(16).toString('hex');
const WRITE_MS = 300;
const KEPT_FILES = 150;
const KEPT_CHECKS = 200;
const KEPT_MESSAGES = 40;
const FRESH_MS = 250; // a state of the game the test asked for itself is not asked for again

/** The commit of this folder, if it was made for one, as each run on another computer has one. Of any other the page finds it itself. */
function ownCommit() {
    try {
        const git = readFileSync(path.join(root, '.git'), 'utf8').match(/^gitdir: (.+)/)[1].trim();
        return readFileSync(path.join(path.resolve(root, git), 'HEAD'), 'utf8').match(/^[0-9a-f]{40}/)?.[0] ?? null;
    } catch { return null; }
}

const test = {
    pid: process.pid, run: process.env.CLIENT_TEST_RUN ?? null, sent_by: process.env.TEST_RUN_ID || null, slot: process.env.CLIENT_TEST_SLOT ?? null, root, commit: ownCommit(), args: process.argv.slice(1),
    by: process.env.TEST_RUN_BY || process.env.ORCA_AGENT_SESSION_ID || null, for: process.env.TEST_RUN_FOR || null, why: process.env.TEST_RUN_WHY || null,
    began: Date.now(), ended: null, code: null, port: null, token,
    about: null, part: null, section: null, doing: null, passed: 0, failed: 0, checks: [],
};
const now = { task: null, waits_for: null, messages: [] };
let started = false;
let timer = null;
let game = null; // {status, look, screenshots}, once there is a game

const quietly = (work) => (...args) => {
    try {
        return work(...args);
    } catch { /* the page is not worth a failed test */ }
};

function write() {
    clearTimeout(timer);
    timer = null;
    writeFileSync(file, JSON.stringify(test));
}

function begin() {
    if (started) return;
    started = true;
    mkdirSync(dir, { recursive: true });
    for (const old of readdirSync(dir).sort().slice(0, -KEPT_FILES)) unlinkSync(path.join(dir, old));
    process.on('exit', quietly(code => {
        Object.assign(test, { ended: Date.now(), code, port: null });
        write();
    }));
}

function changed() {
    quietly(begin)();
    timer ??= setTimeout(quietly(write), WRITE_MS).unref();
}

const short = (text, most = 400) => String(text ?? '').slice(0, most);

/**
 * What the bot tries to do in the whole test, in one plain sentence for someone who does not read code.
 * @param {{tool: boolean}} options - tool: it checks a tool, and not how the bot plays. The page leaves it out until asked.
 */
export function about(text, { tool = null } = {}) {
    Object.assign(test, { about: short(text), tool });
    changed();
}

/**
 * Which part of the test begins. All but n and of can be left out.
 * @param {{n, of, name, about, attempt, commit}} part - n counts from 1. about is a plain sentence. attempt, when several ways to do the
 *   same thing are tried: {name, by, score, best}, which says which way this is, whose, and how it stands against the best.
 *   commit is the version of the bot that plays, when it is not the one of this folder.
 */
export function part({ n, of, name = null, about: text = null, attempt = null, commit = null }) {
    test.part = { n, of, name: name && short(name, 80), about: text && short(text), attempt, commit, began: Date.now() };
    test.section = null;
    test.doing = null;
    changed();
}

/** What happens at this moment, in a few plain words, such as "The owner presses a key". It holds until the next. */
export function doing(text) {
    test.doing = text && short(text, 200);
    changed();
}

/** The library's own: a section began. */
export function sectionBegan(name) {
    test.section = short(name, 200);
    test.doing = null;
    changed();
}

/** The library's own: a check was made. */
export function checked(what, ok, detail) {
    test[ok ? 'passed' : 'failed']++;
    test.checks.push({ at: Date.now(), what: short(what), ok: !!ok, detail: short(detail) });
    // what failed is kept longest
    if (test.checks.length > KEPT_CHECKS) test.checks.splice(Math.max(0, test.checks.findIndex(check => check.ok)), 1);
    changed();
}

/** The library's own: what the test waits for. Returns a function for when it is over. */
export function waitsFor(what) {
    now.waits_for = what;
    return () => { if (now.waits_for === what) now.waits_for = null; };
}

/** What the bot was told to do, as the name and params of a task. Null when it is over. */
export function task(name, params = {}) {
    now.task = name && { name, params, at: Date.now() };
}

/** What somebody said: who is bot, owner or report, for what a task came to. */
export function said(who, text) {
    if (!text) return;
    now.messages.push({ at: Date.now(), who, text: short(text, 600) });
    if (now.messages.length > KEPT_MESSAGES) now.messages.shift();
}

/** Tells the page of each task a TaskRunner runs, for tests that have one of their own. */
export function watchRunner(runner) {
    const run = runner.run.bind(runner);
    runner.run = async (name, params, ...rest) => {
        task(name, params);
        try {
            const result = await run(name, params, ...rest);
            said('report', result.message);
            return result;
        } finally {
            task(null);
        }
    };
}

// ---- what the page asks for while somebody looks ----

async function state() {
    const { last } = game;
    if (!last.answer || Date.now() - last.at > FRESH_MS) await game.status();
    const { said: _, outside_focus: __, ...status } = game.last.answer ?? {};
    return { ...now, status };
}

let shot = null; // the picture being made, when the game cannot give small ones

/** A picture the old way: the game writes one of the whole window to a file. */
async function screenshot() {
    const at = path.join(game.screenshots, 'wall.png');
    const before = (() => { try { return statSync(at).mtimeMs; } catch { return 0; } })();
    await game.look('screenshot', { name: 'wall.png' });
    for (let tries = 0; tries < 40; tries++) {
        await new Promise(resolve => { setTimeout(resolve, 25); });
        try {
            const picture = statSync(at).mtimeMs > before && readFileSync(at);
            // it is whole when the end mark of a PNG is there
            if (picture && picture.subarray(-8, -4).toString('latin1') === 'IEND') return picture;
        } catch { /* it is being written */ }
    }
    return null;
}

let small_ones = true; // whether the game has the op view

async function picture(width, fps) {
    if (small_ones) {
        try {
            const { jpeg, n } = await game.look('view', { width, fps });
            return jpeg ? { type: 'image/jpeg', n, body: Buffer.from(jpeg, 'base64') } : null;
        } catch (error) {
            if (!/unknown op/.test(error.message)) throw error;
            small_ones = false;
        }
    }
    shot ??= screenshot().finally(() => { shot = null; });
    const body = await shot;
    return body && { type: 'image/png', body };
}

async function answer(req, res) {
    // a web page can reach this port too, but not with the token, and browsers say which page it is
    if (req.headers.origin !== undefined || req.headers.authorization !== token) return res.writeHead(403).end();
    const url = new URL(req.url, 'http://127.0.0.1');
    try {
        if (url.pathname === '/now') {
            res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(await state()));
        } else {
            const got = await picture(Number(url.searchParams.get('width')) || 320, Number(url.searchParams.get('fps')) || 1);
            if (got) res.writeHead(200, { 'content-type': got.type, 'x-n': String(got.n ?? '') }).end(got.body);
            else res.writeHead(204).end();
        }
    } catch {
        res.writeHead(503).end(); // the game is starting, or gone
    }
}

/**
 * The library's own: from now on the page can look into the game.
 * @param {{status, last, look, screenshots}} access - status() asks for the state and leaves it in last, look(op, params) asks for
 *   something else without ending the game when it does not answer, screenshots is the folder they go to.
 */
export const showGame = quietly(access => {
    if (game || process.env.TEST_WALL === '0') return;
    game = access;
    const server = createServer((req, res) => { answer(req, res).catch(() => res.destroy()); });
    server.on('error', () => {});
    server.listen(0, '127.0.0.1', () => {
        test.port = server.address().port;
        changed();
    });
    server.unref();
});
