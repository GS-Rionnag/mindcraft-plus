// What runs on one computer: reads the queue and what the tests write down, and asks the running tests for pictures.
//
// The page's server uses it for its own computer, and starts it by itself on another one through ssh, where it answers JSON
// lines on its standard input and output. So it is one file with no packages, and listens nowhere.

import { Buffer } from 'node:buffer';
import { execFile } from 'node:child_process';
import { closeSync, openSync, readFileSync, readSync, readdirSync, realpathSync, statSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { setImmediate } from 'node:timers';
import { fileURLToPath } from 'node:url';

const ENDED_KEPT = 60;
const MOST_LOG = 2 * 1024 * 1024;
const KEPT_CHECKS = 200;
const YOUNGER_MS = 3000;
const SHOT_MAX_AGE = 15 * 60 * 1000;

const names = (dir) => { try { return readdirSync(dir); } catch { return []; } };
const modified = (file) => { try { return statSync(file).mtimeMs; } catch { return 0; } };

/** The commit of a folder that was made for one commit, as each run on another computer has one. null for one that is on a branch. */
export function ownCommit(folder) {
    try {
        const git = readFileSync(path.join(folder, '.git'), 'utf8').match(/^gitdir: (.+)/)[1].trim();
        return readFileSync(path.join(path.resolve(folder, git), 'HEAD'), 'utf8').match(/^[0-9a-f]{40}/)?.[0] ?? null;
    } catch { return null; }
}

/** When a process began, where that can be read at once. null on Windows, where source.mjs asks once for many. */
function beganAt(pid) {
    try {
        // the name may hold spaces and brackets. After it, the 20th word is the start, in hundredths of a second since the computer started
        const ticks = Number(readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1).split(' ')[19]);
        return Date.now() - Number(readFileSync('/proc/uptime', 'utf8').split(' ')[0]) * 1000 + ticks * 10;
    } catch { return null; }
}

export function alive(pid) {
    if (!pid) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return error.code === 'EPERM';
    }
}

/**
 * What the output of a test says, on every branch: the checks library has always written it like this.
 * Lines can be given as they come.
 */
export class Log {
    constructor() {
        this.section = null;
        this.part = null; // {n, of, name}
        this.topics = 0; // that ended
        this.passed = 0;
        this.failed = 0;
        this.checks = [];
        this.errors = null; // the last line that looks like one
        this.result = null; // the test's own last word
        this.half = '';
        this.lines = [];
    }

    add(text) {
        const lines = (this.half + text).split(/\r?\n/);
        this.half = lines.pop();
        for (const line of lines) this.line(line);
    }

    line(raw) {
        // eslint-disable-next-line no-control-regex
        const line = raw.replace(/\u001b\[[\d;]*m/g, '');
        if (!line.trim()) return;
        this.lines.push(line.slice(0, 500));
        if (this.lines.length > 80) this.lines.shift();
        let found;
        if ((found = line.match(/^-- (.+?) \(\d+ s\)$/))) {
            this.section = found[1];
        } else if ((found = line.match(/^(PASS|FAIL)\s+(.+?)(?:\s\s\[(.*?)\]?)?$/))) {
            this.check(found[1] === 'PASS', found[2], found[3]);
        } else if ((found = line.match(/^\[(\d+)\/(\d+)\]\s+(\S+)\s+(\S+)\s+(ok|FAIL|ERROR)\s+(.*)$/))) {
            // a practice course that ended. The next one is on its way
            const [, n, of, who, course, how, rest] = found;
            this.part = { n: Math.min(Number(n) + 1, Number(of)), of: Number(of), name: null };
            this.section = null;
            if (how !== 'ERROR') this.check(how === 'ok', `${course.replaceAll('_', ' ')}${who === 'base' ? '' : `, version ${who}`}`, rest);
        } else if (/^\s+\S+ took \d+ s$/.test(line)) {
            this.topics++;
        } else if (/^(\d+ (cases )?FAILED|All passed)\b/.test(line)) {
            this.result = line;
        } else if (/\b\w*Error\b/.test(line)) {
            this.errors = line.trim().slice(0, 300);
        }
    }

    check(ok, what, detail = '') {
        this[ok ? 'passed' : 'failed']++;
        this.checks.push({ what: what.slice(0, 400), ok, detail: (detail ?? '').slice(0, 400) });
        if (this.checks.length > KEPT_CHECKS) this.checks.shift();
    }

    get told() {
        const { section, part, topics, passed, failed, checks, errors, result, lines } = this;
        return { section, part, topics, passed, failed, checks, errors, result, lines: lines.slice(-15) };
    }
}

export class Source {
    constructor({ runs = process.env.MINDCRAFT_TESTS_DIR || path.join(tmpdir(), 'mindcraft-plus-tests'),
        slots = process.env.CLIENT_SLOT_DIR || path.join(tmpdir(), 'mindcraft-plus-client-slots') } = {}) {
        this.runs_dir = path.join(runs, 'runs');
        this.tests_dir = path.join(runs, 'tests');
        this.slots_dir = slots;
        this.places_dir = path.join(runs, '../places'); // where tests/remote gives out the cores of the other machine
        this.files = new Map(); // file: {modified, content}, for what is JSON
        this.logs = new Map(); // id: {read, log}
        this.old = new Map(); // pid: what is known of a run the queue in use wrote no record of
        this.told = new Map(); // id: what scan() gave last, as text
        this.shots = new Map(); // folder: {file, at}
        this.commits = new Map(); // folder: the commit it was made for, which is still known when the folder is gone
        this.gone = new Set(); // names of runs whose process has ended. Its number may belong to another one by now
        this.asked = new Set(); // names of runs whose process was looked at
        this.current = new Map(); // id: run
        this.root_of = () => null; // the folder of a workspace by its name, for runs the queue wrote no record of
        this.agent = new http.Agent({ keepAlive: true, maxSockets: 4 });
    }

