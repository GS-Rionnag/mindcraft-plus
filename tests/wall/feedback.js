// What the owner says about a moment of a test: kept in a folder of its own, and mailed to the Home chat of the bot that
// looks after the project, which passes it to the agent whose test it is.

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { Mailbox } from './orca.js';

const BOT = process.env.TEST_WALL_BOT || 'bot:mindcraft+';
const folder = process.env.TEST_WALL_FEEDBACK || path.join(process.env.LOCALAPPDATA || path.join(homedir(), '.local/share'), 'mindcraft-plus-tests', 'feedback');
const SHOWN = 40;
const MOST_TEXT = 4000;

const clock = (at) => new Date(at).toLocaleString('sv-SE'); // 2026-12-25 15:42:10
const line = (text) => String(text ?? '').replaceAll(/\s+/g, ' ').trim();

/** The mail to the bot. */
export function letter(entry, dir) {
    const { test, moment } = entry;
    const rows = [
        entry.text ? `The owner watched a test on the page with all tests and says:\n\n"${entry.text}"` : 'The owner watched a test on the page with all tests and marked a moment as wrong, without a word to it.',
        '',
        `Test: ${line(test.about)}`,
        test.part && `Part: ${line([test.part.n && `${test.part.n} of ${test.part.of}`, test.part.name, test.part.about].filter(part => part).join(', '))}`,
        `When: ${clock(entry.at)}${moment?.old ? ' (the picture is the last one the test had made, and older)' : ''}`,
        moment?.doing && `What went on: ${line(moment.doing)}${moment.keys?.length ? `. Held: ${moment.keys.join(', ')}` : ''}`,
        `Whose: workspace ${test.whose ?? 'not known'}${test.session ? `, agent orca_session_id:${test.session}` : ''}${test.why ? `, working on "${line(test.why)}"` : ''}`,
        `Where: ${test.machine}. Command: ${line(test.command).slice(0, 500)}`,
        '',
        `Pictures of the moment and the seconds before, and everything known about it: ${dir}`,
        '',
        'Please pass this to the agent whose test it is. Reply to this message with what comes of it: the owner reads your reply on the page, so write it for them, in plain words.',
    ];
    return rows.filter(row => typeof row === 'string').join('\n');
}

export class Feedback {
    constructor(dir = folder, mailbox = null) {
        this.dir = dir;
        this.entries = [];
        try {
            for (const name of readdirSync(dir).sort().slice(-SHOWN)) {
                try { this.entries.push(JSON.parse(readFileSync(path.join(dir, name, 'feedback.json'), 'utf8'))); } catch { /* not one of ours */ }
            }
        } catch { /* none yet */ }
        this.box_file = path.join(dir, 'mailbox.json');
        let handle = null;
        try { ({ handle } = JSON.parse(readFileSync(this.box_file, 'utf8'))); } catch { /* none yet */ }
        this.mailbox = mailbox ?? new Mailbox(handle);
    }

    _save(entry) {
        writeFileSync(path.join(this.dir, entry.id, 'feedback.json'), JSON.stringify(entry, null, 2));
    }

    /**
     * Keeps a moment.
     * @param {Object} test - what is known about the test
     * @param {{at, body, doing, keys}} moment - what was on the screen, or null
     * @param {Object[]} before - moments before it
     */
    keep({ at, text = '', test, moment = null, before = [], more = {} }) {
        const id = `${clock(Date.now()).replaceAll(/[: ]/g, '-')}-${Math.random().toString(36).slice(2, 6)}`;
        const dir = path.join(this.dir, id);
        mkdirSync(dir, { recursive: true });
        if (moment) writeFileSync(path.join(dir, 'picture.jpg'), moment.body);
        before.forEach(({ at: when, body }) => writeFileSync(path.join(dir, `before-${Math.round((at - when) / 1000)}s.jpg`), body));
        writeFileSync(path.join(dir, 'test.json'), JSON.stringify(more, null, 2));
        const { body: _, ...known } = moment ?? {};
        const entry = { id, at, text: text.trim().slice(0, MOST_TEXT), test, moment: moment && known, picture: !!moment, state: 'kept', problem: null, message: null, answers: [] };
        this.entries.push(entry);
        this.entries.splice(0, Math.max(0, this.entries.length - SHOWN));
        this._save(entry);
        return entry;
    }

    /** Mails a kept moment. What goes wrong is in the entry, and it can be sent again. */
    async send(id, text = null) {
        const entry = this.entries.find(kept => kept.id === id);
        if (!entry || !['kept', 'failed'].includes(entry.state)) return entry ?? null;
        if (text !== null) entry.text = String(text).trim().slice(0, MOST_TEXT);
        entry.state = 'sending';
        const dir = path.join(this.dir, id);
        const file = path.join(dir, 'message.md');
        writeFileSync(file, letter(entry, dir));
        const about = line(entry.text || entry.test.about).replaceAll(/["'`$%!\\]/g, '');
        try {
            entry.message = await this.mailbox.send(BOT, `The owner on a test: ${about.length > 70 ? `${about.slice(0, 67)}...` : about}`, file);
            writeFileSync(this.box_file, JSON.stringify({ handle: this.mailbox.handle }));
            Object.assign(entry, { state: 'sent', sent: Date.now(), problem: null });
        } catch (error) {
            Object.assign(entry, { state: 'failed', problem: error.message });
        }
        this._save(entry);
        return entry;
    }

    /** Whether an answer may come. After a week nobody waits. */
    get waits() {
        return this.entries.some(({ state, sent }) => state === 'sent' && Date.now() - sent < 7 * 24 * 3600 * 1000);
    }

    /** Looks for answers. Returns whether there are new ones. */
    async look() {
        let found = false;
        for (const { id, thread, text, at } of await this.mailbox.mail()) {
            const entry = this.entries.find(({ message }) => message && message === thread);
            if (!entry || entry.answers.some(answer => answer.id === id)) continue;
            entry.answers.push({ id, text, at, seen: Date.now() });
            this._save(entry);
            found = true;
        }
        return found;
    }
}
