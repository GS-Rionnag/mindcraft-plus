// The notes of the owner to the runs that were filmed, each a folder recordings/<run>/notes/<number>/ with note.json in it.
// One file without packages, since note.mjs uses it wherever it is put.

import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import process from 'node:process';

export const recordings_folder = process.env.TEST_WALL_RECORDINGS || path.join(process.env.LOCALAPPDATA || path.join(homedir(), '.local/share'), 'mindcraft-plus-tests', 'recordings');

/** What becomes of a note. by: who may say so. */
export const STATES = {
    sent: { by: 'page' }, understood: { by: 'agent' }, not_meant: { by: 'owner' }, changing: { by: 'agent' }, look: { by: 'agent' },
    good: { by: 'owner' }, not_yet: { by: 'owner' }, kept: { by: 'agent' },
};

const names = (dir) => { try { return readdirSync(dir); } catch { return []; } };
// a number is never given twice: words that were begun to a deleted note must not end up in another one
const given = (dir) => names(dir).map(name => Number(name.match(/^(?:dropped-)?(\d+)$/)?.[1] ?? 0));
const numbers = (dir) => names(dir).filter(name => /^\d+$/.test(name)).map(Number).sort((a, b) => a - b);
export const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };

/** Whole or not at all, also when somebody reads it at that moment. */
export function writeJson(file, value) {
    const fresh = `${file}.${process.pid}`;
    writeFileSync(fresh, JSON.stringify(value, null, 1));
    renameSync(fresh, file);
}

export const notesDir = (run, root = recordings_folder) => path.join(root, run, 'notes');

export function notesOf(run, root = recordings_folder) {
    return numbers(notesDir(run, root)).map(number => readJson(path.join(notesDir(run, root), String(number), 'note.json'))).filter(note => note);
}

/** Makes the folder of a new note. They are numbered through all runs, and two pages cannot get the same number. */
export function newNumber(run, root = recordings_folder) {
    let number = 1 + Math.max(0, ...names(root).flatMap(name => given(notesDir(name, root))));
    mkdirSync(notesDir(run, root), { recursive: true });
    for (;; number++) {
        try {
            mkdirSync(path.join(notesDir(run, root), String(number)));
            return number;
        } catch (error) {
            if (error.code !== 'EEXIST') throw error;
        }
    }
}

/** Where a note is: {run, dir, note}, or null. */
export function findNote(number, root = recordings_folder) {
    if (!/^\d+$/.test(String(number))) return null; // it comes from a browser, and becomes a path
    for (const run of names(root)) {
        const dir = path.join(notesDir(run, root), String(number));
        const note = readJson(path.join(dir, 'note.json'));
        if (note) return { run, dir, note };
    }
    return null;
}

/** Puts a note into its next state. more: {text, picture, run}. */
export function setState(number, state, more = {}, root = recordings_folder) {
    const found = findNote(number, root);
    if (!found) throw new Error(`There is no note ${number} in ${root}`);
    if (!STATES[state]) throw new Error(`No such state: ${state}. There are: ${Object.keys(STATES).join(', ')}`);
    const { dir, note } = found;
    note.states.push({ state, at: Date.now(), ...more });
    writeJson(path.join(dir, 'note.json'), note);
    return note;
}