    _json(file) {
        const at = modified(file);
        const known = this.files.get(file);
        if (known && known.modified === at) return known.content;
        try {
            const content = JSON.parse(readFileSync(file, 'utf8'));
            this.files.set(file, { modified: at, content });
            return content;
        } catch {
            return known?.content ?? null; // it is being written
        }
    }

    _folder(dir) {
        return names(dir).filter(name => name.endsWith('.json')).sort().slice(-250).map(name => this._json(path.join(dir, name))).filter(content => content);
    }

    _log(id) {
        const file = path.join(this.runs_dir, `${id}.log`);
        if (!this.logs.has(id)) this.logs.set(id, { read: 0, log: new Log() });
        const known = this.logs.get(id);
        try {
            const { size } = statSync(file);
            const most = Math.min(size - known.read, MOST_LOG);
            if (most > 0) {
                const data = Buffer.alloc(most);
                const fd = openSync(file, 'r');
                try { readSync(fd, data, 0, most, known.read); } finally { closeSync(fd); }
                known.read += most;
                known.log.add(data.toString('utf8'));
            }
        } catch { /* it has written nothing yet */ }
        return known.log.told;
    }

    /** The newest screenshot of a test that gives no pictures of its own: {file, at} or null. */
    _shot(root, since) {
        const dir = path.join(root, 'client-mod/run/dev/screenshots');
        const at = modified(dir);
        if (!at) return null;
        const known = this.shots.get(dir);
        // the folder changes when a file comes or goes, and not when one is written anew, so look now and then as well
        if (!known || known.modified !== at || Date.now() - known.looked > 5000) {
            let newest = null;
            for (const name of names(dir)) {
                if (!name.endsWith('.png') || name === 'wall.png') continue;
                const file = path.join(dir, name), when = modified(file);
                if (!newest || when > newest.at) newest = { file, at: when };
            }
            this.shots.set(dir, { modified: at, looked: Date.now(), newest });
        }
        const { newest } = this.shots.get(dir);
        return newest && newest.at > since && Date.now() - newest.at < SHOT_MAX_AGE ? newest : null;
    }

