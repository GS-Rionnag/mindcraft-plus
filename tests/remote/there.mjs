// The part of remote.mjs that runs on the other machine (Linux). remote.mjs brings it there and starts it through ssh.
//
//   node there.mjs run     the first line of the input says what to run; each later line says that remote.mjs still lives
//   node there.mjs take    the first line names a run. Its results go to the output as a tar
//   node there.mjs forget  the first line names a run whose results have arrived. It is deleted
//   node there.mjs ready   the first line names a workspace on this machine. It gets its npm packages (agent.mjs)
//
// Everything stays in one folder, ~/mindcraft-tests. Nothing here listens on a port. Exit codes of its own: 75 no room, 76 it took more
// than twice the memory it asked for, 124 took too long, 130 remote.mjs is gone.

import { Buffer } from 'node:buffer';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, statfsSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const HOME = path.join(os.homedir(), 'mindcraft-tests');
const at = (...parts) => path.join(HOME, ...parts);
const REPO = at('repo.git');
const ORIGIN = 'https://github.com/GS-Rionnag/mindcraft-plus.git';

// The machine is somebody's own. One core stays free, whatever runs here
const OWN_CORES = 1;
const SHARED = 2; // simulations and other commands to a core
const SHARED_WHEN_IDLE = 4; // while less than half of the machine is busy: most ask for more than they use
const GAME_THREADS = 4; // the processors a game believes it has, or each would start a thread for all of them
const FIRST_SLOT = 1000; // of the test games
const LEAVE_MEMORY_GB = 8;
const MOST_MEMORY = 2; // times what it asked for. A run that takes more ends
const WALL_MEMORY = 3; // times, where the system itself stops one that grew faster than we look
const STOP_MEMORY_GB = 5; // the youngest run ends when others have used up what was left
const LEAVE_DISK_GB = 40;
const SILENCE_S = 60; // without a word from remote.mjs, which speaks every 5 s
const KEEP_RUN_MS = 6 * 3600 * 1000; // of results nobody took
const KEEP_MODULES_MS = 4 * 24 * 3600 * 1000;
const MAX_BACK_MB = 300;
const SOME_STAYED = 3; // the exit code of take when not all could be brought, which remote.mjs knows

const note = (text) => process.stderr.write(`there: ${text}\n`);
const sleep = (ms) => new Promise(resolve => { setTimeout(resolve, ms); });
const git = (args, options = {}) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 2 ** 28, ...options }).trim();

const memoryFree = () => Number(readFileSync('/proc/meminfo', 'utf8').match(/MemAvailable:\s+(\d+)/)[1]) / 2 ** 20;
const diskFree = () => { const disk = statfsSync(HOME); return disk.bavail * disk.bsize / 2 ** 30; };

/** The threads of the processor by core, without those that stay free. */
function cores() {
    const all = new Map();
    for (const cpu of readdirSync('/sys/devices/system/cpu').filter(name => /^cpu\d+$/.test(name)).map(name => Number(name.slice(3)))) {
        const core = Number(readFileSync(`/sys/devices/system/cpu/cpu${cpu}/topology/core_id`, 'utf8'));
        all.set(core, [...all.get(core) ?? [], cpu].sort((a, b) => a - b));
    }
    return [...all].sort((a, b) => a[0] - b[0]).map(([, cpus]) => cpus).slice(0, -OWN_CORES);
}

// ---- one at a time ----

const LOCK = at('state', 'lock');

function alive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return error.code === 'EPERM';
    }
}

async function locked(work) {
    for (;;) {
        try {
            closeSync(openSync(LOCK, 'wx'));
            break;
        } catch (error) {
            if (error.code !== 'EEXIST') throw error;
            // held for milliseconds, so an old one was left by a process that was killed
            try { if (Date.now() - statSync(LOCK).mtimeMs > 20000) rmSync(LOCK, { force: true }); } catch { /* gone */ }
            await sleep(20 + Math.random() * 30);
        }
    }
    try {
        return work();
    } finally {
        rmSync(LOCK, { force: true });
    }
}

// ---- places: which runs there are and which cores they have ----

const PLACES = at('state', 'places');

function places() {
    const all = [];
    for (const name of readdirSync(PLACES)) {
        const file = path.join(PLACES, name);
        try {
            const place = JSON.parse(readFileSync(file, 'utf8'));
            if (alive(place.pid)) {
                all.push(place);
                continue;
            }
            // killed without a word. What it started may still run
            killRun(place.id);
            rmSync(file, { force: true });
        } catch { /* being written, or gone */ }
    }
    return all.sort((a, b) => a.since - b.since);
}

const began = (who) => { try { return statSync(at('state', 'began', who)).mtimeMs; } catch { return 0; } };

/** Whether one waiting run goes before another: --first before and --last after all others, then the workspace whose last run began longest ago, then who came first. */
const goesFirst = (a, b) => (!!b.first - !!a.first || !!a.last - !!b.last || began(a.who) - began(b.who) || a.since - b.since) < 0;

