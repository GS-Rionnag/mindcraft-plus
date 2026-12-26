// Makes the copies of films that the page for everyone gives out. A program of its own, so that public.js may be forbidden to start any:
// this one needs ffmpeg, but nobody from outside gets to it, and public.js cannot tell it anything. What it copies are the films the owner said yes to.
//
// Usage: start.mjs starts it together with public.js. TEST_WALL_PORT=8600, where the owner's page is

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { frames } from './mp4.js';
import { PublicFilms, cleanJpeg, nameFor, pictureName } from './public_films.js';
import { OwnerPage } from './public_owner.js';
import { PublicState } from './public_state.js';
import { filmsAllowed } from './public_yes.js';

const MOST_FILM = 500 * 1024 * 1024; // Cloudflare keeps none that is larger than 512 MB
const FREE = 5 * 1024 ** 3; // that has to stay on the disk
const FFMPEG_MS = 120000;
const TICK_MS = 500;
const READ_MS = 30000; // between two looks at which films there are, when the owner changes nothing

function ffmpeg(args) {
    return new Promise((resolve, reject) => {
        execFile('ffmpeg', ['-nostdin', '-y', '-loglevel', 'error', ...args], { windowsHide: true, timeout: FFMPEG_MS }, error => error ? reject(error) : resolve());
    });
}

export class FilmCopies extends PublicFilms {
    constructor(dir) {
        mkdirSync(dir, { recursive: true });
        super(dir);
        this.failed = new Map(); // what it is of: when
        for (const name of readdirSync(dir)) if (name.startsWith('new-')) rmSync(path.join(dir, name), { force: true });
    }

    _save() {
        const fresh = this._file('new-films.json');
        writeFileSync(fresh, JSON.stringify([...this.kept]));
        renameSync(fresh, this._file('films.json'));
    }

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
        this._save(); // first, so that the page does not look for what is gone
        for (const [, { id, poster }] of gone) {
            if (!used.has(id)) { this.files.delete(id); rmSync(this._file(`${id}.mp4`), { force: true }); }
            if (!used.has(poster)) { this.posters.delete(poster); rmSync(this._file(`${poster}.jpg`), { force: true }); }
        }
    }
}

/** Keeps the copies as the owner's yes says. */
export class Copier {
    constructor({ state = new PublicState(), owner_port = 8600 } = {}) {
        this.state = state;
        this.owner = new OwnerPage({ port: owner_port });
        this.films = new FilmCopies(path.join(state.dir, 'films'));
        this.seen = null; // the settings that were worked through
        this.read_at = 0;
        this.busy = null;
        this.timer = setInterval(() => this.look(), TICK_MS);
    }

    stop() { clearInterval(this.timer); }

    look() {
        const settings = this.state.settings();
        if (!settings.on || this.busy || settings === this.seen && Date.now() - this.read_at < READ_MS) return;
        this.seen = settings;
        this.read_at = Date.now();
        this.busy = this._work().catch(() => {}).then(() => { this.busy = null; }); // the owner's page may not run now
    }

    async _work() {
        const listed = new Set((await this.owner.films()).map(({ id }) => id));
        if (!listed.size) return;
        // asked anew each time: the owner may take one back meanwhile
        const wanted = () => new Map([...filmsAllowed(this.state.settings().shown)].filter(([, id]) => listed.has(id)));
        for (const [sha, id] of wanted()) if (wanted().has(sha)) await this.films.make(sha, () => this.owner.video(id), sha);
        if (!this.state.settings().missing) this.films.keepOnly(new Set(wanted().keys()));
    }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) new Copier({ owner_port: Number(process.env.TEST_WALL_PORT ?? 8600) });
