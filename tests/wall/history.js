// The last minutes of each test in small pictures, in memory, with a limit for each and for all together.

const RUN_BYTES = 30 * 1024 * 1024;
const ALL_BYTES = 240 * 1024 * 1024;
const APART_MS = 900;

export class History {
    constructor({ run_bytes = RUN_BYTES, all_bytes = ALL_BYTES } = {}) {
        this.run_bytes = run_bytes;
        this.all_bytes = all_bytes;
        this.runs = new Map(); // key: {bytes, moments}. A moment is {at, body, ...what went on}
        this.bytes = 0;
    }

    /** Keeps a moment the owner stopped at, wherever it belongs among the others. */
    put(key, moment) {
        if (!this.runs.has(key)) this.runs.set(key, { bytes: 0, moments: [] });
        const run = this.runs.get(key);
        run.moments = [...run.moments.filter(({ at }) => at !== moment.at), moment].sort((a, b) => a.at - b.at);
        const bytes = run.moments.reduce((sum, { body }) => sum + body.length, 0);
        this.bytes += bytes - run.bytes;
        run.bytes = bytes;
    }

    /** Keeps a moment, unless the last is too close. */
    add(key, moment) {
        if (!this.runs.has(key)) this.runs.set(key, { bytes: 0, moments: [] });
        const run = this.runs.get(key);
        const last = run.moments.at(-1);
        if (last && moment.at - last.at < APART_MS) return false;
        run.moments.push(moment);
        run.bytes += moment.body.length;
        this.bytes += moment.body.length;
        while (run.bytes > this.run_bytes) this._drop(key);
        while (this.bytes > this.all_bytes) this._drop([...this.runs].sort(([, a], [, b]) => a.moments[0].at - b.moments[0].at)[0][0]);
        return true;
    }

    _drop(key) {
        const run = this.runs.get(key);
        const { length } = run.moments.shift().body;
        run.bytes -= length;
        this.bytes -= length;
        if (!run.moments.length) this.runs.delete(key);
    }

    /** All moments of a run without their pictures. */
    list(key) {
        return (this.runs.get(key)?.moments ?? []).map(({ body, ...rest }) => rest);
    }

    /** The moment nearest to a time, or null. */
    at(key, time) {
        const moments = this.runs.get(key)?.moments ?? [];
        return moments.reduce((best, moment) => !best || Math.abs(moment.at - time) < Math.abs(best.at - time) ? moment : best, null);
    }

    /** Up to num moments before a time, some seconds apart, oldest first. */
    before(key, time, num, apart = 2000) {
        const found = [];
        for (const moment of [...this.runs.get(key)?.moments ?? []].reverse())
            if (found.length < num && moment.at <= (found.at(-1)?.at ?? time) - apart) found.push(moment);
        return found.reverse();
    }
}
