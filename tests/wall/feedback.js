// What the owner says about a moment of a test: kept in a folder of its own, and mailed to the Home chat of the bot that
// looks after the project, which passes it to the agent whose test it is.

import { copyFileSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Mailbox } from './orca.js';

const BOT = process.env.TEST_WALL_BOT || 'bot:mindcraft+';
const folder = process.env.TEST_WALL_FEEDBACK || path.join(process.env.LOCALAPPDATA || path.join(homedir(), '.local/share'), 'mindcraft-plus-tests', 'feedback');
const NOTE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'note.mjs');
const SHOWN = 40;
const MOST_TEXT = 20000;
const UNSENT = ['kept', 'failed'];

const clock = (at) => new Date(at).toLocaleString('sv-SE'); // 2026-12-25 15:42:10
const line = (text) => String(text ?? '').replaceAll(/\s+/g, ' ').trim();

const seconds = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;

/** The mail to the bot about stretches of a film. */
function filmLetter({ film }, dir) {
    const { run } = film;
    return [
        `The owner watched a film of the bot on the page with all tests and wrote ${film.notes.length === 1 ? 'a note' : `${film.notes.length} notes`} to it.`,
        '',
        `Film: ${film.file}`,
        ...run ? [`Run: ${run.id}, commit ${run.commit ?? 'not known'}. Each note has a folder there, notes/<number>/, with note.md (what the bot did, tick by tick), ticks.tsv, clip.mp4 and pictures.`] : [],
        ...film.was_at && film.was_at !== film.file ? [`That is a copy that stays as the owner saw it. It was made from ${film.was_at}, which may hold a newer film by now.`] : [],
        ...film.gone ? ['The file is gone, or holds another film by now. The frames are those of the film the owner saw.'] : [],
        `It has ${film.frames} frames, counted from 0. Times are from its start, in minutes and seconds.`,
        ...film.notes.flatMap(({ from, to, from_s, to_s, text, lines, pictures, number, chapter, rows }, i) => [
            '',
            `${number ? `Note ${number}` : i + 1}. ${from === to ? `Frame ${from}, at ${seconds(from_s)}` : `From frame ${from} to ${to}, ${seconds(from_s)} to ${seconds(to_s)}`}${text ? `:\n"${text}"` : ', without a word to it.'}`,
            ...chapter ? [`Chapter: ${chapter}. Rows ${rows.join(' to ')}.`] : [],
            ...lines.length ? [`The owner drew on the picture: ${pictures.length ? pictures.join(', ') : `frame ${[...new Set(lines.map(({ frame }) => frame))].join(', ')}`}`] : [],
        ]),
        '',
        `The pictures with the drawings, and the notes as data (feedback.json), are in ${dir}`,
        '',
        ...run ? [
            'Within ten minutes, say for each note what you saw, why it is so and what will be different, in three plain sentences. The owner reads it at the note:',
            `node "${NOTE}" <number> understood "<text>" [--picture <file>]`,
            'Later the same with changing, look (with --run <id of the newer run>) or kept.',
        ] : ['Please pass this to the agent whose work the film shows. Reply to this message with what comes of it: the owner reads your reply on the page, so write it for them, in plain words.'],
    ].join('\n');
}

const SAID = { good: 'Good', not_yet: 'Not yet', not_meant: 'Not what I meant' };

/** The mail to the bot when the owner says something to a note that came back. */
function answerLetter({ note, text }) {
    return [
        `The owner says to note ${note.number}: ${SAID[note.state]}${text ? `:\n"${text}"` : '.'}`,
        '',
        `Their note was: "${line(note.text)}"`,
        `Everything about it is in ${note.dir}`,
        ...note.state === 'good' ? [] : ['', `Say what you make of it: node "${NOTE}" ${note.number} understood "<text>"`],
    ].join('\n');
}