// Goes up with every change of who goes before whom. Copies of this script by other rules run at the same time, and two that each
// let the other go first would wait for ever, with everybody behind them: so a run waits only behind those by its own rules
const RULES = 5;
const PASS_AFTER_MS = 5000, TURN_MS = 10 * 60000;

/**
 * Whether this one waits behind the other. A larger one that does not fit yet lets smaller ones go for ten minutes, and then holds them
 * back for ten, so that room can become free. Then they go again: it may be waiting for what somebody else has, and would hold them for ever.
 */
function waitsBehind(me, other) {
    if (other.cores || other.rules !== RULES || !!other.game !== !!me.game || !goesFirst(other, me)) return false;
    const larger = other.memory > me.memory || !!me.game && other.wants > me.wants;
    return !larger || Date.now() - other.since < PASS_AFTER_MS || holdsBack(other);
}

const holdsBack = (place) => Math.floor((Date.now() - place.since) / TURN_MS) % 2 === 1;

// ---- how the games run ----

const PACE = at('state', 'pace');
const MOST_TICK_MS = 58, MOST_FRAME_MS = 36; // 95% of them come within this in a game that runs evenly. They should take 50 and 16.7
const SIMULATIONS_SHARE = 0.5; // of the cores, while a game waits. Games come first, and with simulations on all of them ten games had uneven ticks
const APART_MS = 10000; // from one start to the next, so that what the last one did to the others can be seen
const MOST_STARTING = 3; // a start takes three cores for half a minute

// Of the time, how much of it nothing in a game could go on, since others had the processor. The system measures it, so it also tells of
// games whose code is too old to write down how they run
const MOST_STALLED = 10; // percent, in the last ten seconds

// The groups are the user's, and a copy of this script tried out in another home folder must not take the runs of this one for its own
const NAME = `mindcrafttests${os.homedir() === os.userInfo().homedir ? '' : createHash('sha256').update(HOME).digest('hex').slice(0, 6)}`;
const GROUPS = `/sys/fs/cgroup/user.slice/user-${process.getuid?.()}.slice/user@${process.getuid?.()}.service/${NAME}.slice`;
const unitOf = (id) => `${NAME}-run-${id}`;
/** The folder the system keeps for the group of a run, or null. */
const groupOf = (id) => ['games', 'other'].map(kind => `${GROUPS}/${NAME}-${kind}.slice/${unitOf(id)}.scope`).find(folder => existsSync(folder)) ?? null;

/** What a run takes, in GB, without what the system only keeps for it because there is room. */
function memoryOf(id) {
    try {
        return Number(readFileSync(path.join(groupOf(id), 'memory.stat'), 'utf8').match(/^anon (\d+)/m)[1]) / 2 ** 30;
    } catch {
        return 0; // it has just ended
    }
}

function stalled() {
    const slice = `${GROUPS}/${NAME}-games.slice`;
    const all = [];
    for (const name of existsSync(slice) ? readdirSync(slice).filter(name => name.endsWith('.scope')) : []) {
        try {
            all.push(Number(readFileSync(path.join(slice, name, 'cpu.pressure'), 'utf8').match(/full avg10=([\d.]+)/)[1]));
        } catch { /* it ended */ }
    }
    return all.sort((a, b) => a - b)[all.length >> 1] ?? 0;
}

/** Why no other game can start now, or null. Every game writes down how it runs, see tellPace in client-mod/src/dev. */
function gamesLag(others) {
    const games = others.filter(place => place.cores && place.game);
    const youngest = Math.max(0, ...games.map(place => place.started));
    if (Date.now() - youngest < APART_MS) return 'another game has just started';
    const running = [];
    let starting = 0;
    for (const place of games) {
        let playing = 0;
        const dir = path.join(PACE, place.id);
        for (const name of existsSync(dir) ? readdirSync(dir) : []) {
            try {
                if (Date.now() - statSync(path.join(dir, name)).mtimeMs > 15000) continue;
                const pace = JSON.parse(readFileSync(path.join(dir, name), 'utf8'));
                if (!pace.playing) continue;
                playing++;
                running.push(pace);
            } catch { /* being written, or gone */ }
        }
        if (Date.now() - place.started < 60000) starting += Math.max(0, place.games - playing);
    }
    if (starting >= MOST_STARTING) return `${starting} games are starting`;
    if (stalled() > MOST_STALLED) return `${games.length} games run and wait for the processor for ${stalled().toFixed(0)}% of the time`;
    const middle = (what) => running.map(pace => pace[what]).sort((a, b) => a - b)[running.length >> 1] ?? 0;
    if (middle('ticks') > MOST_TICK_MS || middle('frames') > MOST_FRAME_MS) return `${games.length} games run and are no longer even: 95% of their ticks within ${middle('ticks')} ms, of their frames within ${middle('frames')}`;
    return null;
}

