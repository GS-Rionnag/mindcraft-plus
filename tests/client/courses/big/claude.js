// The real model in place of the stand-in, for the few filmed days that the owner allowed: three on one day of the calendar, over all agents, and
// 60 questions in each. It asks through the class of the bot's own brain, so through the installed Claude Code and the owner's plan.

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { ClaudeCode } from '../../../../src/models/claude_code.js';

export const MODEL = 'claude-haiku-5-5';
export const MOST_QUESTIONS = 60;
export const MOST_DAYS = 3;
const FAILURES = 3; // in a row, after which it is no use to go on
const FAILED = 'My brain disconnected, try again.'; // what the class says then

/** The class of the bot's brain with the program that the remote tool gives, and without anything of the owner in what it says of an error. */
export class Claude extends ClaudeCode {
    constructor() {
        super(MODEL);
    }
    async _run(...request) {
        const { cli } = this;
        this.cli = process.env.MINDCRAFT_CLAUDE ?? cli;
        try {
            return await super._run(...request);
        } catch (error) {
            error.message = withoutOwner(error.message);
            throw error;
        } finally {
            this.cli = cli; // it names this when it finds no program, and the other is a path
        }
    }
}

/** Without home folders and e-mail addresses: Claude Code itself tells the model the address of the account, and what it says is in the film. */
export const withoutOwner = (text) => text.replace(/(\/home\/|\/Users\/|\b[a-z]:[\\/]+Users[\\/]+)[^\\/\s:"'`]+/gi, '~').replace(/[^\s@<>"'`(),;:]+@[^\s@<>"'`(),;:]+\.[^\s@<>"'`(),;:.]+/g, '(an address)');

/**
 * Asks the real model, for serve() of brain.js.
 * @param {(why: string) => void} stop - is told when nothing more will be asked, and the day has to end.
 * @returns {{think: function(Object[]): Promise<{text, by}>, used: {questions, seconds, failed}}}
 */
export function realBrain(stop, { model = new Claude(), most = MOST_QUESTIONS } = {}) {
    const used = { questions: 0, seconds: 0, failed: 0 };
    let in_a_row = 0;
    const think = async ([system, ...turns]) => {
        const by = model.model_name;
        if (used.questions >= most || in_a_row >= FAILURES) return { text: 'I stop here.', by: 'nobody' };
        used.questions++;
        const began = Date.now();
        const text = withoutOwner(await model.sendRequest(turns, system.content));
        used.seconds += (Date.now() - began) / 1000;
        in_a_row = text === FAILED ? in_a_row + 1 : 0;
        if (in_a_row) used.failed++;
        // not signed in, or not there: nobody tries another way
        if (model.problem) in_a_row = FAILURES;
        if (in_a_row >= FAILURES) stop(model.problem ? withoutOwner(model.problem) : `Claude did not answer ${FAILURES} times`);
        else if (used.questions >= most) stop(`asked ${most} questions`);
        return { text, by };
    };
    return { think, used };
}

// ---- the count, which all agents of this computer share ----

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
        if (days.some(day => day.run === run)) throw new Error(`There is a day ${run} already.`);
        // null until it is known: one that broke off counts
        days.push({ date, run, model: MODEL, questions: null, seconds: null, result: null });
    });
}

/** Writes down what a day has used. */
export function settle(file, run, { questions, seconds, result }) {
    change(file, days => Object.assign(days.find(day => day.run === run), { questions, seconds: Math.round(seconds), result }));
}
