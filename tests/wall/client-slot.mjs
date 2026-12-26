// Queue for test Minecraft windows on this PC. See SKILL.md.
//
// This is the proposed next version of skills/client-slot/client-slot.mjs of the bot mindcraft+, which is the one in use. It adds
// what is marked "for the page": it writes each run's command, workspace, times and output down for tests/wall.
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statfsSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

const SLOTS = 3; // the last one only while the PC has room for it
const dir = process.env.CLIENT_SLOT_DIR ?? path.join(os.tmpdir(), 'mindcraft-plus-client-slots');
const split = process.argv.indexOf('--');
const command = split < 0 ? [] : process.argv.slice(split + 1);
const options = split > 0 ? process.argv.slice(2, split) : [];
const why = options.includes('--why') ? options.splice(options.indexOf('--why'), 2)[1] : process.env.TEST_RUN_WHY;
const alone = options.includes('--alone');
const kind = options.includes('--first') ? 0 : options.includes('--last') ? 3 : 2;
if (!command.length) {
    console.error('Usage: client-slot.mjs [--alone] [--first | --last] [--why "<one sentence>"] -- <command>');
    process.exit(2);
}
mkdirSync(dir, { recursive: true });
const file = (n) => path.join(dir, `slot-${n}`);
const held = [];

// Whose run it is: the name of the workspace it was started in.
let root = process.cwd();
while (!existsSync(path.join(root, '.git')) && path.dirname(root) !== root) root = path.dirname(root);
const whose = (path.basename(root) || 'other').replace(/[^A-Za-z0-9]/g, '_');

// One ticket for each that waits: wait-KIND-TIME-PID-WHOSE. Kind 0 is --first, 3 --last, 2 the others. Kind 1 are runs that began to
// wait before 2026-12-25 06:30 by older rules; they only look at 0 and 1.
const ticket = `wait-${kind}-${String(Date.now()).padStart(15, '0')}-${process.pid}-${whose}`;

// ---- for the page: what this run is, in RUNS/<id>.json, and what it writes, in RUNS/<id>.log. No fault here may touch the run ----
const RUNS = path.join(process.env.MINDCRAFT_TESTS_DIR || path.join(os.tmpdir(), 'mindcraft-plus-tests'), 'runs');
const KEPT_RUNS = 150;
const LOG_BYTES = 1024 * 1024; // from the start. Of what comes after it, the last LOG_END are kept
const LOG_END = 64 * 1024;
const id = `${Date.now()}-${process.pid}`;
const record = {
    id, pid: process.pid, command, root, whose, alone, kind, why: why || null, slot: null,
    by: process.env.TEST_RUN_BY || process.env.ORCA_AGENT_SESSION_ID || null, for: process.env.TEST_RUN_FOR || null,
    queued: Date.now(), started: null, ended: null, code: null,
};
let logged = 0;
let log_end = Buffer.alloc(0);

function quietly(work) {
    try { work(); } catch { /* the page has to do without */ }
}

/** Writes the record anew, in one step, so that nobody reads half of it. */
function tell(news) {
    Object.assign(record, news);
    quietly(() => {
        const to = path.join(RUNS, `${id}.json`);
        writeFileSync(`${to}.${process.pid}`, JSON.stringify(record));
        renameSync(`${to}.${process.pid}`, to);
    });
}

function keep(data) {
    quietly(() => {
        if (logged < LOG_BYTES) appendFileSync(path.join(RUNS, `${id}.log`), data);
        else log_end = Buffer.concat([log_end, data]).subarray(-LOG_END);
    });
    logged += data.length;
}

function ended(code) {
    if (record.ended) return;
    if (log_end.length) quietly(() => appendFileSync(path.join(RUNS, `${id}.log`), Buffer.concat([Buffer.from('\n...\n'), log_end])));
    tell({ ended: Date.now(), code });
}

quietly(() => {
    mkdirSync(RUNS, { recursive: true });
    const old = readdirSync(RUNS).filter(name => name.endsWith('.json')).sort().slice(0, -KEPT_RUNS);
    for (const name of old) for (const end of ['.json', '.log']) quietly(() => unlinkSync(path.join(RUNS, name.replace(/\.json$/, end))));
});
tell({});
process.on('exit', ended);

function alive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return error.code === 'EPERM';
    }
}

