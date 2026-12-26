// Runs a command of this repository on another machine, as if it ran here: its output comes as it is written, its exit code is the exit code,
// and the files it made are put in this workspace. It is for tests and simulations, which else take the processor of the PC people work on.
//
//   node tests/remote/remote.mjs [options] -- <command>
//
//   node tests/remote/remote.mjs -- npm test
//   node tests/remote/remote.mjs --cores 6 -- node tests/unit/path_timing.js
//
//   --from <folder or commit>   what to run: the workspace this is started in, with its changes, unless given
//   --cores <n>                 processor cores it gets, 4 if not given. Take what the script really uses. It sees twice as many threads
//   --games <n>                 it plays in so many test games at once: they go before simulations, and start while the machine holds more. The
//                               command gets the number of the first in CLIENT_TEST_SLOT and may use the n - 1 after it too. --memory is 2 a
//                               game if not given, and --cores says nothing
//   --first                     go before all others: only for what others wait on
//   --last                      let all others go first: for long series nobody waits for
//   --memory <GB>               it needs at most, 4 if not given. A command that takes more than twice as much is ended, with code 76
//   --minutes <n>               it is ended after so long, 120 if not given
//   --with <file or folder>     something git ignores that the command needs. Can be given more than once
//   --env <NAME>                an environment variable to take along, or NAME=value. Can be given more than once
//   --claude                    lets the command ask the owner's Claude. Only the filmed days that they allowed, see big/claude_day.js in
//                               tests/client/courses: other commands are refused, and a fourth on one day of the calendar. That guards against
//                               mistakes. Code in a workspace that wants around it could
//   --no-back                   leave the files it made there
//   --host <name>               the ssh name of the machine, nzxt if not given (or MINDCRAFT_TEST_HOST). local is this machine, without ssh:
//                               agent.mjs is for that
//
// The workspace goes there as a git commit nobody sees: new files too, unless git ignores them, and only what the other side does not have.
// Your index, branch and files are not touched. When this is stopped, in whatever way, the run there is stopped as well.
// Its own exit codes: 69 the other machine cannot be reached and nothing ran, 70 something else went wrong before it ran, or its
// results did not arrive, 255 the connection was lost, and those at the top of there.mjs.
// Where to look when something is wrong there: there.mjs.

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const SSH = ['-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=10', '-o', 'ServerAliveCountMax=6', '-o', 'ConnectTimeout=20'];
const HOME = 'mindcraft-tests'; // in the home folder there
const SECRETS = /(^|\/)(keys\.json.*|\.env(\..*)?|.*\.pem|id_[a-z0-9]+|credentials.*|client\.json)$/i;
const LOOKS_LIKE_ONE = /(^|\/)keys\.example\.json$/i;
const MAX_WITH_MB = 100;

const CLAUDE_LAND = 'tests/client/courses/results/land/worlds';
const CLAUDE_DAY = /^node tests\/client\/courses\/run\.js --suite big --courses day --film --claude --name claude-[\w-]+$/; // as in there.mjs

const usage = (problem) => {
    console.error(problem);
    console.error('Usage: remote.mjs [--from <folder or commit>] [--cores n] [--games n] [--first | --last] [--memory GB] [--minutes n] [--with path] [--env NAME] [--no-back] [--host name] -- <command>');
    process.exit(2);
};

