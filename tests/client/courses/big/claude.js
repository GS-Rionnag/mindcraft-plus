// The real model in place of the stand-in, for the few filmed days that the owner allowed: three on one day of the calendar, over all agents, with
// 60 questions in each at most and 90 in all. It asks through the class of the bot's own brain, so through the installed Claude Code and the owner's plan.

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { ClaudeCode } from '../../../../src/models/claude_code.js';

export const MODEL = 'claude-haiku-5-5';
export const MOST_QUESTIONS = 60;
export const MOST_DAYS = 3;
export const MOST_IN_ALL = 90; // questions on one day of the calendar
const FAILURES = 3; // in a row, after which it is no use to go on
const FAILED = 'My brain disconnected, try again.'; // what the class says then
const ANSWER_S = 65; // the wrapper of there.mjs ends the program after 60. A day counts as stuck after 90

/** The class of the bot's brain with the program that the remote tool gives, and without anything of the owner in what it says of an error. */
export class Claude extends ClaudeCode {
    constructor() {
        super(MODEL);
        this.reason = null; // why the last question had no answer
    }
    async _run(...request) {
        const { cli } = this;
        this.cli = process.env.MINDCRAFT_CLAUDE ?? cli;
        this.reason = null;
        try {
            return await super._run(...request);
        } catch (error) {
            error.message = withoutOwner(error.message);
            // the wrapper is always there, and says by its code what the program would
            if (/\(exit code 127\)/.test(error.message)) error.code = 'ENOENT';
            this.reason = /\(exit code (124|137)\)/.test(error.message) ? 'nothing came within a minute' : error.message.slice(0, 300);
            throw error;
        } finally {
            this.cli = cli; // it names this when it finds no program, and the other is a path
        }
    }
}

// ---- what is the owner's, out of all that Claude says ----
// Claude Code itself tells the model the address of its account. The class asks the model not to use it, and this is for when it does.

const NO = '\\s@<>"\'`(),;:!?\\\\\\[\\]{}%'; // is in no address that is written as one
const WORD = '[a-z0-9][\\w+-]*';
const DOT = '(?:\\.|\\s*[\\[({<]\\s*dot\\s*[\\])}>]\\s*|\\s+dot\\s+)';
const NAME = `${WORD}(?:${DOT}${WORD})*`;
const ENDINGS = '(?:com|org|net|edu|gov|io|ai|dev|app|me|co|uk|de|nl|fr|eu|ch|at|se|no|dk|fi|es|it|pl|ca|au|nz|in|jp|us|info|gg|xyz)';
const ADDRESSES = [
    new RegExp(`([^${NO}]+)(?:@|%40|\\\\u0040|&#64;|\uff20)[^${NO}]*[^${NO}.]`, 'gi'),
    new RegExp(`(${NAME})(?:\\s*@\\s*|\\s*[\\[({<]\\s*at\\s*[\\])}>]\\s*)${WORD}(?:${DOT}${WORD})*${DOT}[a-z]{2,}\\b`, 'gi'),
    // "at" is a common word, so here the end has to look like that of an address
    new RegExp(`(${NAME})\\s+at\\s+${WORD}(?:${DOT}${WORD})*(?:\\.${ENDINGS}|\\s*[\\[({<]\\s*dot\\s*[\\])}>]\\s*[a-z]{2,}|\\s+dot\\s+[a-z]{2,})\\b`, 'gi'),
];
const FOLDERS = /((?:\\?\/)(?:home|Users)\\?\/|\b[a-z]:[\\/]+Users[\\/]+)[^\\/\s:"'`]+/gi;
const SHORTEST = 4; // letters of a name that is cut out wherever it stands. Shorter ones are parts of common words

/** Finds a name in any capitals, and however its parts are put together. */
function finder(name) {
    const parts = name.split(/[^\p{L}\p{N}]+/u).filter(part => part);
    if (parts.join('').length < SHORTEST) return null;
    return new RegExp(parts.join('(?:[\\s._+-]*|\\s+dot\\s+)'), 'giu');
}

const names = new Set(); // what stood before the @ of an address that was said: from then on it goes out alone too

/**
 * Without home folders, e-mail addresses in any way of writing them, and names of the owner that are known.
 * @param {string[]} known - names. there.mjs gives those of the user of that machine, which are no secret there.
 */
export function withoutOwner(text, known = (process.env.MINDCRAFT_CLAUDE_NAMES ?? '').split('\n')) {
    let clean = text.replace(FOLDERS, '~');
    for (const address of ADDRESSES) {
        clean = clean.replace(address, (_, name) => {
            names.add(name.replace(/\s*[[({<]?\bdot\b[\])}>]?\s*/gi, '.'));
            return '(an address)';
        });
    }
    for (const name of [...known, ...names]) {
        const found = finder(name);
        if (found) clean = clean.replace(found, '(a name)');
    }
    return clean;
}

/**
 * Takes names out of the results of a day that came back. Those of this PC are not told to the other machine, so this can only be done here.
 * @returns {string[]} the files in which one stood
 */
export function cleanResults(dir, known) {
    return readdirSync(dir, { recursive: true }).filter(name => /\.(json|jsonl|log|txt)$/.test(name)).filter(name => {
        const file = path.join(dir, name);
        const text = readFileSync(file, 'utf8');
        const clean = known.map(finder).filter(found => found).reduce((text, found) => text.replace(found, '(a name)'), text);
        if (clean !== text) writeFileSync(file, clean);
        return clean !== text;
    });
}

/**
 * Asks the real model, for serve() of brain.js. The stand-in never takes over: what Claude does not answer, nobody does.
 * @param {(why: string) => void} stop - is told when nothing more will be asked, and the day has to end.
 * @returns {{think: function(Object[]): Promise<{text, by, failed}>, total: function(): {questions, seconds, failed, reason}}} failed: why
 *   there is no answer. total: up to now, and a question that still waits counts as failed.
 */
export function realBrain(stop, { model = new Claude(), most = Number(process.env.MINDCRAFT_CLAUDE_MOST) || MOST_QUESTIONS, seconds = ANSWER_S } = {}) {
    const used = { questions: 0, seconds: 0, failed: 0, reason: null };
    let in_a_row = 0, waits = null;
    const think = async ([system, ...turns]) => {
        if (used.questions >= most || in_a_row >= FAILURES) return { text: 'I stop here.', by: 'nobody', failed: 'it is not asked any more' };
        used.questions++;
        const began = waits = Date.now();
        let late;
        const text = await Promise.race([model.sendRequest(turns, system.content), new Promise(resolve => { late = setTimeout(resolve, seconds * 1000, null); })]);
        clearTimeout(late);
        waits = null;
        used.seconds += (Date.now() - began) / 1000;
        const failed = text === null ? 'nothing came within a minute' : text === FAILED ? withoutOwner(model.problem ?? model.reason ?? 'it is not known why') : null;
        in_a_row = failed ? in_a_row + 1 : 0;
        if (failed) Object.assign(used, { failed: used.failed + 1, reason: failed });
        // not signed in, or not there: nobody tries another way
        if (failed && model.problem) in_a_row = FAILURES;
        if (in_a_row >= FAILURES) stop(model.problem ? failed : `Claude did not answer ${FAILURES} times: ${failed}`);
        else if (used.questions >= most) stop(`Claude had asked its ${most} questions`);
        return failed ? { text: FAILED, by: 'nobody', failed } : { text: withoutOwner(text), by: model.model_name };
    };
    const total = () => waits === null ? { ...used } : { ...used, seconds: used.seconds + (Date.now() - waits) / 1000, failed: used.failed + 1, reason: 'the day ended before the answer came' };
    return { think, total };
}

// ---- the count, which all agents of this computer share. there.mjs counts once more, as every day begins there ----

/** The day of the calendar here, not in Greenwich. */
export const dateOf = (when) => `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')}`;

const read = (file) => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];