    /** What the queue that is in use knows: tickets and slots, by process. */
    _queue() {
        const files = names(this.slots_dir);
        const last_run = (whose) => modified(path.join(this.slots_dir, `ran-${whose}`));
        const waiting = files.map(name => name.match(/^wait-(\d)-(\d+)-(\d+)-(.+)$/)).filter(found => found).map(([, kind, queued, pid, whose]) =>
            ({ pid: Number(pid), kind: Number(kind), queued: Number(queued), whose })).filter(({ pid }) => alive(pid));
        // the order the queue itself takes them in
        const turn = ({ kind, whose }) => kind === 0 ? 0 : last_run(whose);
        waiting.sort((a, b) => a.kind - b.kind || turn(a) - turn(b) || a.queued - b.queued);
        const running = new Map();
        for (const name of files) {
            const n = name.match(/^slot-(\d+)$/)?.[1];
            if (n === undefined) continue;
            const file = path.join(this.slots_dir, name);
            let pid = 0;
            try { pid = Number(readFileSync(file, 'utf8')); } catch { /* let go just now */ }
            if (!alive(pid)) continue;
            const known = running.get(pid);
            const at = modified(file);
            // with --alone it has them all, and began when it had the last
            running.set(pid, { pid, slot: known?.slot ?? Number(n), started: Math.max(at, known?.started ?? 0), slots: (known?.slots ?? 0) + 1 });
        }
        // one that waits with --alone holds the slots it has got so far
        const waits = new Set(waiting.map(({ pid }) => pid));
        for (const pid of running.keys()) if (waits.has(pid)) running.delete(pid);
        const ran = files.filter(name => name.startsWith('ran-')).map(name => ({ whose: name.slice(4), at: modified(path.join(this.slots_dir, name)) }));
        return { waiting, running, ran };
    }

    /**
     * Whether the process of a run is still there. A number is given out again soon, so its process must not be younger than the run.
     * @param {string} id - the run
     * @param {number} since - when it wrote itself down, which its process did itself
     */
    _isOn(id, pid, since) {
        if (this.gone.has(id)) return false;
        const began = alive(pid) ? beganAt(pid) : null;
        if (!alive(pid) || began && since && began > since + YOUNGER_MS) {
            this.gone.add(id);
            return false;
        }
        // one that is seen from its beginning needs no question
        if (process.platform === 'win32' && since && !this.asked.has(id)) {
            this.asked.add(id);
            if (Date.now() - since > 10000) this._askBeginnings(id, pid, since);
        }
        return true;
    }

    /** Asks the system once when processes began, all of a scan together. */
    _askBeginnings(id, pid, since) {
        this.beginnings ??= [];
        this.beginnings.push({ id, pid, since });
        if (this.beginnings.length > 1) return;
        setImmediate(() => {
            const runs = this.beginnings.splice(0);
            this.beginnings = null;
            const which = [...new Set(runs.map(run => `ProcessId=${Number(run.pid)}`))].join(' OR ');
            execFile('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "${which}" | ForEach-Object { "$($_.ProcessId) $(([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds())" }`],
                { windowsHide: true, timeout: 20000 }, (error, out) => {
                    const began = new Map((out ?? '').split(/\r?\n/).map(line => line.split(' ').map(Number)));
                    for (const run of runs) if (began.get(run.pid) > run.since + YOUNGER_MS) this.gone.add(run.id);
                });
        });
    }

    /** Runs of the queue as it is without records, as records. */
    _withoutRecord({ waiting, running, ran }, recorded) {
        const unknown = [];
        for (const [i, wait] of waiting.entries()) {
            if (recorded.has(wait.pid)) continue;
            if (!this.old.has(wait.pid)) this.old.set(wait.pid, { id: `old-${wait.pid}-${wait.queued}`, ...wait, command: null, root: null, alone: false, started: null, ended: null, code: null, by: null, why: null });
            this.old.get(wait.pid).seen = i;
        }
        for (const { pid, slot, started, slots } of running.values()) {
            if (recorded.has(pid)) continue;
            if (!this.old.has(pid)) {
                // its ticket is gone, but the queue marks the workspace in the moment a run starts
                const close = ran.map(({ whose, at }) => ({ whose, off: Math.abs(at - started) })).sort((a, b) => a.off - b.off)[0];
                this.old.set(pid, { id: `old-${pid}-${Math.round(started)}`, pid, kind: 2, queued: null, whose: close?.off < 3000 ? close.whose : null, command: null, root: null, ended: null, code: null, by: null, why: null });
            }
            Object.assign(this.old.get(pid), { started: Math.round(started), slot, alone: slots > 1 });
        }
        for (const [pid, run] of this.old) {
            run.root ??= run.whose && this.root_of(run.whose);
            if (run.command === null) unknown.push(run);
            if (!run.ended && !alive(pid)) run.ended = Date.now(); // seen going, so the time is right within a second
            if (run.ended && (!run.started || Date.now() - run.ended > 6 * 3600 * 1000)) this.old.delete(pid);
        }
        if (unknown.length) this._askCommands(unknown);
        return [...this.old.values()];
    }