const split = process.argv.indexOf('--');
let command = split < 0 ? [] : process.argv.slice(split + 1);
if (!command.length) usage('There is no command after --.');
if (command.length === 1 && /\s/.test(command[0])) command = ['bash', '-c', command[0]]; // a whole line for a shell
const options = { from: null, cores: 0, memory: 0, minutes: 120, with: [], env: [], back: true, games: 0, first: false, last: false, claude: false, host: process.env.MINDCRAFT_TEST_HOST ?? 'nzxt' };
for (let args = process.argv.slice(2, split); args.length;) {
    const name = args.shift().replace(/^--/, '');
    if (name === 'no-back') options.back = false;
    else if (name === 'first' || name === 'last' || name === 'claude') options[name] = true;
    else if (!(name in options) || !args.length) usage(`Unknown option or no value: --${name}`);
    else if (Array.isArray(options[name])) options[name].push(args.shift());
    else if (typeof options[name] === 'number') options[name] = Number(args.shift());
    else options[name] = args.shift();
}
// there.mjs refuses it as well
if (options.claude && (options.games !== 1 || !CLAUDE_DAY.test(command.join(' ')))) usage('--claude is only for the filmed days that the owner allowed. Start one with node tests/client/courses/big/claude_day.js');
if (options.claude && (options.env.length || options.with.some(name => name !== CLAUDE_LAND))) usage(`--claude takes no --env, and no --with but ${CLAUDE_LAND}`);
options.cores ||= options.games ? 2 * options.games : 4;
options.memory ||= options.games ? 2 * options.games : 4; // a game with its bot and test takes 1.1 to 2.4
if (![options.cores, options.memory, options.minutes].every(n => n > 0)) usage('--cores, --memory and --minutes have to be numbers above 0.');

const git = (args, more = {}) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 2 ** 28, ...more }).trim();

