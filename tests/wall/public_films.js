// The films and pictures that everyone gets: copies with nothing in them but what one sees, under names made from what is in them.

import { Buffer } from 'node:buffer';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { frames } from './mp4.js';

const MOST_FILM = 500 * 1024 * 1024; // Cloudflare keeps none that is larger than 512 MB
const FREE = 5 * 1024 ** 3; // that has to stay on the disk
const FFMPEG_MS = 120000;

const nameFor = (hash) => hash.digest('hex').slice(0, 32);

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

function ffmpeg(args) {
    return new Promise((resolve, reject) => {
        execFile('ffmpeg', ['-nostdin', '-y', '-loglevel', 'error', ...args], { windowsHide: true, timeout: FFMPEG_MS }, error => error ? reject(error) : resolve());
    });
}

export class PublicFilms {
    constructor(dir) {
        this.dir = dir;
        this.kept = new Map(); // what it is of: {id, poster, width, height, times, end, size}
        this.failed = new Map(); // what it is of: when
        this.files = new Map(); // name: {file, size}
        this.posters = new Map(); // name: Buffer
        this.busy = null;
        mkdirSync(dir, { recursive: true });
        for (const name of readdirSync(dir)) if (name.startsWith('new-')) rmSync(path.join(dir, name), { force: true });
        try {
            for (const [of, entry] of JSON.parse(readFileSync(path.join(dir, 'films.json'), 'utf8'))) this._add(of, entry);
        } catch { /* none yet */ }
    }

    _file(name) { return path.join(this.dir, name); }

    _add(of, entry) {
        const { size } = statSync(this._file(`${entry.id}.mp4`));
        this.posters.set(entry.poster, readFileSync(this._file(`${entry.poster}.jpg`)));
        this.files.set(entry.id, { file: this._file(`${entry.id}.mp4`), size });
        this.kept.set(of, entry);
    }

    _save() { writeFileSync(this._file('films.json'), JSON.stringify([...this.kept])); }

    /** The copy of a film, or null while there is none. */
    get(of) { return this.kept.get(of) ?? null; }

    /**
     * Makes the copy of a film. One at a time.
     * @param {string} of - what the film is known by. Another film has another.
     * @param {() => Promise<ReadableStream>} open - gives the film.
     * @param {string} sha - the hash its file must have. Another film under the same name is not the one that was allowed.
     */
    async make(of, open, sha) {
        if (this.kept.has(of) || Date.now() - (this.failed.get(of) ?? 0) < 600000) return;
        const [raw, clean, still] = ['new-raw.mp4', 'new-clean.mp4', 'new-poster.jpg'].map(name => this._file(name));
        try {
            const { bavail, bsize } = statfsSync(this.dir);
            if (bavail * bsize < FREE + MOST_FILM) throw new Error('the disk is nearly full');
            let length = 0;
            const whole = createHash('sha256');
            const limit = new Transform({ transform(part, _, done) {
                length += part.length;
                whole.update(part);
                done(length > MOST_FILM ? new Error('the film is too large') : null, part);
            } });
            await pipeline(Readable.fromWeb(await open()), limit, createWriteStream(raw));
            if (whole.digest('hex') !== sha) throw new Error('it is not the one that was allowed');
            // only what one sees: no sound, no title, no chapters, nothing on how and where it was made
            await ffmpeg(['-i', raw, '-map', '0:v:0', '-c', 'copy', '-map_metadata', '-1', '-map_chapters', '-1', '-fflags', '+bitexact', '-movflags', '+faststart', clean]);
            const about = frames(clean);
            if (!about) throw new Error('the film cannot be read');
            await ffmpeg(['-ss', String(about.end * 0.4), '-i', clean, '-frames:v', '1', '-vf', 'scale=\'min(960,iw)\':-2', '-q:v', '4', still]);
            const poster = cleanJpeg(readFileSync(still))?.body;
            if (!poster) throw new Error('the film has no picture');
            const hash = createHash('sha256');
            for await (const part of createReadStream(clean)) hash.update(part);
            const [id, poster_id] = [nameFor(hash), pictureName(poster)];
            writeFileSync(this._file(`${poster_id}.jpg`), poster);
            renameSync(clean, this._file(`${id}.mp4`));
            this._add(of, { id, poster: poster_id, ...about });
            this._save();
        } catch (error) {
            this.failed.set(of, Date.now());
            console.error(`A film cannot be shown on the public page: ${error.message}`); // here only
        } finally {
            for (const file of [raw, clean, still]) rmSync(file, { force: true });
        }
    }

    /** Lets go of all films but these. */
    keepOnly(wanted) {
        const gone = [...this.kept].filter(([of]) => !wanted.has(of));
        if (!gone.length) return;
        for (const [of] of gone) this.kept.delete(of);
        const used = new Set([...this.kept.values()].flatMap(({ id, poster }) => [id, poster]));
        for (const [, { id, poster }] of gone) {
            if (!used.has(id)) { this.files.delete(id); rmSync(this._file(`${id}.mp4`), { force: true }); }
            if (!used.has(poster)) { this.posters.delete(poster); rmSync(this._file(`${poster}.jpg`), { force: true }); }
        }
        this._save();
    }
}
