// The films and pictures that everyone gets: copies with nothing in them but what one sees, under names made from what is in them.
// public_copies.js makes the copies of films. The page only reads them, since it may start no other program and so no ffmpeg.

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export const nameFor = (hash) => hash.digest('hex').slice(0, 32);

/**
 * A JPEG with only what is needed to draw it: no comments, no place, camera or program. null if it is none, or wider than allowed.
 * @returns {{body: Buffer, width: number, height: number} | null}
 */
export function cleanJpeg(data, widest = Infinity) {
    if (data.length < 4 || data.readUInt16BE(0) !== 0xffd8) return null;
    const kept = [data.subarray(0, 2)];
    let size = null;
    for (let at = 2; at + 4 <= data.length;) {
        if (data[at] !== 0xff) return null;
        const mark = data[at + 1];
        const end = at + 2 + data.readUInt16BE(at + 2);
        if (end > data.length) return null;
        // C0 to CF tell the size, but for three that are tables
        if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) size = { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) };
        // E0 to EF are for programs, and of those only EE says how the colours are meant. FE is a comment
        if (!(mark >= 0xe0 && mark <= 0xef && mark !== 0xee) && mark !== 0xfe) kept.push(data.subarray(at, end));
        if (mark === 0xda) { // the picture itself, up to its last mark. Nothing may hang on behind
            const over = data.lastIndexOf(Buffer.from([0xff, 0xd9]));
            if (over < end || !size || size.width > widest) return null;
            return { body: Buffer.concat([...kept, data.subarray(end, over + 2)]), ...size };
        }
        at = end;
    }
    return null;
}

export const pictureName = (body) => nameFor(createHash('sha256').update(body));

/** The copies as they are on the disk. */
export class PublicFilms {
    constructor(dir) {
        this.dir = dir;
        this.at = null; // which list was read
        this._empty();
        this.refresh();
    }

    _empty() {
        this.kept = new Map(); // what it is of: {id, poster, width, height, times, end, size}
        this.files = new Map(); // name: {file, size}
        this.posters = new Map(); // name: Buffer
    }

    _file(name) { return path.join(this.dir, name); }

    _add(of, entry) {
        const { size } = statSync(this._file(`${entry.id}.mp4`));
        this.posters.set(entry.poster, this.posters.get(entry.poster) ?? readFileSync(this._file(`${entry.poster}.jpg`)));
        this.files.set(entry.id, { file: this._file(`${entry.id}.mp4`), size });
        this.kept.set(of, entry);
    }

    /** Reads the list if there is a new one. Says whether there was. */
    refresh() {
        let at, list;
        try {
            const { mtimeMs, size } = statSync(this._file('films.json'));
            at = `${mtimeMs} ${size}`;
            if (at === this.at) return false;
            list = JSON.parse(readFileSync(this._file('films.json'), 'utf8'));
        } catch { return false; } // none yet, or it is being written
        this.at = at;
        this._empty();
        for (const [of, entry] of list) try { this._add(of, entry); } catch { /* its file is gone */ }
        return true;
    }

    /** The copy of a film, or null while there is none. */
    get(of) { return this.kept.get(of) ?? null; }
}
