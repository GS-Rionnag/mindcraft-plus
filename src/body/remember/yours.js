import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { KeptFile } from './store.js';

// What the owner told the bot to leave alone, in their own words, in a file that they may edit. The program only adds
// lines to it, so that neither side undoes what the other wrote.

const HEAD = '# What you told the bot to leave alone. You may change this file: when a line is gone, that ban is gone.\n# The program only adds lines at the end.\n';
const LINE = /^(\S+) (never open|open again): (\w+) \((-?\d+), (-?\d+), (-?\d+)\) in ([^\s/]+)\/([^\s/]+)\. (Owner|Told by .+?): "(.*)"\s*$/;
const MOST_CHARS = 200;
const EDITING_MS = 2000; // an editor empties the file for a moment when it saves

export const placeText = (at) => `(${at.join(', ')})`;
const keyOf = ({ world, dimension, at }) => `${world}/${dimension} ${at.join()}`;

/** Words as they were said, on one line. */
export const oneLine = (words) => String(words).replace(/[\p{C}\p{Z}]+/gu, ' ').trim().slice(0, MOST_CHARS);

function parse(line) {
    const [, day, kind, name, x, y, z, world, dimension, by, words] = line.match(LINE) ?? [];
    return day ? { day, open: kind === 'open again', name, at: [x, y, z].map(Number), world, dimension, by: by === 'Owner' ? null : by.slice('Told by '.length), words } : null;
}

/** Whether a file is gone, empty or full of zeros, as after a crash, and not as somebody left it. */
const isLost = (text) => !text || text.includes('\0');
const linesOf = (text) => text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim() && !line.startsWith('#'));

/** The bans that hold after all these lines, by place: a later line about a place counts, and not the one before. */
function bansIn(lines) {
    const bans = new Map();
    for (const ban of lines.map(parse)) {
        if (!ban) continue;
        bans.delete(keyOf(ban));
        if (!ban.open) bans.set(keyOf(ban), ban);
    }
    return bans;
}

export class Yours {
    /**
     * @param {string | null} file - without one the bans last until the program ends.
     * @param {function(string) | null} tell - says something to the owner. Without it this is the file of another bot, which may
     *   be running: nothing is put right in it, and lines are only added.
     */
    constructor(file, tell) {
        this.file = file;
        this.own = tell !== null;
        this.tell = tell;
        this.copy = new KeptFile(file && `${file}.copy`); // to see what the owner changed, and for when the file is damaged
        this.lines = null; // as read last
        this.unsaved = []; // lines that could not be written
        this.stamp = null; // of the file as read last
        this.damaged_since = null;
        this.last_copy = null; // what the copy says
        this.known = new Map();
    }

    /** The bans that hold: [{name, at, world, dimension, by, words, day}]. by is the outside agent who said so, or null for the owner. */
    bans() {
        this._refresh();
        return [...this.known.values()];
    }

    /**
     * Writes that a block is to be left alone, or with open that it no longer is.
     * @returns {boolean} whether it is on disk. If not it still holds until the program ends.
     */
    add({ name, at, world, dimension, by = null, words, open = false }) {
        this._refresh();
        const line = `${new Date().toISOString().slice(0, 10)} ${open ? 'open again' : 'never open'}: ${name} ${placeText(at)} in ${world}/${dimension}. ${by ? `Told by ${oneLine(by)}` : 'Owner'}: "${oneLine(words)}"`;
        let written = true;
        try {
            if (this.file) this._append(line);
            else this.unsaved.push(line);
        } catch (error) {
            console.error(`Could not write ${path.basename(this.file)}: ${error.code ?? error.message}`);
            this.unsaved.push(line);
            written = false;
        }
        this._refresh(true);
        return written;
    }

    _append(line) {
        mkdirSync(path.dirname(this.file), { recursive: true });
        let text = this._read();
        if (isLost(text)) { // else the new line would be all there is, and the bans before it at an end
            text = this.last_copy ?? this.copy.read() ?? '';
            this._putBack(text);
        }
        // the line before may have been cut off, or left without an end by an editor
        const start = !text ? HEAD : text.endsWith('\n') ? '' : '\n';
        appendFileSync(this.file, `${start}${line}\n`, { flush: true });
    }

    /** What the file said before takes the place of a file that is gone, empty or damaged. */
    _putBack(before) {
        mkdirSync(path.dirname(this.file), { recursive: true });
        if (this._read()) renameSync(this.file, `${this.file}.damaged`);
        if (!before) return;
        writeFileSync(this.file, before, { flush: true });
        this.tell?.('yours.txt was empty or damaged, so I put back what it said before. To lift a ban, take only its line out.');
    }

    _read() {
        try {
            return readFileSync(this.file, 'utf8');
        } catch (error) {
            if (error.code === 'ENOENT') return null;
            throw error;
        }
    }

    _stamp() {
        try {
            const { mtimeMs, size } = statSync(this.file);
            return `${mtimeMs} ${size}`;
        } catch {
            return 'none';
        }
    }

    _refresh(added = false) {
        const stamp = this.file ? this._stamp() : '';
        if (added || stamp !== this.stamp || this.damaged_since) {
            let text = '';
            try {
                text = this.file && this._read();
            } catch {
                if (this.lines) return; // another program has it open. What it said before holds until it can be read
            }
            if (this.file && !this._take(text)) return;
            this.stamp = this.file ? this._stamp() : '';
            this.known = bansIn([...this.lines ?? [], ...this.unsaved]);
        }
    }

    /** Compares the file with what it said last. @returns {boolean} false when it is best to wait a moment. */
    _take(text) {
        const before = this.last_copy ?? this.copy.read();
        const damaged = isLost(text);
        if (!this.own) {
            this.lines = linesOf(damaged ? before ?? '' : text);
            return true;
        }
        if (damaged && before) {
            if (this.lines) {
                this.damaged_since ??= Date.now();
                if (Date.now() - this.damaged_since < EDITING_MS) return false;
            }
            // to empty it one leaves the first lines, or takes the lines out one by one. A file that is gone or full of
            // zeros is an accident, and a ban must not end by one
            try {
                this._putBack(before);
            } catch (error) {
                console.error(`Could not put ${path.basename(this.file)} back: ${error.code ?? error.message}`);
            }
            text = before;
        } else if (damaged) {
            if (text) {
                renameSync(this.file, `${this.file}.damaged`);
                this.tell('yours.txt is damaged and there is no copy of it. Tell me again what I am to leave alone.');
            }
            text = '';
        }
        this.damaged_since = null;
        const lines = linesOf(text);
        if (before) {
            const old = linesOf(before), now = bansIn(lines);
            const lifted = new Set(lines.map(parse).filter(ban => ban?.open).map(keyOf));
            for (const [key, { name, at, words }] of bansIn(old)) if (!now.has(key) && !lifted.has(key))
                this.tell(`The line about the ${name} at ${placeText(at)} is gone from yours.txt, so I may open it again. It said: "${words}".`);
            for (const line of lines) if (!parse(line) && !old.includes(line)) this.tell(`I cannot read this line in yours.txt, so it does nothing: ${oneLine(line)}`);
        }
        this.lines = lines;
        if (text && text !== before) {
            this.last_copy = text;
            this.copy.save(text);
        }
        return true;
    }
}
