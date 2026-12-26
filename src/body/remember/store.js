import { createHash } from 'node:crypto';
import { existsSync, promises as fs, readFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// A file that is whole after the program was killed or the power went at any moment.

const HEAD = 'mindcraft-plus notes';
const RETRY_MS = 1000;

export const hash = (text, length = 16) => createHash('sha256').update(text).digest('hex').slice(0, length);
const sealed = (text) => `${HEAD} ${hash(text)}\n${text}`;

/** The text in a sealed file. Throws when it is not all there. */
function unseal(raw) {
    const end = raw.indexOf('\n');
    const text = raw.slice(end + 1);
    if (end < 0 || raw.slice(0, end) !== `${HEAD} ${hash(text)}`) throw new Error('it is damaged');
    return text;
}

/**
 * A text on disk. A new one is written beside it and forced to disk before it takes its place, and the one before is kept.
 * Without a file nothing is kept.
 */
export class KeptFile {
    constructor(file) {
        this.file = file;
        this.next = null; // what is to be written
        this.sure = false; // whether the copy is to say the same at once
        this.damaged = null; // how the last reading went: null, or what it was read from, 'copy' or 'nothing'
        this.saving = null;
    }

    /** The newest text that is whole, or null when there is none. */
    read() {
        if (!this.file) return null;
        let damaged = false;
        this.damaged = null;
        for (const end of ['', '.new', '.old']) {
            damaged ||= end === '.old'; // while one is being replaced there is a new one. So the file was taken away
            try {
                const text = unseal(readFileSync(this.file + end, 'utf8'));
                // the next one is written over it, and that may be cut off
                if (end === '.new') renameSync(this.file + end, this.file);
                if (damaged) {
                    this.damaged = 'copy';
                    console.error(`${path.basename(this.file)} was damaged. A copy of it was read.`);
                }
                return text;
            } catch (error) {
                damaged ||= error.code !== 'ENOENT';
            }
        }
        if (existsSync(this.file)) {
            this.damaged = 'nothing';
            console.error(`${path.basename(this.file)} was damaged, and there is no good copy. It begins anew.`);
            try {
                renameSync(this.file, `${this.file}.damaged`); // somebody may still get something out of it
            } catch { /* then it is written over */ }
        }
        return null;
    }

    /**
     * Writes a text, or the newest when several come while one is being written. It does not hold up the caller.
     * @param {boolean} [sure] - whether the copy must not say what was before: for what the owner said.
     */
    save(text, sure = false) {
        if (!this.file) return;
        this.sure ||= sure;
        this.next = text;
        this.saving ??= this._write().finally(() => { this.saving = null; });
        this.saving.catch(() => {}); // _write does not throw
    }

    /** Resolves when all is on disk, or cannot be for now. */
    async saved() {
        const enough = new AbortController();
        await Promise.race([this.saving, sleep(2 * RETRY_MS, null, { signal: enough.signal }).catch(() => {})]);
        enough.abort();
    }

    async _write() {
        for (let failed = false; this.next !== null;) {
            const { next: text, sure } = this;
            this.next = null;
            this.sure = false;
            try {
                await this._replace(text);
                if (sure) await this._replace(text); // the first one is the copy now
                failed = false;
            } catch (error) {
                this.next ??= text;
                this.sure ||= sure;
                // on Windows it cannot be replaced while another program holds it open
                if (!failed) console.error(`Could not write ${path.basename(this.file)}, trying again: ${error.code ?? error.message}`);
                failed = true;
                await sleep(RETRY_MS, null, { ref: false });
            }
        }
    }

    async _replace(text) {
        await fs.mkdir(path.dirname(this.file), { recursive: true });
        await fs.writeFile(`${this.file}.new`, sealed(text), { flush: true });
        let whole = false;
        try {
            unseal(await fs.readFile(this.file, 'utf8'));
            whole = true;
        } catch { /* a damaged one must not take the place of the good copy */ }
        if (whole) await fs.rename(this.file, `${this.file}.old`);
        await fs.rename(`${this.file}.new`, this.file);
    }
}