/** Changes the file while nobody else can. One that cannot be had is an error, and never a reason to go on without counting. */
function change(file, how) {
    mkdirSync(path.dirname(file), { recursive: true });
    const lock = `${file}.lock`;
    let held;
    try {
        held = openSync(lock, 'wx');
    } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        throw new Error(`Somebody else writes ${file} now, or ended while they did. Try again, and delete ${lock} if it stays.`);
    }
    try {
        const days = read(file);
        const result = how(days);
        writeFileSync(`${file}.new`, JSON.stringify(days, null, 1));
        renameSync(`${file}.new`, file);
        return result;
    } finally {
        closeSync(held);
        rmSync(lock, { force: true });
    }
}

/** Takes one of the days of today, before anything is asked. A day in which nothing was asked in the end does not count. */
export function book(file, { run, now = new Date() }) {
    return change(file, days => {
        const date = dateOf(now);
        const today = days.filter(day => day.date === date && day.questions !== 0);
        if (today.length >= MOST_DAYS) throw new Error(`Claude has played ${today.length} days today: ${today.map(day => day.run).join(', ')}. The owner allowed ${MOST_DAYS}.`);
        // one of which it is not known may have asked them all
        const asked = today.reduce((sum, day) => sum + (day.questions ?? MOST_QUESTIONS), 0);
        if (asked >= MOST_IN_ALL) throw new Error(`Claude has asked ${asked} questions today. The owner allowed ${MOST_IN_ALL}.`);
        if (days.some(day => day.run === run)) throw new Error(`There is a day ${run} already.`);
        // null until it is known: one that broke off counts
        days.push({ date, run, model: MODEL, questions: null, seconds: null, result: null });
    });
}

/** Writes down what a day has used. */
export function settle(file, run, { questions, seconds, failed = 0, reason = null, result }) {
    change(file, days => Object.assign(days.find(day => day.run === run), { questions, seconds: Math.round(seconds), failed, reason, result }));
}
