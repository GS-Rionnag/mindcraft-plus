import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import path from 'path';
import { format } from 'util';
import { History } from '../agent/history.js';
import { SelfPrompter } from '../agent/self_prompter.js';
import { KeptStops } from './kept_stops.js';
import { SEE_ALL_FOLDER } from './see_all_folder.js';

/**
 * What the brain knows and is busy with, which is another for each vision mode: the conversation and the memory made of it,
 * the goal, the timers, what it did lately, its last look, and what a stop cut off. ClientAgent has these as fields of
 * its own, and finds the mind for them by the turn that asks.
 *
 * There is one mind for sight. While see-all is on it is parked: nothing is added to it, and what it saves is as it
 * was. Each time see-all is switched on it gets a new mind, which is gone for good after that: what still reaches it from a
 * model that answers late goes nowhere.
 */
export class Mind {
    constructor(see_all = false) {
        this.see_all = see_all;
        this.gone = false;
        this.parked = null; // {goal, goes_on, timers, stopped} while the other mode is on
        this.kept = null; // KeptStops of its own, for see-all
        this.system_prompt = '';
    }

    /** Has a history write down this mind and no other, and nothing at all once the mind is gone. */
    tie(history, agent) {
        const mind = this;
        history.agent = {
            name: agent.name,
            get prompter() { return agent.prompter; },
            get timers() { return mind.parked?.timers ?? mind.timers; },
            get self_prompter() {
                if (!mind.parked) return mind.self_prompter;
                const { goal, goes_on } = mind.parked;
                return { state: goes_on ? 1 : 0, prompt: goal, isStopped: () => !goes_on };
            },
        };
        for (const [name, allowed] of [['add', () => !mind.gone && !mind.parked], ['save', () => !mind.gone], ['appendFullHistory', () => !mind.gone]]) {
            const original = history[name].bind(history);
            history[name] = async (...args) => { if (allowed()) await original(...args); };
        }
        return history;
    }
}

const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };

/**
 * Deletes all that can be deleted. A program can hold a file or the folder, such as a terminal that was opened in it: that
 * must not end the agent, nor save the other files.
 */
function removeAll(folder) {
    const attempt = (work) => {
        try {
            work();
        } catch (err) {
            if (err.code !== 'ENOENT') console.error(`Could not delete all that see-all wrote: ${err.code}.`);
        }
    };
    attempt(() => {
        for (const entry of readdirSync(folder, { withFileTypes: true })) {
            const file = path.join(folder, entry.name);
            if (entry.isDirectory()) removeAll(file);
            else attempt(() => rmSync(file, { force: true, recursive: true, maxRetries: 3, retryDelay: 50 })); // it retries only with recursive
        }
    });
    attempt(() => rmSync(folder, { force: true, recursive: true, maxRetries: 3, retryDelay: 50 }));
}

/** What see-all has on disk: one folder for the see-all that is on, or was when the process ended. */
export class SeeAllFolder {
    constructor(bot_folder) {
        this.path = `${bot_folder}/${SEE_ALL_FOLDER}`;
        this.file = `${this.path}/mode.json`;
        this.mode = readJson(this.file); // {id, since, ran: {task: times}}
    }

    /**
     * Makes the mind for a see-all. @returns {{mind: Mind, known: boolean}} known when the folder is of this very see-all, as after
     * a restart of the process. Then there is a history to load, once this is the mind that is on: loading prints it.
     */
    open(id, agent, take_up) {
        const known = take_up && this.mode?.id === id;
        if (!known) {
            this.remove();
            this.mode = { id, since: Date.now(), ran: {} };
        }
        mkdirSync(`${this.path}/histories`, { recursive: true });
        this._write();
        const mind = new Mind(true);
        const history = new History({ name: `${agent.name}/${SEE_ALL_FOLDER}` });
        history.name = agent.name;
        history.full_history_fp = `${this.path}/histories/all.json`;
        if (!existsSync(history.full_history_fp)) writeFileSync(history.full_history_fp, '[]');
        mind.history = mind.tie(history, agent);
        mind.self_prompter = new SelfPrompter(agent);
        mind.timers = [];
        mind.player_messages = [];
        mind.player_message_timer = null;
        mind.kept = new KeptStops(`${this.path}/stopped.json`);
        return { mind, known };
    }

    ran(name) {
        if (!this.mode) return;
        this.mode.ran[name] = (this.mode.ran[name] ?? 0) + 1;
        this._write();
    }

    log(text) {
        if (!this.mode) return;
        try {
            appendFileSync(`${this.path}/output.log`, text + '\n');
        } catch { /* whoever prints something must not fail by it, and it must not be printed anywhere else */ }
    }

    /**
     * Deletes everything of it. @returns {string | null} what to tell the sight mind about it, in which there can be nothing
     * that was learned: no place, no name, and nothing anybody wrote. Null when there was none.
     */
    remove() {
        const { mode } = this;
        this.mode = null;
        removeAll(this.path);
        if (!mode) return null;
        const ran = Object.entries(mode.ran).map(([name, times]) => `${name} (${times} time${times === 1 ? '' : 's'})`).join(', ');
        const minutes = Math.max(1, Math.round((Date.now() - mode.since) / 60000));
        return `For about ${minutes} minute${minutes === 1 ? '' : 's'} the owner had you in see-all, another mode in which you had a conversation of its own. That is over, and you do not know what you ` +
            `were told or saw there. ${ran ? `Your body did these tasks in that time: ${ran}.` : 'Your body did nothing in that time.'} So you can be in another place and carry other things than before.`;
    }

    _write() {
        writeFileSync(this.file, JSON.stringify(this.mode));
    }
}

/**
 * Keeps what see-all knows out of what the process prints, which goes to output.log and stays there. While the mind that prints
 * is one of see-all, it goes to a log in the folder of that instead, and once that mind is gone nowhere.
 * @param {function(): Mind} mindNow
 */
export function divertConsole(mindNow, folder) {
    for (const level of ['log', 'info', 'debug', 'warn', 'error', 'trace']) {
        const print = console[level].bind(console);
        console[level] = (...args) => {
            const mind = mindNow();
            if (!mind?.see_all) return print(...args);
            if (!mind.gone) folder.log(`${new Date().toISOString()} ${level}: ${format(...args)}`);
        };
    }
}