function take(n) {
    try {
        const fd = openSync(file(n), 'wx');
        writeSync(fd, String(process.pid));
        closeSync(fd);
        held.push(n);
        return true;
    } catch (error) {
        if (!['EEXIST', 'EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
    }
    try {
        const pid = Number(readFileSync(file(n), 'utf8'));
        // an empty file is one being written just now, unless it is old
        const dead = pid ? !alive(pid) : Date.now() - statSync(file(n)).mtimeMs > 10000;
        if (dead) unlinkSync(file(n));
    } catch { /* it was let go meanwhile */ }
    return false;
}

function myTurn() {
    // --first by who came first; then the workspace that has waited longest since its last run, and in it who came first
    const waiting = readdirSync(dir).filter(name => /^wait-[023]-/.test(name)).map(name => {
        const [, kind, , pid, owner] = name.split('-');
        return { name, pid: Number(pid), kind, last: kind === '0' ? 0 : lastRun(owner) };
    }).sort((a, b) => a.kind - b.kind || a.last - b.last || (a.name < b.name ? -1 : 1));
    for (const { name, pid } of waiting) {
        if (name === ticket) return true;
        if (alive(pid)) return false;
        try { unlinkSync(path.join(dir, name)); } catch { /* someone else did */ }
    }
    return true;
}

// The third slot is for a PC with little to do: test games that lag give wrong results.
let cpus = os.cpus(), cpus_at = Date.now();
function roomForThird() {
    if (Date.now() - cpus_at < 3000) return false;
    const now = os.cpus();
    const spent = (list, kind) => list.reduce((sum, { times }) => sum + (kind ? times[kind] : Object.values(times).reduce((a, b) => a + b, 0)), 0);
    const busy = 1 - (spent(now, 'idle') - spent(cpus, 'idle')) / Math.max(1, spent(now) - spent(cpus));
    cpus = now;
    cpus_at = Date.now();
    // runs that began to wait with --alone when there were two slots do not look at the third
    const old = readdirSync(dir).filter(name => name.startsWith('old-alone-'));
    return busy < 0.5 && os.freemem() > 14 * 2 ** 30 && !old.some(name => alive(Number(name.split('-')[2])));
}

function lastRun(owner) {
    try {
        return statSync(path.join(dir, `ran-${owner}`)).mtimeMs;
    } catch {
        return 0;
    }
}

function dropTicket() {
    try { unlinkSync(path.join(dir, ticket)); } catch { /* gone */ }
}

function release() {
    dropTicket();
    for (const n of held.splice(0)) {
        try { unlinkSync(file(n)); } catch { /* gone */ }
    }
}
process.on('exit', release);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(130));

const sleep = (ms) => new Promise(resolve => { setTimeout(resolve, ms); });
async function waitForTurn() {
    let told = false;
    writeFileSync(path.join(dir, ticket), '');
    // in order from 0, so that two waiting for all of them cannot each hold one the other needs
    while (alone ? held.length < SLOTS : held.length < 1) {
        let got = false;
        if (!held.length && !myTurn()) got = false; // one that already holds a slot goes on, or two would block each other
        else if (alone) got = take(held.length);
        else got = take(1) || take(0) || roomForThird() && take(2);
        if (got) continue;
        if (!told) console.error('client-slot: waiting for another test client to finish');
        told = true;
        await sleep(500 + Math.random() * 500);
    }
}

function run() {
    writeFileSync(path.join(dir, `ran-${whose}`), '');
    dropTicket();

    const disk = statfsSync(os.tmpdir());
    const disk_gb = disk.bavail * disk.bsize / 2 ** 30;
    const memory_gb = os.freemem() / 2 ** 30;
    if (disk_gb < 3 || memory_gb < 5) {
        console.error(`client-slot: not started, too little free: ${disk_gb.toFixed(1)} GB disk, ${memory_gb.toFixed(1)} GB memory`);
        process.exit(75);
    }
    const slot = held[0];
    tell({ started: Date.now(), slot });
    console.error(`client-slot: running in slot ${slot}${alone ? ', alone' : ''}`);
    const child = spawn(command.map(word => /[\s"]/.test(word) ? `"${word.replaceAll('"', '\\"')}"` : word).join(' '), {
        shell: true, stdio: ['inherit', 'pipe', 'pipe'], env: { ...process.env, CLIENT_TEST_SLOT: String(slot), CLIENT_TEST_RUN: id },
    });
    for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
        to.on('error', () => {}); // whoever started this reads no more. The run goes on
        from.on('data', data => {
            to.write(data);
            keep(data);
        });
    }
    child.on('error', error => { console.error(error.message); process.exit(1); });
    child.on('exit', code => {
        // what it wrote last may still be on the way. A process it left behind can hold the pipe open, so not for long
        const done = () => {
            process.exitCode = code ?? 1;
            release(); // the next can start while the last lines are written
            ended(code ?? 1);
            process.stdout.write('', () => process.exit(code ?? 1));
        };
        child.on('close', done);
        setTimeout(done, 1000);
    });
}

waitForTurn().then(run).catch(error => {
    console.error(error);
    process.exit(1);
});