/** The mail to the bot. */
export function letter(entry, dir) {
    if (entry.note) return answerLetter(entry);
    if (entry.film) return filmLetter(entry, dir);
    const { test, moment } = entry;
    const rows = [
        entry.text ? `The owner watched a test on the page with all tests and says:\n\n"${entry.text}"` : 'The owner watched a test on the page with all tests and marked a moment as wrong, without a word to it.',
        '',
        `Test: ${line(test.about)}`,
        test.part && `Part: ${line([test.part.n && `${test.part.n} of ${test.part.of}`, test.part.name, test.part.about].filter(part => part).join(', '))}`,
        `When: ${clock(entry.at)}${moment?.old ? ' (the picture is the last one the test had made, and older)' : ''}`,
        moment?.doing && `What went on: ${line(moment.doing)}${moment.keys?.length ? `. Held: ${moment.keys.join(', ')}` : ''}`,
        `Whose: workspace ${test.whose ?? 'not known'}${test.session ? `, agent orca_session_id:${test.session}` : ''}${test.why ? `, working on "${line(test.why)}"` : ''}`,
        `Where: ${test.machine ?? 'not known'}${test.command ? `. Command: ${line(test.command).slice(0, 500)}` : ''}`,
        test.key && `The run: ${line(test.key)}`,
        '',
        entry.picture ? `Pictures of the moment and the seconds before, and everything known about it: ${dir}` : `There is no picture of the moment. What is known about it: ${dir}`,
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
            for (const name of readdirSync(dir).sort()) {
                try { this.entries.push(JSON.parse(readFileSync(path.join(dir, name, 'feedback.json'), 'utf8'))); } catch { /* not one of ours */ }
            }
        } catch { /* none yet */ }
        this.entries = this.entries.filter(({ state }) => state !== 'replaced');
        for (const entry of this.entries) if (entry.state === 'sending') Object.assign(entry, { state: 'failed', problem: 'the page was closed while it was being sent. It may have arrived' });
        this._forgetOld();
        this.mailbox = mailbox ?? new Mailbox(path.join(dir, 'mailbox.json'));
    }

    _save(entry) {
        const file = path.join(this.dir, entry.id, 'feedback.json');
        writeFileSync(`${file}.new`, JSON.stringify(entry, null, 2));
        renameSync(`${file}.new`, file); // so that a crash leaves the old words
    }

    /** The list gets no longer than it can be read, but what is not sent stays in it. */
    _forgetOld() {
        let more = this.entries.length - SHOWN;
        this.entries = this.entries.filter(({ state }) => more <= 0 || state !== 'sent' || more-- <= 0);
    }

    /** Whether it still waits to be sent. */
    isUnsent(id) { return this.entries.some(entry => entry.id === id && UNSENT.includes(entry.state)); }

    /** Takes one that was not sent out of the list, because another one says the same. Its folder stays. */
    replace(id, by) {
        const entry = this.entries.find(kept => kept.id === id);
        if (!entry) return;
        this.entries = this.entries.filter(kept => kept !== entry);
        this._save({ ...entry, state: 'replaced', by });
    }

    /**
     * Keeps a moment.
     * @param {Object} test - what is known about the test
     * @param {{at, body, doing, keys}} moment - what was on the screen, or null
     * @param {Object[]} before - moments before it
     * @param {Object} film - instead of a moment: {id, file, frames, notes, run}, the notes to a film, with files to put beside them
     * @param {Object} note - instead of a moment: {number, state, text, dir}, what the owner says to a note that came back
     */
    keep({ at, text = '', test, moment = null, before = [], more = {}, film = null, note = null, files = [] }) {
        const id = `${clock(Date.now()).replaceAll(/[: ]/g, '-')}-${Math.random().toString(36).slice(2, 6)}`;
        const dir = path.join(this.dir, id);
        mkdirSync(dir, { recursive: true });
        if (moment) writeFileSync(path.join(dir, 'picture.jpg'), moment.body);
        before.forEach(({ at: when, body }) => writeFileSync(path.join(dir, `before-${Math.round((at - when) / 1000)}s.jpg`), body));
        writeFileSync(path.join(dir, 'test.json'), JSON.stringify(more, null, 2));
        for (const { name, file } of files) copyFileSync(file, path.join(dir, name));
        const { body: _, ...known } = moment ?? {};
        const entry = { id, at, text: text.trim().slice(0, MOST_TEXT), test, moment: moment && known, picture: !!moment, ...film && { film }, ...note && { note }, state: 'kept', problem: null, message: null, answers: [] };
        this._save(entry);
        this.entries.push(entry);
        this._forgetOld();
        return entry;
    }

    /** Mails a kept moment. What goes wrong is in the entry, and it can be sent again. */
    async send(id, text = null) {
        const entry = this.entries.find(kept => kept.id === id);
        if (!entry || !UNSENT.includes(entry.state)) return entry ?? null;
        if (text !== null) entry.text = String(text).trim().slice(0, MOST_TEXT);
        entry.state = 'sending';
        const dir = path.join(this.dir, id);
        const file = path.join(dir, 'message.md');
        // written down before anything can go wrong with the mail
        try {
            this._save(entry);
            writeFileSync(file, letter(entry, dir));
        } catch (error) {
            Object.assign(entry, { state: 'failed', problem: `it could not be written down: ${error.message}` });
            throw new Error(`Your words are only on this page: they ${entry.problem.slice(3)}`);
        }
        const about = line(entry.text || entry.test.about).replaceAll(/["'`$%!\\]/g, '');
        try {
            entry.message = await this.mailbox.send(BOT, `The owner on a ${entry.film ? 'film' : 'test'}: ${about.length > 70 ? `${about.slice(0, 67)}...` : about}`, file);
            Object.assign(entry, { state: 'sent', sent: Date.now(), problem: null, mailbox: this.mailbox.handle ?? null });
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
        for (const { id, thread, text, at } of await this.mailbox.mail(this.entries.map(({ mailbox }) => mailbox))) {
            const entry = this.entries.find(({ message }) => message && message === thread);
            if (!entry || entry.answers.some(answer => answer.id === id)) continue;
            entry.answers.push({ id, text, at, seen: Date.now() });
            this._save(entry);
            found = true;
        }
        return found;
    }
}