// Each ssh connection is a group of its own to the processor, and nice counts only within a group. So the runs are put into two groups of
// ours: games, and the rest with a tenth of their weight. With only what the games leave, a build stood still for minutes. Together they have half the weight of what the owner starts by hand.
// It is all gone after a restart of the machine, and nothing is installed for it
const SLICES = { [`${NAME}.slice`]: '50', [`${NAME}-games.slice`]: '1000', [`${NAME}-other.slice`]: '100' };

/** What goes before a command so that it runs in its group. Nothing where that does not work. */
function group(game, id, memory) {
    const env = { ...process.env, XDG_RUNTIME_DIR: `/run/user/${process.getuid()}` };
    const slice = `${NAME}-${game ? 'games' : 'other'}.slice`;
    const scope = ['systemd-run', '--user', '--scope', '--quiet', '--collect', `--slice=${slice}`];
    if (spawnSync(scope[0], [...scope.slice(1), 'true'], { env }).status !== 0) {
        note('there are no groups for the processor here, so games and simulations get the same share');
        return [];
    }
    for (const [name, weight] of Object.entries(SLICES)) spawnSync('systemctl', ['--user', 'set-property', '--runtime', name, `CPUWeight=${weight}`], { env });
    return ['env', `XDG_RUNTIME_DIR=${env.XDG_RUNTIME_DIR}`, ...scope, `--unit=${unitOf(id)}`, `--property=MemoryMax=${Math.round(memory * WALL_MEMORY * 1024)}M`, '--property=MemorySwapMax=0', 'env', '-u', 'XDG_RUNTIME_DIR'];
}

/** Waits until there is room, and returns the cores this run may use. */
async function takePlace(spec) {
    const me = { id: spec.id, pid: process.pid, since: Date.now(), rules: RULES, game: !!spec.games, games: spec.games, slot: 0, wants: spec.cores, memory: spec.memory, first: !!spec.first, last: !!spec.last, who: spec.who.replace(/[^\w.-]/g, '_') || 'other', run: spec.env.TEST_RUN_ID,
        // for the page with all tests: which agent, and what for
        by: spec.env.TEST_RUN_BY || undefined, why: spec.env.TEST_RUN_WHY?.slice(0, 200), what: spec.command.join(' ').slice(0, 200), cores: null };
    const file = path.join(PLACES, `${spec.id}.json`);
    const save = () => { writeFileSync(`${file}.new`, JSON.stringify(me)); renameSync(`${file}.new`, file); };
    process.on('exit', () => rmSync(file, { force: true }));
    const most = Number(readFileSync('/proc/meminfo', 'utf8').match(/MemTotal:\s+(\d+)/)[1]) / 2 ** 20 - LEAVE_MEMORY_GB;
    if (me.memory > most) throw new Error(`it asks for ${me.memory} GB of memory, and this machine never has more than ${most.toFixed(0)} for tests`);
    await locked(save);
    const all = cores();
    let said = '';
    for (;;) {
        const wait = await locked(() => {
            const others = places().filter(place => place.id !== me.id);
            const before = others.filter(place => waitsBehind(me, place));
            if (before.length) return `${before.length} before this one`;
            // or the simulations took what the smaller games leave free for a run with several
            if (!me.game && others.some(place => place.game && place.games > 1 && !place.cores && place.rules === RULES && holdsBack(place))) return 'a run with several games waits for room';
            const shared = os.loadavg()[0] < all.flat().length / 2 ? SHARED_WHEN_IDLE : SHARED;
            // games have no cores of their own: they run on all of them and go before everything else (see SLICES), so another can start
            // while those that play keep even ticks. The other commands share cores, since most ask for more than they use
            const uneven = me.game && gamesLag(others);
            if (uneven) return uneven;
            const taken = (i) => others.reduce((sum, place) => sum + (place.cores?.includes(i) ? 1 : 0), 0);
            // games wait for the machine to run evenly, and those that wait for the longest would see every core taken by simulations first
            const most = others.some(place => place.game && !place.cores) ? Math.ceil(all.length * SIMULATIONS_SHARE) : all.length;
            const free = me.game ? [] : all.slice(0, most).map((_, i) => ({ i, taken: taken(i) })).filter(core => core.taken < shared).sort((a, b) => a.taken - b.taken || a.i - b.i);
            if (!me.game && !free.length) return most < all.length ? 'games wait, and leave the others only half of the cores' : 'all cores are busy';
            // those that have just begun do not use all of theirs yet
            const coming = others.filter(place => place.cores && Date.now() - place.started < 60000).reduce((sum, place) => sum + place.memory, 0);
            if (memoryFree() - coming < LEAVE_MEMORY_GB + me.memory) return `only ${memoryFree().toFixed(0)} GB of memory are free`;
            if (diskFree() < LEAVE_DISK_GB) return `only ${diskFree().toFixed(0)} GB of disk are free`;
            me.cores = free.slice(0, me.wants).map(({ i }) => i);
            me.started = Date.now();
            // each game has ten ports by the number of its slot, and these are far from those other programs use
            const used = others.filter(place => place.cores && place.game).map(place => [place.slot, place.slot + place.games]);
            me.slot = FIRST_SLOT;
            while (used.some(([from, to]) => me.slot < to && from < me.slot + me.games)) me.slot++;
            save();
            writeFileSync(at('state', 'began', me.who), '');
            return null;
        });
        if (!wait) return { cpus: (me.game ? all : me.cores.map(i => all[i])).flat(), slot: me.slot };
        if (wait !== said && !said) note(`waiting: ${wait}`);
        said = wait;
        await sleep(400 + Math.random() * 300);
    }
}