    /** Asks the system once for the command lines of processes. */
    _askCommands(runs) {
        const set = (pid, text) => {
            const run = runs.find(entry => entry.pid === pid);
            const after = text.match(/client-slot\S*\s+(.*)$/)?.[1] ?? text;
            const [options, ...command] = after.startsWith('-- ') ? ['', after.slice(3)] : after.split(' -- ');
            if (!run) return;
            run.command = command.join(' -- ').split(' ').filter(word => word);
            if (options.includes('--alone')) run.alone = true;
        };
        for (const run of runs) run.command = []; // asked once, whatever comes of it
        if (process.platform !== 'win32') {
            for (const { pid } of runs) try { set(pid, readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ')); } catch { /* gone */ }
            return;
        }
        const which = runs.map(({ pid }) => `ProcessId=${pid}`).join(' OR ');
        execFile('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "${which}" | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`],
            { windowsHide: true, timeout: 20000 }, (error, out) => {
                for (const line of (out ?? '').split(/\r?\n/)) {
                    const found = line.match(/^(\d+) (.*)$/);
                    if (found) set(Number(found[1]), found[2]);
                }
            });
    }

    /** Runs of another machine, which has no queue but gives out its cores, as records. */
    _places() {
        const places = this._folder(this.places_dir).filter(({ pid }) => alive(pid)).sort((a, b) => a.since - b.since);
        let waits = 0;
        return places.map(({ id, pid, since, started, who, by, why, what, slot, game, run }) => ({
            id: `place-${id}`, pid, command: String(what ?? '').split(' '), root: null, made_in: path.join(this.places_dir, '../../runs', String(id), 'code'), whose: null, by: by || null, for: who ?? null, why: why || null, alone: false, kind: 2, game: !!game, slot, placed: true, sent_by: run ?? null,
            queued: since, started: started ?? null, ended: null, code: null, state: started ? 'runs' : 'waits', place: started ? null : ++waits }));
    }

    /** Everything there is: {ids, changed}. ids in order, changed with each run that is not as it was the last time. */
    scan() {
        const queue = this._queue();
        const records = this._folder(this.runs_dir);
        const recorded = new Set(records.filter(({ id, pid, ended, queued, started }) => !ended && this._isOn(id, pid, queued ?? started)).map(({ pid }) => pid));
        const tests = this._folder(this.tests_dir);
        const places = this._places();
        const place = new Map(queue.waiting.map(({ pid }, i) => [pid, i + 1]));
        const used = new Set();
        const runs = [];
        for (const record of [...records, ...this._withoutRecord(queue, recorded)]) {
            const here = !record.ended && this._isOn(record.id, record.pid, record.queued ?? record.started);
            // one without a record is found by the slot it runs in, and began after its run
            const test = tests.findLast(entry => entry.run ? entry.run === record.id
                : record.started && (record.slot ?? null) !== null && String(record.slot) === String(entry.slot) && entry.began >= record.started - 2000 && entry.began <= (record.ended ?? Infinity)) ?? null;
            if (test) used.add(test);
            // killed with no time to write its end
            const ended = record.ended ?? (here ? null : test?.ended ?? modified(path.join(this.runs_dir, `${record.id}.log`)) ?? null);
            if (!here && !record.started && !record.code) continue; // it went from the queue without a run
            runs.push(this._run({ ...record, ended: here ? null : ended || record.started, state: !here ? 'ended' : record.started ? 'runs' : 'waits', place: place.get(record.pid) ?? null }, test));
        }
        for (const { test, ...given } of places.map(given => ({ ...given, test: given.started && given.game ? tests.findLast(entry => String(entry.slot) === String(given.slot) && entry.began >= given.started - 2000) ?? null : null }))) {
            if (test) used.add(test);
            // the same name as when its place is given back and only the test's own file is left
            runs.push(this._run({ ...given, id: test ? `test-${test.began}-${test.pid}` : given.id }, test));
        }
        for (const test of tests) {
            if (used.has(test)) continue; // started without the queue
            const here = !test.ended && this._isOn(`test-${test.began}-${test.pid}`, test.pid, test.began);
            runs.push(this._run({ id: `test-${test.began}-${test.pid}`, pid: test.pid, root: test.root, command: ['node', ...test.args], whose: null, by: test.by, for: test.for, why: test.why, sent_by: test.sent_by ?? null, alone: false,
                queued: null, started: test.began, ended: here ? null : test.ended ?? test.began, code: test.code, slot: test.slot, state: here ? 'runs' : 'ended', place: null }, test));
        }
        const ended = runs.filter(({ state }) => state === 'ended').sort((a, b) => b.ended - a.ended).slice(0, ENDED_KEPT);
        const kept = [...runs.filter(({ state }) => state !== 'ended'), ...ended];
        this.current = new Map(kept.map(run => [run.id, run]));
        // those that are not shown are kept as well, or their output would be read from the start each second
        const all = new Set(runs.map(({ id }) => id));
        for (const id of this.logs.keys()) if (!all.has(id)) this.logs.delete(id);
        const changed = [];
        for (const { port, token, ...run } of kept) {
            const text = JSON.stringify(run);
            if (this.told.get(run.id) === text) continue;
            this.told.set(run.id, text);
            changed.push(run);
        }
        for (const id of this.told.keys()) if (!this.current.has(id)) this.told.delete(id);
        return { ids: [...this.current.keys()], changed };
    }

    /** The commit of the folder a run has for itself. It is asked once, since the folder goes when the run ends. */
    _commit(folder) {
        if (!folder) return null;
        if (!this.commits.get(folder)) this.commits.set(folder, ownCommit(folder));
        return this.commits.get(folder);
    }

    _run({ made_in = null, ...run }, test) {
        const log = run.state === 'waits' || /^(old|test|place)-/.test(run.id) ? null : this._log(run.id);
        const { port, token, pid: _, args: __, run: ___, by, for: for_whom, why, ...tells } = test ?? {};
        const live = run.state === 'runs' && !!port;
        const shot = run.state === 'runs' && !live && run.root ? this._shot(run.root, run.started) : null;
        return { ...run, by: run.by ?? by ?? null, for: run.for ?? for_whom ?? null, why: run.why ?? why ?? null, log, test: test ? tells : null, commit: this._commit(made_in ?? run.root ?? test?.root), live, shot_at: shot && Math.round(shot.at), port, token };
    }

    /** Everything is told again at the next scan, to whoever begins to listen. */
    forget() {
        this.told.clear();
        this.asked.clear(); // while nobody looked, a process may have ended and its number gone to another one
    }

    _get(run, where) {
        return new Promise((resolve, reject) => {
            const req = http.get({ host: '127.0.0.1', port: run.port, path: where, agent: this.agent, headers: { authorization: run.token }, timeout: 5000 }, res => {
                const parts = [];
                res.on('data', data => parts.push(data));
                res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
                res.on('error', reject);
            });
            req.on('timeout', () => req.destroy(new Error('no answer')));
            req.on('error', reject);
        });
    }

    /** What the game shows and the bot does now, or null. */
    async now(id) {
        const run = this.current.get(id);
        if (!run?.live) return null;
        const { status, body } = await this._get(run, '/now');
        return status === 200 ? JSON.parse(body.toString('utf8')) : null;
    }

    /** {type, n, at, body} or null when there is none. A run that draws none itself has the last screenshot it made. */
    async picture(id, { width = 320, fps = 1, have = null } = {}) {
        const run = this.current.get(id);
        if (!run || run.state !== 'runs') return null;
        if (run.live) {
            const { status, headers, body } = await this._get(run, `/picture?width=${width}&fps=${fps}`);
            if (status !== 200) return null;
            const n = headers['x-n'] || null;
            return n && n === have ? null : { type: headers['content-type'], n, at: Date.now(), body };
        }
        const shot = run.root && this._shot(run.root, run.started);
        if (!shot || String(Math.round(shot.at)) === have) return null;
        return { type: 'image/png', n: String(Math.round(shot.at)), at: Math.round(shot.at), old: true, body: readFileSync(shot.file) };
    }
}

/** On the other computer: a line {id, op, ...} comes in, a line {id, ...} goes out. */
// ---- the video of the one test that is opened ----

/** Cuts a stream into packets, each with its length before it in 4 bytes. head bytes before that length stay with the packet. */
export class Packets {
    constructor(each, head = 0) {
        Object.assign(this, { each, head, parts: [], bytes: 0 });
    }

    push(part) {
        this.parts.push(part);
        this.bytes += part.length;
        for (;;) {
            if (this.bytes < this.head + 4) return;
            if (this.parts[0].length < this.head + 4) this.parts = [Buffer.concat(this.parts)];
            const size = this.head + 4 + this.parts[0].readUInt32BE(this.head);
            if (this.bytes < size) return;
            const all = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts);
            this.parts = [all.subarray(size)];
            this.bytes -= size;
            this.each(all.subarray(0, size));
        }
    }
}

/** A packet that only says something. */
export function saying(what) {
    const text = Buffer.from(JSON.stringify(what));
    const sizes = Buffer.alloc(8);
    sizes.writeUInt32BE(4 + text.length);
    sizes.writeUInt32BE(text.length, 4);
    return Buffer.concat([sizes, text]);
}

/**
 * Asks a running test for its video.
 * @param {{port, token}} run
 * @param {function} each - gets each packet whole, as the test sent it
 * @param {function} ended - called once, with why
 * @returns {{got(n), key(), close()}}
 */
export function openVideo({ port, token }, { width, height, fps }, each, ended) {
    const agent = new http.Agent({ keepAlive: true });
    let open = true;
    const over = (why) => {
        if (!open) return;
        open = false;
        agent.destroy();
        ended(why);
    };
    const options = { host: '127.0.0.1', port, headers: { authorization: token } };
    const req = http.get({ ...options, path: `/video?width=${width}&height=${height}&fps=${fps}` }, res => {
        // a game of before the videos answers everything with a single picture
        if (res.statusCode !== 200 || res.headers['content-type'] !== 'application/octet-stream') {
            res.resume();
            return over('This test gives no video');
        }
        const packets = new Packets(packet => { if (open) each(packet); });
        res.on('data', part => packets.push(part));
        res.on('close', () => over('The video ended'));
    });
    req.on('error', () => over('The test gives no more pictures'));
    const post = (where) => {
        if (!open) return;
        const asks = http.request({ ...options, agent, method: 'POST', path: where, timeout: 3000 }, res => res.resume());
        asks.on('error', () => {}); // the video itself says when the test is gone
        asks.end();
    };
    return {
        got: n => post(`/video/got?n=${n}`),
        key: () => post('/video/key'),
        close: () => {
            open = false;
            req.destroy();
            agent.destroy();
        },
    };
}

/**
 * The end of the line for videos: one at a time, as {open: {id, run, width, height, fps}}, {got: n}, {key: true}, {close: true} and
 * {ping} on the input. On the output packets, each with the id of what was opened before it. It is a program beside the one
 * for the pictures, so that neither waits for the other.
 */
function serveVideo() {
    const source = new Source();
    let video = null;
    const put = (id, packet) => {
        const head = Buffer.alloc(4);
        head.writeUInt32BE(id);
        process.stdout.write(head);
        process.stdout.write(packet);
    };
    const ops = {
        open({ id, run, ...size }) {
            video?.close();
            source.scan();
            const found = source.current.get(run);
            const over = (end) => put(id, saying({ end, again: true }));
            video = found?.live ? openVideo(found, size, packet => put(id, packet), over) : null;
            if (!video) over('This test gives no video');
        },
        got: n => video?.got(n),
        key: () => video?.key(),
        close() {
            video?.close();
            video = null;
        },
        ping: ping => put(0, saying({ ping, at: Date.now() })),
    };
    put(0, saying({ ready: true }));
    const lines = createInterface({ input: process.stdin });
    lines.on('line', line => { for (const [op, params] of Object.entries(JSON.parse(line))) ops[op]?.(params); });
    lines.on('close', () => process.exit(0));
    process.stdout.on('error', () => process.exit(0));
}

function serve() {
    const source = new Source();
    const lines = createInterface({ input: process.stdin });
    const ops = {
        scan: () => source.scan(),
        now: ({ run }) => source.now(run),
        picture: async ({ run, ...options }) => {
            const got = await source.picture(run, options);
            return got && { ...got, body: got.body.toString('base64') };
        },
    };
    const answer = async (line) => {
        const { id, op, ...params } = JSON.parse(line);
        let result = null, error;
        try {
            result = await ops[op](params);
        } catch (failed) {
            error = failed.message;
        }
        process.stdout.write(JSON.stringify({ id, result, error }) + '\n');
    };
    lines.on('line', line => { answer(line).catch(() => process.exit(1)); });
    lines.on('close', () => process.exit(0)); // the page is closed
    process.stdout.on('error', () => process.exit(0));
}

if (process.argv[2] === '--serve' && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) serve();
if (process.argv[2] === '--video' && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) serveVideo();