/** The commit to run, and the folder in the repository to run in. from is a folder or a commit. */
function code(from) {
    const start = from && existsSync(from) ? path.resolve(from) : process.cwd();
    const root = git(['rev-parse', '--show-toplevel'], { cwd: start });
    if (from && !existsSync(from)) return { root, folder: '', commit: git(['rev-parse', '--verify', `${from}^{commit}`], { cwd: root }) };
    // what the workspace holds now, written down by an index of our own
    const temp = mkdtempSync(path.join(os.tmpdir(), 'mindcraft-remote-'));
    try {
        const index = path.join(temp, 'index');
        const own = git(['rev-parse', '--path-format=absolute', '--git-path', 'index'], { cwd: root });
        if (existsSync(own)) copyFileSync(own, index); // which saves reading every file again
        const env = { ...process.env, GIT_INDEX_FILE: index };
        git(['add', '--all'], { cwd: root, env });
        const secret = git(['diff', '--cached', '--name-only', '-z', 'HEAD'], { cwd: root, env }).split('\0').filter(name => SECRETS.test(name) && !LOOKS_LIKE_ONE.test(name));
        if (secret.length) usage(`These may hold secrets and git does not ignore them, so nothing was sent: ${secret.join(', ')}`);
        const who = { GIT_AUTHOR_NAME: 'remote test', GIT_AUTHOR_EMAIL: 'test@localhost', GIT_COMMITTER_NAME: 'remote test', GIT_COMMITTER_EMAIL: 'test@localhost' };
        const commit = git(['commit-tree', git(['write-tree'], { cwd: root, env }), '-p', 'HEAD', '-m', 'workspace'], { cwd: root, env: { ...env, ...who } });
        return { root, folder: path.relative(root, start).replaceAll('\\', '/'), commit };
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
}

/**
 * Names in the command that mean other code: --candidates old=main,idea=../folder and --against <commit>. A branch there is as old as the
 * copy of the repository, HEAD is what was sent just now, and another workspace of this PC does not exist. So they become commits, which go
 * along. A folder inside the workspace that is sent stays a folder: it holds code of its own.
 */
function otherCode(words) {
    const commits = [];
    const start = options.from && existsSync(options.from) ? path.resolve(options.from) : process.cwd();
    const top = (folder) => path.resolve(git(['rev-parse', '--show-toplevel'], { cwd: folder }));
    const resolved = (where) => {
        if (/[$`*?]|^~/.test(where)) usage(`Only the shell there would know what ${where} is. Name the commit or the folder itself after --candidates or --against.`);
        if (existsSync(where) && statSync(where).isDirectory() && top(where) !== realpathSync.native(path.resolve(where))) {
            const folder = path.resolve(where);
            const root = top(start);
            if (top(folder) !== root) usage(`${where} is a folder inside another workspace. Name that workspace, or put the folder into this one.`);
            if (spawnSync('git', ['check-ignore', '--quiet', folder], { cwd: root }).status === 0) options.with.push(folder);
            return path.relative(start, folder).replaceAll('\\', '/');
        }
        const { commit } = code(where);
        commits.push(commit);
        return commit;
    };
    const named = (list) => list.split(',').map(entry => {
        const at = entry.indexOf('=');
        const [name, where] = at < 0 ? [entry, entry] : [entry.slice(0, at), entry.slice(at + 1)];
        if (where === 'base') return entry; // the code that is sent
        return `${at < 0 ? path.basename(name).replace(/[^\w.-]/g, '_') : name}=${resolved(where)}`;
    }).join(',');
    const both = (option, value) => option === '--candidates' ? named(value) : value === 'base' ? value : resolved(value);
    const changed = words.map((word, i) => {
        // a line for a shell. What stands in quotes can hold no spaces here, as names of commits have none
        if (/\s/.test(word)) return word.replace(/(--candidates|--against)(=|\s+)(["']?)([^\s"';|&()<>]+)/g, (_, option, between, quote, value) => `${option}${between}${quote}${both(option, value)}`);
        const given = word.match(/^(--candidates|--against)=(.*)$/);
        const option = given?.[1] ?? words[i - 1];
        const value = given?.[2] ?? word;
        if (option !== '--candidates' && option !== '--against') return word;
        const now = both(option, value);
        return given ? `${option}=${now}` : now;
    });
    return { command: changed, commits: [...new Set(commits)] };
}

/** Files git ignores, by name, for the run. */
function extra(root) {
    const files = {};
    let size = 0;
    const add = (file) => {
        if (statSync(file).isDirectory()) return readdirSync(file).forEach(name => add(path.join(file, name)));
        const name = path.relative(root, file).replaceAll('\\', '/');
        if (name.startsWith('..')) usage(`--with ${file} is not in the workspace.`);
        if (SECRETS.test(name)) usage(`${name} may hold secrets, so nothing was sent.`);
        size += statSync(file).size;
        if (size > MAX_WITH_MB * 2 ** 20) usage(`--with is more than ${MAX_WITH_MB} MB.`);
        files[name] = readFileSync(file).toString('base64');
    };
    for (const name of options.with) add(path.resolve(name));
    // a course run looks into the folder of its results: it adds to them, or refuses when there are some. What it writes anew each time
    // goes along as well, so that the new one replaces it here
    const name = command.join(' ').match(/courses[\\/]run\.js.*--name[ =]([\w.-]+)/)?.[1];
    const results = name && path.join(root, 'tests/client/courses/results', path.basename(name));
    if (results && existsSync(path.join(results, 'results.json'))) {
        for (const file of readdirSync(results, { recursive: true })) if (/(^results\.json|\.md|\.log)$/.test(file) && !file.includes('.from-')) add(path.join(results, file));
    }
    return files;
}

// the other machine may be this one, for those who work on it: the same queue, only without ssh
const local = options.host === 'local';
const over = (command) => local ? ['bash', ['-c', `cd && ${command}`]] : ['ssh', [...SSH, options.host, command]];
const repo = local ? path.join(os.homedir(), HOME, 'repo.git') : `${options.host}:${HOME}/repo.git`;

const there = fileURLToPath(new URL('there.mjs', import.meta.url));
const script = `${HOME}/bin/there-${createHash('sha256').update(readFileSync(there)).digest('hex').slice(0, 12)}.mjs`;

const sleep = (ms) => new Promise(resolve => { setTimeout(resolve, ms); });

/** The other side refuses connections when many come at the same moment. Tries again as long as that is all that went wrong. */
async function patiently(connect) {
    for (let tries = 1; ; tries++) {
        const result = await connect();
        if (!result.refused || tries === 6) return result;
        await sleep(1000 * tries * (0.5 + Math.random()));
    }
}

function unreachable(why) {
    console.error(`remote: ${options.host} cannot be reached with ssh: ${why}`);
    process.exit(69);
}

const staying = (id) => `What the run made stays on ${options.host} for six hours, in ~/${HOME}/runs/${id}/code`;

/** Makes sure that there.mjs and the repository are there. */
async function prepare() {
    const ssh = (command, more) => patiently(() => {
        const { status, stderr } = spawnSync(...over(command), { encoding: 'utf8', ...more });
        return { status, stderr, refused: status === 255 };
    });
    const known = await ssh(`test -d ${HOME}/repo.git && touch ${script} 2>/dev/null && test -s ${script}`);
    if (!known.status) return;
    const put = await ssh(`mkdir -p ${HOME}/bin && cat > ${script}.$$ && mv ${script}.$$ ${script}`, { input: readFileSync(there) });
    if (put.refused) unreachable(put.stderr);
    if (put.status) throw new Error(`there.mjs could not be put on ${options.host}: ${put.stderr}`);
    const made = await ssh(`node ${script} prepare`, { input: '{}\n' });
    if (made.status) throw new Error(`the repository could not be copied there: ${made.stderr}`);
}

const SOME_STAYED = 3; // the exit code of take when not all could come

/** Brings the results and unpacks them into a folder of their own. Returns 'all', 'some' when the rest stays there, or null when that went wrong. */
async function fetchTo(folder, id) {
    // the tar of Windows, since the one of Git takes C: for the name of a computer
    const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
    const from = spawn(...over(`node ${script} take`), { stdio: ['pipe', 'pipe', 'inherit'] });
    from.stdin.on('error', () => {});
    from.stdin.end(JSON.stringify({ id }) + '\n');
    const fetched = new Promise(resolve => { from.on('close', resolve); });
    let to = null, unpacked = Promise.resolve(0);
    from.stdout.on('data', data => { // nothing comes when there is nothing to bring
        if (!to) {
            to = spawn(tar, ['-xzf', '-'], { cwd: folder, stdio: ['pipe', 'ignore', 'inherit'] });
            to.stdin.on('error', () => {});
            unpacked = new Promise(resolve => { to.on('close', resolve); });
        }
        to.stdin.write(data);
    });
    from.stdout.on('end', () => to?.stdin.end());
    const code = await fetched;
    if (await unpacked) return null;
    return code === 0 ? 'all' : code === SOME_STAYED ? 'some' : null;
}

/** Puts the results into the workspace. A file that is there already stays, unless it is the one that was sent. Returns what fetchTo does. */
async function takeBack(id, root, sent) {
    const temp = mkdtempSync(path.join(os.tmpdir(), 'mindcraft-remote-'));
    try {
        const came = await fetchTo(temp, id);
        if (!came) {
            console.error(`remote: the results did not all arrive. ${staying(id)}`);
            return null;
        }
        const beside = [];
        let bytes = 0;
        for (const entry of readdirSync(temp, { recursive: true, withFileTypes: true })) {
            if (!entry.isFile()) continue;
            const file = path.join(entry.parentPath, entry.name);
            const name = path.relative(temp, file).replaceAll('\\', '/');
            let to = path.join(root, name);
            if (existsSync(to)) {
                const here = statSync(to).isFile() ? readFileSync(to) : null;
                if (here && here.equals(readFileSync(file))) continue;
                if (!here || here.toString('base64') !== sent[name]) {
                    to = `${to}.from-${id}`;
                    beside.push(name);
                }
            }
            mkdirSync(path.dirname(to), { recursive: true });
            copyFileSync(file, to);
            bytes += statSync(to).size;
        }
        if (bytes) console.error(`remote: brought back ${(bytes / 2 ** 20).toFixed(1)} MB`);
        if (beside.length) console.error(`remote: these were here already and stay. What came is beside them, with .from-${id} after the name: ${beside.slice(0, 10).join(', ')}`);
        if (came === 'some') console.error(`remote: not all of it came. ${staying(id)}`);
        return came;
    } catch (error) {
        console.error(`remote: the results could not be written: ${error.message}. ${staying(id)}`);
        return null;
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
}

let sent; // what goes there: root, folder, commit, files, others
try {
    const { commits, command: named } = otherCode(command);
    command = named;
    sent = { ...code(options.from), others: commits };
    sent.files = extra(sent.root);
} catch (error) {
    console.error(`remote: ${String(error.stderr || error.message).trim()}`);
    process.exit(70);
}
const { root, folder, commit, files, others } = sent;
const env = {};
for (const entry of [...options.env, 'TEST_RUN_BY', 'TEST_RUN_FOR', 'TEST_RUN_WHY', 'TEST_RUN_ID']) {
    const [name, ...value] = entry.split('=');
    const given = value.length ? value.join('=') : process.env[name];
    if (given !== undefined) env[name] = given;
}
// so that whoever looks at the runs there knows whose this is
env.TEST_RUN_BY ??= process.env.ORCA_AGENT_SESSION_ID ?? '';
env.TEST_RUN_FOR ??= path.basename(root);

const id = `${Date.now()}-${randomBytes(3).toString('hex')}`;
const speech = { cores: options.cores, memory: options.memory, minutes: options.minutes, games: options.games, first: options.first, last: options.last, claude: options.claude };
let stop = () => process.exit(130);

/** Runs it there. refused is whether there was no connection at all, so that nothing has begun. */
function run() {
    return new Promise(resolve => {
        const child = spawn(...over(`node ${script} run`), { stdio: ['pipe', 'pipe', 'pipe'] });
        let heard = false;
        let ended = false; // by itself, which a code of 255 does not tell
        let complaint = '';
        for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
            from.on('data', data => {
                if (/there: exit code 255 /.test(String(data))) ended = true;
                if (!heard && from === child.stderr && /^(ssh|kex_|Connection|client_loop|banner)/i.test(String(data))) complaint += data;
                else {
                    heard = true;
                    to.write(data);
                }
            });
        }
        child.stdin.on('error', () => {});
        child.stdin.write(JSON.stringify({ id, commit, folder, command, env, files, who: env.TEST_RUN_FOR, ...speech }) + '\n');
        const alive = setInterval(() => child.stdin.write('\n'), 5000);
        stop = () => child.stdin.end(); // it ends the run there, and then ends itself
        child.on('close', code => {
            clearInterval(alive);
            resolve({ code, complaint, lost: code === 255 && !ended, refused: code === 255 && !heard });
        });
    });
}

async function main() {
    await prepare();
    const pushed = await patiently(() => {
        const { status, stderr } = spawnSync('git', ['push', '--quiet', '--no-verify', repo, `${commit}:refs/runs/${id}`, ...others.map((other, i) => `${other}:refs/runs/${id}.${i + 1}`)],
            { cwd: root, encoding: 'utf8', env: { ...process.env, GIT_SSH_COMMAND: `ssh ${SSH.join(' ')}` } });
        return { status, stderr, refused: status !== 0 };
    });
    if (pushed.status) throw new Error(`the code could not be sent: ${pushed.stderr}`);
    const { code, complaint, lost } = await patiently(run);
    if (lost) console.error(`remote: the connection was lost. What still ran there ends by itself. ${complaint}`);
    const came = lost ? null : options.back ? await takeBack(id, root, files) : 'some';
    if (!options.back && !lost) console.error(`remote: ${staying(id)}`);
    // only when they are all here: until then they are nowhere else
    if (came === 'all') spawnSync(...over(`node ${script} forget`), { input: JSON.stringify({ id }) + '\n', stdio: ['pipe', 'ignore', 'ignore'] });
    process.exitCode = (code ?? 1) || (came ? 0 : 70); // whoever reads the results next must not take missing ones for good ones
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop());
// client-slot.mjs starts this and may be killed without a word
const parent = Number(process.env.MINDCRAFT_REMOTE_PARENT);
if (parent) {
    setInterval(() => {
        try { process.kill(parent, 0); } catch (error) { if (error.code !== 'EPERM') stop(); }
    }, 3000).unref();
}
main().then(() => process.stdout.write('', () => process.exit()), error => {
    console.error(`remote: ${error.message}`);
    process.exit(70);
});