// ---- the code ----

function repository() {
    if (existsSync(path.join(REPO, 'HEAD'))) return;
    note('copying the repository from GitHub, once');
    git(['clone', '--quiet', '--bare', ORIGIN, `${REPO}.new`]);
    renameSync(`${REPO}.new`, REPO);
}

/** node_modules for this package.json and these patches: the same folder for all that have the same. Returns where it is. */
async function modules(dir) {
    const hash = createHash('sha256').update(process.version);
    const files = ['package.json', ...(existsSync(path.join(dir, 'patches')) ? readdirSync(path.join(dir, 'patches')).sort().map(name => `patches/${name}`) : [])];
    for (const file of files) hash.update(`${file}\0`).update(readFileSync(path.join(dir, file)));
    const home = at('modules', hash.digest('hex').slice(0, 16));
    const done = path.join(home, 'done');
    const claim = path.join(home, 'claim');
    mkdirSync(home, { recursive: true });
    while (!existsSync(done)) {
        let mine = false;
        await locked(() => {
            let by = 0;
            try { by = Number(readFileSync(claim, 'utf8')); } catch { /* nobody */ }
            if (by && alive(by)) return;
            writeFileSync(claim, String(process.pid));
            mine = true;
        });
        if (!mine) {
            await sleep(1000);
            continue;
        }
        if (existsSync(done)) break;
        note('installing the npm packages of this package.json, once');
        // in a folder of its own: an npm that outlived its run would write into the copy all others use
        for (const name of readdirSync(home)) if (name === 'node_modules' || name.startsWith('new-') && !alive(Number(name.slice(4)))) rmSync(path.join(home, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        const fresh = path.join(home, `new-${process.pid}`);
        mkdirSync(path.join(fresh, 'patches'), { recursive: true });
        for (const file of files) writeFileSync(path.join(fresh, file), readFileSync(path.join(dir, file)));
        // not all at once: remote.mjs has to be heard meanwhile
        const npm = spawn('nice', ['-n', '10', 'npm', 'install', '--no-audit', '--no-fund'], { cwd: fresh, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: surroundings(fresh) });
        const endNpm = () => { try { process.kill(-npm.pid, 'SIGKILL'); } catch { /* it has ended */ } };
        process.on('exit', endNpm);
        let said = '';
        for (const stream of [npm.stdout, npm.stderr]) stream.on('data', data => { said += data; });
        const failed = await new Promise(resolve => { npm.on('close', (code, signal) => resolve(code || signal)); });
        process.off('exit', endNpm);
        if (failed) {
            rmSync(fresh, { recursive: true, force: true });
            rmSync(claim, { force: true });
            throw new Error(`npm install failed:\n${said.slice(-3000)}`);
        }
        renameSync(path.join(fresh, 'node_modules'), path.join(home, 'node_modules'));
        writeFileSync(done, '');
        rmSync(fresh, { recursive: true, force: true });
    }
    utimesSync(done, new Date(), new Date());
    return path.join(home, 'node_modules');
}

/** Gives a workspace somebody works in a node_modules of its own, whose files are hard links to the shared ones. */
async function ready(dir) {
    const shared = await modules(dir);
    const own = path.join(dir, 'node_modules');
    const mark = path.join(own, '.shared-from');
    const from = existsSync(mark) ? readFileSync(mark, 'utf8') : null;
    if (from === shared) return note('the npm packages are there already');
    if (from === null && existsSync(own)) throw new Error('this workspace has a node_modules that was not made by this script. Delete it and try again');
    const quietly = (...command) => execFileSync('nice', ['-n', '10', ...command], { stdio: ['ignore', 'inherit', 'inherit'] });
    // A linked file is the same file everywhere. Read-only, a change in place fails instead of changing it for all; npm replaces files, which works
    quietly('find', shared, '-type', 'f', '-perm', '/222', '-exec', 'chmod', 'a-w', '{}', '+');
    rmSync(own, { recursive: true, force: true });
    const half = `${own}.new`; // so that one that was stopped halfway is not taken for a whole one
    rmSync(half, { recursive: true, force: true });
    quietly('cp', '-al', shared, half);
    writeFileSync(path.join(half, '.shared-from'), shared);
    renameSync(half, own);
    note('the npm packages are linked');
}

/** Nothing a run writes to its home or to the folder for temporary files gets out of our folder. */
function surroundings(temp, more = {}) {
    const keep = Object.fromEntries(['PATH', 'LANG', 'USER', 'LOGNAME', 'SHELL', 'TERM'].filter(name => process.env[name]).map(name => [name, process.env[name]]));
    mkdirSync(at('home'), { recursive: true });
    // Java looks at neither HOME nor TMPDIR
    const { JAVA_TOOL_OPTIONS = '', ...others } = more;
    const java = `-Djava.io.tmpdir=${temp} -Duser.home=${at('home')} -XX:-UsePerfData ${JAVA_TOOL_OPTIONS}`.trim();
    // Gradle likes to go on working in a process that another run has left, and it would end together with that run
    const gradle = `-Dorg.gradle.daemon=false -Dorg.gradle.daemon.registry.base=${path.join(temp, 'gradle')}`;
    return { ...keep, JAVA_TOOL_OPTIONS: java, GRADLE_OPTS: gradle, HOME: at('home'), TMPDIR: temp, npm_config_cache: at('npm'), GRADLE_USER_HOME: at('gradle'), MINDCRAFT_TESTS_HOME: HOME,
        MINDCRAFT_TESTS_DIR: at('state', 'runs'), CLIENT_SLOT_DIR: at('state', 'slots'), ...others };
}

// ---- Claude, for the filmed days that the owner allowed ----

const CLAUDE_LAND = 'tests/client/courses/results/land/worlds/';
const CLAUDE_DAY = /^node tests\/client\/courses\/run\.js --suite big --courses day --film --claude --name claude-[\w-]+$/;
// Claude Code finds its sign-in by the home folder, and a run has another one. Only this program gets the owner's, and nothing here looks into it or
// writes down where it is. It tells the model which folder it runs in, so that is an empty one whose name says nothing.
//
// All of this is a guard against mistakes. It does not hold off code that wants around it: a run is the same user as we are.
const MOST_CLAUDE_DAYS = 3; // on one day of the calendar, over all agents
const MOST_CLAUDE_QUESTIONS = 60; // in one of them
const MOST_IN_ALL = 90; // of these three
const CLAUDE_DAYS = at('state', 'claude_days.json');
// The flags are those of src/models/claude_code.js. It takes only the prompt and the model from what it is called with, and ends 124 when no
// answer came in time, 127 when there is no claude, 64 when it is called in another way and 65 after its last question. MOST is their number
const SIGNED_IN = `#!/bin/sh
prompt= model=
while [ $# -gt 0 ]; do
    case "$1" in
        --system-prompt-file) prompt=$2; shift ;;
        --model) model=$2; shift ;;
        --input-format|--output-format) [ "$2" = stream-json ] || { echo "no such format here: $2" >&2; exit 64; }; shift ;;
        --tools) [ -z "$2" ] || { echo "it gets no tools" >&2; exit 64; }; shift ;;
        --print|--verbose|--safe-mode|--strict-mcp-config|--disable-slash-commands|--no-session-persistence) ;;
        *) echo "not for a day of the bot: $1" >&2; exit 64 ;;
    esac
    shift
done
case "$prompt" in
    */../*) prompt= ;;
    */mindcraft-claude-code/system-*.txt) ;;
    *) prompt= ;;
esac
[ -n "$prompt" ] && [ -n "$model" ] || { echo "a prompt of the bot and a model are needed" >&2; exit 64; }
printf x >> "$0.asked" || exit 1
[ "$(wc -c < "$0.asked")" -le MOST ] || { echo "MOST questions were asked" >&2; exit 65; }
HOME=$(getent passwd "$(id -u)" | cut -d: -f6)
export HOME
unset NODE_OPTIONS
cd "$MINDCRAFT_CLAUDE_FOLDER" || exit 1
PATH="$HOME/.local/bin:$PATH"
command -v claude >/dev/null || { echo "claude is not there" >&2; exit 127; }
exec timeout -k 5 60 claude --print --input-format stream-json --output-format stream-json --verbose --system-prompt-file "$prompt" --tools "" \\
    --safe-mode --strict-mcp-config --disable-slash-commands --no-session-persistence --model "$model"
`;

/** The day of the calendar on this machine. */
const today = (now) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

/** Changes the list of days that Claude played. A file that cannot be read is an error, and never a reason to go on without counting. */
function claudeDays(file, how) {
    const days = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
    how(days);
    writeFileSync(`${file}.new`, JSON.stringify(days, null, 1));
    renameSync(`${file}.new`, file);
}

/**
 * Counts a day as it begins, or refuses it. Only for who holds the lock. One in which nothing was asked does not count, and one that broke off, or
 * still plays, counts as if it had asked all it may.
 * @returns {number} how many questions it may ask
 */
export function countClaudeDay(file, { id, name, by = null, now = new Date() }) {
    let most = 0;
    claudeDays(file, days => {
        const played = days.filter(day => day.date === today(now) && day.questions !== 0);
        if (played.length >= MOST_CLAUDE_DAYS) throw new Error(`Claude has played ${played.length} days today: ${played.map(day => day.name).join(', ')}. The owner allowed ${MOST_CLAUDE_DAYS}`);
        const asked = played.reduce((sum, day) => sum + (day.questions ?? day.most ?? MOST_CLAUDE_QUESTIONS), 0);
        if (asked >= MOST_IN_ALL) throw new Error(`Claude has asked ${asked} questions today, and the owner allowed ${MOST_IN_ALL}`);
        most = Math.min(MOST_CLAUDE_QUESTIONS, MOST_IN_ALL - asked);
        days.push({ date: today(now), id, name, by, most, questions: null });
    });
    return most;
}

export const claudeDayEnded = (file, id, questions) => claudeDays(file, days => { days.find(day => day.id === id).questions = questions; });

/** What a run needs to ask Claude, for its surroundings. end removes it. */
async function claudeFor(spec, temp) {
    if (!spec.claude) return { env: {}, end() {} };
    const most = await locked(() => countClaudeDay(CLAUDE_DAYS, { id: spec.id, name: spec.command.at(-1), by: spec.env.TEST_RUN_BY }));
    const folder = mkdtempSync('/tmp/day-');
    const program = path.join(temp, 'claude');
    writeFileSync(program, SIGNED_IN.replaceAll('MOST', String(most)), { mode: 0o700 });
    // the names of the user here, which a film must not show. They are in the system's list of users, and not in the home folder
    const [login, , , , full = ''] = execFileSync('getent', ['passwd', String(process.getuid())], { encoding: 'utf8' }).trim().split(':');
    const names = [login, full.split(',')[0], ...full.split(',')[0].split(' ')].filter(name => name).join('\n');
    return {
        env: { MINDCRAFT_CLAUDE: program, MINDCRAFT_CLAUDE_FOLDER: folder, MINDCRAFT_CLAUDE_NAMES: names, MINDCRAFT_CLAUDE_MOST: String(most) },
        async end() {
            const asked = existsSync(`${program}.asked`) ? Math.min(most, statSync(`${program}.asked`).size) : 0;
            await locked(() => claudeDayEnded(CLAUDE_DAYS, spec.id, asked));
            rmSync(folder, { recursive: true, force: true });
        },
    };
}

// ---- cleaning up ----

const runDir = (id) => at('runs', id);

/** What was sent: refs/runs/<id>, and with .1, .2 ... after it the other commits the command names. */
const refs = () => git(['for-each-ref', '--format=%(refname)', 'refs/runs/'], { cwd: REPO }).split('\n').filter(ref => ref);
const runOf = (ref) => path.basename(ref).split('.')[0];

function forget(id) {
    try { git(['worktree', 'remove', '--force', path.join(runDir(id), 'code')], { cwd: REPO }); } catch { /* not that far, or gone */ }
    for (const ref of refs()) if (runOf(ref) === id) try { git(['update-ref', '-d', ref], { cwd: REPO }); } catch { /* gone */ }
    rmSync(runDir(id), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

function cleanUp() {
    const now = Date.now();
    const running = new Set(places().map(place => place.id));
    // groups whose run is gone, whoever took its place away
    for (const kind of ['games', 'other']) {
        const folder = `${GROUPS}/${NAME}-${kind}.slice`;
        for (const name of existsSync(folder) ? readdirSync(folder) : []) {
            const id = name.startsWith(unitOf('')) && name.endsWith('.scope') ? name.slice(unitOf('').length, -'.scope'.length) : null;
            if (id && !running.has(id)) killRun(id);
        }
    }
    for (const id of existsSync(PACE) ? readdirSync(PACE) : []) if (!running.has(id)) rmSync(path.join(PACE, id), { recursive: true, force: true });
    for (const id of readdirSync(at('runs'))) {
        try { if (!running.has(id) && now - statSync(runDir(id)).mtimeMs > KEEP_RUN_MS) forget(id); } catch { /* somebody else did */ }
    }
    const used = new Set();
    for (const id of readdirSync(at('runs'))) {
        try { used.add(path.basename(path.dirname(readlinkSync(path.join(runDir(id), 'code', 'node_modules'))))); } catch { /* has none */ }
    }
    for (const name of readdirSync(at('modules'))) {
        try {
            if (!used.has(name) && now - statSync(at('modules', name, 'done')).mtimeMs > KEEP_MODULES_MS) rmSync(at('modules', name), { recursive: true, force: true });
        } catch { /* being installed */ }
    }
    // what was sent for a run that never began
    for (const ref of refs()) {
        const id = runOf(ref);
        if (!running.has(id) && !existsSync(runDir(id)) && now - Number(id.split('-')[0]) > KEEP_RUN_MS) git(['update-ref', '-d', ref], { cwd: REPO });
    }
    for (const name of readdirSync(at('bin'))) {
        try { if (now - statSync(at('bin', name)).mtimeMs > KEEP_MODULES_MS) rmSync(at('bin', name)); } catch { /* gone */ }
    }
}

/** Ends whatever a run started, also what has left its process group. */
function killRun(id, group) {
    if (group) try { process.kill(-group, 'SIGKILL'); } catch { /* gone */ }
    // the system knows all that belongs to it, wherever it runs
    const folder = groupOf(id);
    if (folder) {
        try {
            writeFileSync(path.join(folder, 'cgroup.kill'), '1');
            return;
        } catch { /* it has ended, or this system cannot */ }
    }
    if (existsSync(GROUPS)) return; // so nothing of it is left
    for (const pid of readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
        try {
            if (Number(pid) === process.pid) continue;
            if (readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(`MINDCRAFT_TESTS_RUN=${id}`)) process.kill(Number(pid), 'SIGKILL');
        } catch { /* gone, or another user's */ }
    }
}

// ---- results ----

// what a run leaves that is no result
const NO_RESULTS = new Set(['node_modules', '.git', '.gradle', 'build', 'saves', '.fabric', 'candidates', '.cache', 'config']);

/** What the run made: files that are new or changed since it began and that are not part of the code. */
function results(dir, since) {
    const code = new Set(git(['ls-files', '-z'], { cwd: dir }).split('\0'));
    const found = [], changed = [];
    const look = (folder) => {
        for (const entry of readdirSync(path.join(dir, folder), { withFileTypes: true })) {
            const name = path.posix.join(folder, entry.name);
            if (entry.isDirectory()) {
                if (!NO_RESULTS.has(entry.name)) look(name);
            } else if (entry.isFile() && statSync(path.join(dir, name)).mtimeMs >= since) {
                (code.has(name) ? changed : found).push(name);
            }
        }
    };
    look('');
    return { found, changed };
}

// ---- running ----

async function run(spec, lines) {
    if (spec.claude && (spec.games !== 1 || spec.folder || !CLAUDE_DAY.test(spec.command.join(' ')))) throw new Error('--claude is only for the filmed days that the owner allowed');
    // what would reach the program that has the owner's home, or change the code that starts it
    if (spec.claude && Object.keys(spec.env).some(name => !/^TEST_RUN_[A-Z]+$/.test(name))) throw new Error('--claude takes no --env');
    if (spec.claude && Object.keys(spec.files).some(name => !name.startsWith(CLAUDE_LAND) || name.includes('..'))) throw new Error(`--claude takes no --with but ${CLAUDE_LAND}`);
    let over = null; // why it was ended, and the exit code for that
    let child = null;
    const end = (why, code) => {
        if (over) return;
        over = { why, code };
        note(why);
        killRun(spec.id, child?.pid);
        if (!child) process.exit(code);
    };
    let heard = Date.now();
    lines.on('line', () => { heard = Date.now(); });
    lines.on('close', () => end('the other side is gone, so this run ends', 130));
    process.stdout.on('error', () => end('nobody reads the output, so this run ends', 130));
    process.stderr.on('error', () => {});
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => end(`got ${signal}`, 130));
    const watch = setInterval(() => {
        if (Date.now() - heard > SILENCE_S * 1000) end('nothing heard from the other side, so this run ends', 130);
        if (!child) return;
        if (Date.now() - began > spec.minutes * 60000) end(`it took longer than ${spec.minutes} minutes (--minutes)`, 124);
        // others were let in, or kept waiting, by what each asked for: one that held 23 GB instead of 4 kept 65 waiting
        const holds = memoryOf(spec.id);
        if (holds > spec.memory * MOST_MEMORY) end(`it holds ${holds.toFixed(1)} GB of memory and asked for ${spec.memory}, so it ends. If it needs that much, say so with --memory`, 76);
        if (memoryFree() < STOP_MEMORY_GB) {
            // the one that took most beyond what it asked for, or else the youngest
            const running = places().filter(place => place.cores).map(place => ({ ...place, over: memoryOf(place.id) - place.memory }));
            const first = running.sort((a, b) => Math.max(0, b.over) - Math.max(0, a.over) || b.started - a.started)[0];
            if (first?.id === spec.id) end(`only ${memoryFree().toFixed(1)} GB of memory were left on this machine, and this run ${first.over > 0 ? `took ${first.over.toFixed(1)} GB more than it asked for` : 'is the youngest'}, so it ends`, 75);
        }
    }, 2000);

    const { cpus, slot } = await takePlace(spec);
    await locked(cleanUp);
    const dir = path.join(runDir(spec.id), 'code');
    const temp = path.join(runDir(spec.id), 'tmp');
    mkdirSync(temp, { recursive: true });
    git(['worktree', 'add', '--quiet', '--detach', dir, spec.commit], { cwd: REPO });
    if (existsSync(path.join(dir, 'package.json'))) symlinkSync(await modules(dir), path.join(dir, 'node_modules'));
    for (const [name, text] of Object.entries(spec.files)) {
        mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
        writeFileSync(path.join(dir, name), Buffer.from(text, 'base64'));
    }
    await sleep(20); // so that the results are younger than the code
    const began = Date.now();
    note(`running on ${cpus.length} threads of ${os.hostname()}`);
    const pace = path.join(PACE, spec.id);
    if (spec.games) mkdirSync(pace, { recursive: true });
    const claude = await claudeFor(spec, temp);
    const before = [...group(!!spec.games, spec.id, spec.memory), 'nice', '-n', '10', 'taskset', '-c', cpus.join(',')];
    child = spawn(before[0], [...before.slice(1), ...spec.command], { cwd: path.join(dir, spec.folder), detached: true, stdio: ['ignore', 'inherit', 'inherit'],
        env: surroundings(temp, { ...spec.env, ...claude.env, ...(spec.games ? { CLIENT_TEST_SLOT: String(slot), MINDCRAFT_TESTS_PACE: pace, JAVA_TOOL_OPTIONS: `-XX:ActiveProcessorCount=${GAME_THREADS}` } : {}), MINDCRAFT_TESTS_RUN: spec.id }) });
    const code = await new Promise(resolve => {
        child.on('error', error => { note(error.message); resolve(127); });
        child.on('exit', (code, signal) => resolve(code ?? 128 + (os.constants.signals[signal] ?? 0)));
    });
    if (code === 137 && !over) note(`something was killed. If it grew very fast, it may have gone over ${spec.memory * WALL_MEMORY} GB, ${WALL_MEMORY} times what it asked for with --memory`);
    killRun(spec.id, child.pid); // what it left running
    await claude.end();
    rmSync(pace, { recursive: true, force: true });
    clearInterval(watch);
    const { found, changed } = results(dir, began);
    rmSync(temp, { recursive: true, force: true });
    writeFileSync(path.join(runDir(spec.id), 'results'), found.join('\0'));
    if (changed.length) {
        writeFileSync(path.join(runDir(spec.id), 'changed'), changed.join('\0'));
        note(`the run changed files that belong to the code; they stay here: ${changed.slice(0, 10).join(', ')}`);
    }
    note(`exit code ${over?.code ?? code} after ${((Date.now() - began) / 1000).toFixed(0)} s, ${found.length} files to bring back`);
    process.exit(over?.code ?? code);
}

async function take(id) {
    const list = path.join(runDir(id), 'results');
    if (!existsSync(list)) return;
    const dir = path.join(runDir(id), 'code');
    const names = readFileSync(list, 'utf8').split('\0').filter(name => name);
    let mb = 0;
    const fits = names.map(name => ({ name, size: statSync(path.join(dir, name)).size })).sort((a, b) => a.size - b.size)
        .filter(({ size }) => (mb += size / 2 ** 20) <= MAX_BACK_MB).map(({ name }) => name);
    const stay = fits.length < names.length || existsSync(path.join(runDir(id), 'changed'));
    if (fits.length < names.length) note(`${names.length - fits.length} of the largest files were left behind: more than ${MAX_BACK_MB} MB`);
    if (fits.length) {
        writeFileSync(list, fits.join('\0'));
        const tar = spawn('tar', ['-czf', '-', '--null', '--verbatim-files-from', '-T', list], { cwd: dir, stdio: ['ignore', 'inherit', 'inherit'] });
        const code = await new Promise(resolve => { tar.on('close', resolve); });
        if (code) process.exit(70);
    }
    if (stay) process.exit(SOME_STAYED);
}

// ---- what was asked ----

async function main() {
    for (const folder of ['bin', 'runs', 'modules', 'state/places', 'state/runs', 'state/slots', 'state/began']) mkdirSync(at(folder), { recursive: true });
    const lines = createInterface({ input: process.stdin });
    const first = await new Promise(resolve => {
        lines.once('line', resolve);
        lines.once('close', () => resolve(null));
    });
    if (first === null) process.exit(130);
    const asked = JSON.parse(first);
    if (process.argv[2] === 'prepare') repository();
    else if (process.argv[2] === 'take') await take(asked.id);
    else if (process.argv[2] === 'forget') await locked(() => forget(asked.id));
    else if (process.argv[2] === 'ready') await ready(asked.dir);
    else await run(asked, lines);
    process.exit(0);
}

// the tests take parts of it
if (realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main().catch(error => {
    note(error.message);
    process.exit(70);
});
