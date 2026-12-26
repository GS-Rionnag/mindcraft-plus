import { readFileSync, rmSync, writeFileSync } from 'fs';
import process from 'process';

const RETRY_MS = 1000;

/**
 * Who is stopped, in a file, for when the agent process restarts. It is forgotten when the owner starts mindcraft anew.
 * Each driver keeps what it needs to know: 'outside' why the outside agents are stopped, 'brain' what the brain could
 * carry on with, as {goal, turn}. Null when it is not stopped.
 */
export class KeptStops {
    /** @param {string | null} file - nothing is kept without one. */
    constructor(file = null) {
        this.file = file;
        this.stops = { outside: null, brain: null, ...this._read() };
    }

    get(who) {
        return this.stops[who];
    }

    set(who, stop) {
        if (JSON.stringify(this.stops[who]) === JSON.stringify(stop)) return;
        this.stops[who] = stop;
        this._write();
    }

    /** Writes nothing any more. */
    close() {
        clearTimeout(this.retry);
        this.file = null;
    }

    /** Makes the file say what stops says. While another program holds it open that fails, and is tried again. */
    _write(again = false) {
        if (!this.file) return;
        clearTimeout(this.retry);
        try {
            // the parent process is mindcraft itself, which restarts this one. Another parent means that the owner started it anew
            if (this.stops.outside || this.stops.brain) writeFileSync(this.file, JSON.stringify({ mindcraft: process.ppid, ...this.stops }));
            else rmSync(this.file, { force: true });
        } catch (err) {
            if (!again) console.error('Could not write down who is stopped, trying again:', err.message);
            this.retry = setTimeout(() => this._write(true), RETRY_MS).unref();
        }
    }

    _read() {
        if (!this.file) return {};
        try {
            const { mindcraft, ...stops } = JSON.parse(readFileSync(this.file, 'utf8'));
            return mindcraft === process.ppid ? stops : {};
        } catch (err) {
            if (err.code === 'ENOENT') return {};
            // there was a stop, or there would be no file. Staying stopped costs the owner a word, going on may cost more
            console.error('Could not read who was stopped before the restart, so everyone is:', err.message);
            return { outside: 'unknown', brain: { goal: null, turn: true } };
        }
    }
}
