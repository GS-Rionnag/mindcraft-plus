// Plays runs in several games at once. Each game is a process of its own (lane.js) with a slot of its own.

import { fork } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { killFamily } from '../../lib/checks.js';
import { next } from './schedule.js';

const RETRIES = 1; // of a run with an error
const MAX_GAMES_LOST = 3; // by one candidate. Each costs the time of a new start
const MAX_STARTS_FAILED = 2; // of the game with one mod, or of a bot
const CLOSING_S = 60;

export const MAX_GAMES = 10;
const QUEUE = 10; // the queue of a PC with windows gives slots below this, one for a run

/**
 * The slots of the games of one run. The harness adds 10 times the slot to each of its ports. tests/remote gives the first of as
 * many as were asked for. The queue gives one, so more games take numbers of their own there, which never meet another run's.
 */
export function slotsFor(games, given) {
    const first = games === 1 || given >= QUEUE ? given : MAX_GAMES * (given + 1);
    return Array.from({ length: games }, (_, i) => first + i);
}

export class Games {
    /** @param {{games: number, slot: number, options: Object}} what - options are for lane.js. */
    constructor({ games, slot, options }) {
        this.options = options;
        this.logs = {}; // what each candidate wrote
        this.lanes = slotsFor(games, slot).map(slot => ({ slot, child: null, job: null }));
        this.stopping = false;
        this.page = null; // gives what the page that shows running tests is told of a job, see lane.js
        // by candidate and by mod, over all games
        this.games_lost = new Map();
        this.failed = new Map();
    }

    /** What the scheduler has to know of a game that was just started. */
    open(lane) {
        const child = fork(fileURLToPath(new URL('lane.js', import.meta.url)), [], { env: { ...process.env, CLIENT_TEST_SLOT: String(lane.slot) } });
        Object.assign(lane, { child, job: null, mod: null, bots: [], repeat: null, played: new Map(), started: new Set(), ended: false });
        child.on('message', ({ result, logs, started, gone }) => {
            if (started) lane.started.add(started);
            if (gone) lane.started.delete(gone); // its number may soon be another program's
            if (logs) lane.ended = true; // it closed all it had
            for (const [name, text] of Object.entries(logs ?? {})) this.logs[name] = (this.logs[name] ?? '') + text;
            if (result) lane.done(result);
        });
        child.on('exit', () => {
            if (lane.child === child) lane.child = null;
            // or the next game finds the ports of this slot taken
            if (!lane.ended) lane.started.forEach(killFamily);
            if (lane.job) lane.done({ row: { candidate: lane.job.candidate.name, course: lane.job.course.name, repeat: lane.job.repeat, error: 'the process of the game ended', seconds: 0 }, game_lost: true });
        });
        child.send({ options: this.options });
    }

    /** Why a candidate is not to be played any more, or null. */
    refused({ name, origin }) {
        if ((this.games_lost.get(name) ?? 0) >= MAX_GAMES_LOST) return `not played: the game went down ${this.games_lost.get(name)} times while it played`;
        for (const key of [`bot ${name}`, `mod ${origin.mod}`]) if ((this.failed.get(key)?.count ?? 0) >= MAX_STARTS_FAILED) return `not played: ${this.failed.get(key).error}`;
        return null;
    }

    note(job, { row, start_failed, bot_failed, game_lost }) {
        const add = (key) => this.failed.set(key, { count: (this.failed.get(key)?.count ?? 0) + 1, error: row.error });
        if (start_failed) add(`mod ${job.candidate.origin.mod}`);
        if (bot_failed) add(`bot ${job.candidate.name}`);
        if (game_lost) this.games_lost.set(job.candidate.name, (this.games_lost.get(job.candidate.name) ?? 0) + 1);
    }

    playOne(lane, job, suite) {
        if (!lane.child) this.open(lane);
        return new Promise(resolve => {
            const from = Date.now();
            lane.job = job;
            lane.done = result => {
                lane.job = null;
                const { candidate } = job;
                lane.mod = result.start_failed || result.game_lost ? null : candidate.origin.mod;
                lane.bots = [...lane.bots.filter(name => name !== candidate.name), candidate.name].slice(-this.options.bots);
                lane.repeat = job.repeat;
                lane.played.set(candidate.name, (lane.played.get(candidate.name) ?? 0) + 1);
                Object.assign(result.row, { game: lane.slot, from: Math.max(from, Date.now() - result.row.seconds * 1000), to: Date.now() });
                resolve(result);
            };
            const { name, dir, origin, limits, start } = job.candidate;
            const { tell, ...from_suite } = suite;
            lane.child.send({ job: { suite: from_suite, tell: tell?.(job), course: job.course.name, repeat: job.repeat, code: { name, dir, origin, limits, start } } });
        });
    }

    /**
     * @param {Object[]} jobs - from schedule.js.
     * @param {{name, seeds, tell}} suite - that their courses are of. tell gives what the page of all tests is to say of a run, see lane.js.
     * @param {function(Object, Object, boolean)} onResult - called with each run, what came of it, and whether that is the last word on it.
     */
    async play(jobs, suite, onResult) {
        const waiting = [...jobs];
        let left = jobs.length;
        let wake = [];
        const work = async (lane) => {
            while (left && !this.stopping) {
                const job = next(waiting, { mod: null, bots: [], repeat: null, played: new Map(), ...lane.child ? lane : {} }, this.lanes.filter(other => other !== lane && other.child).map(({ mod }) => mod));
                if (!job) { // another game takes what is left, or may give one back
                    await new Promise(resolve => { wake.push(resolve); });
                    continue;
                }
                const refused = this.refused(job.candidate);
                const result = refused ? { row: { candidate: job.candidate.name, course: job.course.name, repeat: job.repeat, error: refused, seconds: 0 } } : await this.playOne(lane, job, suite);
                if (this.stopping) return;
                if (!refused) this.note(job, result);
                const again = !!result.row.error && job.tries < RETRIES && !this.refused(job.candidate);
                if (again) waiting.unshift({ ...job, tries: job.tries + 1 });
                else left--;
                onResult(job, result, !again);
                wake.splice(0).forEach(resolve => resolve());
            }
        };
        await Promise.all(this.lanes.map(work));
    }

    /** Ends all games. Those that do not end by themselves are ended with everything they started. */
    async close() {
        this.stopping = true;
        await Promise.all(this.lanes.filter(({ child }) => child).map(({ child }) => new Promise(resolve => {
            const hung = setTimeout(() => {
                killFamily(child.pid);
            }, CLOSING_S * 1000);
            child.on('exit', () => { clearTimeout(hung); resolve(); });
            if (child.connected) child.send({ stop: true });
        })));
    }
}
