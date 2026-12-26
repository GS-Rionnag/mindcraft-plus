// The days of the big run in which the real Claude decides: the limits the owner set. Nothing here asks Claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { serve } from '../client/courses/big/brain.js';
import { Claude, MOST_DAYS, book, cleanResults, realBrain, settle, withoutOwner } from '../client/courses/big/claude.js';
import { countQuestions } from '../client/courses/big/questions.js';
import { listen } from '../client/courses/big/listen.js';
import { finish, writeEvents } from '../client/recording/store.js';
import { claudeDayEnded, countClaudeDay } from '../remote/there.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const messages = [{ role: 'system', content: 'You are a player.' }, { role: 'user', content: 'What next?' }];
const DISCONNECTED = 'My brain disconnected, try again.';
const model = (answer, problem = null) => ({ model_name: 'claude-x', problem, reason: 'the limit is reached', asked: [], sendRequest(...request) { this.asked.push(request); return Promise.resolve(answer); } });

async function temporary(work) {
    const dir = mkdtempSync(path.join(tmpdir(), 'claude-day-'));
    try {
        return await work(dir);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

test('a day ends at its most questions, and nothing is asked after that', async () => {
    const stops = [], claude = model('I walk.');
    const { think, total } = realBrain(why => stops.push(why), { model: claude, most: 3 });
    for (let i = 0; i < 5; i++) await think(messages);
    assert.equal(claude.asked.length, 3);
    assert.equal(total().questions, 3);
    assert.deepEqual(stops, ['Claude had asked its 3 questions']);
    assert.deepEqual(claude.asked[0], [messages.slice(1), 'You are a player.']);
});

test('a day ends at once when Claude is not signed in, and after three questions without an answer', async () => {
    for (const [problem, times] of [['Claude Code is not signed in.', 1], [null, 3]]) {
        const stops = [], claude = model(DISCONNECTED, problem);
        const { think } = realBrain(why => stops.push(why), { model: claude });
        for (let i = 0; i < 6; i++) await think(messages);
        assert.equal(claude.asked.length, times);
        assert.deepEqual(stops, [problem ?? 'Claude did not answer 3 times: the limit is reached']);
    }
});

test('the film tells which model answered, how long it took and what it said', async (t) => {
    const told = [];
    const times = { all_ms: 900, duration_ms: 700, duration_api_ms: 600 };
    const { think } = realBrain(() => {}, { model: { ...model('I need wood.\n```command\n{"name":"goToSurface"}\n```'), times } });
    const { url, close } = await serve(event => told.push(event), { think });
    t.after(close);
    await (await fetch(`${url}/chat/completions`, { method: 'POST', body: JSON.stringify({ model: 'x', messages }) })).json();
    const { data, text } = told.at(-1);
    assert.equal(text, 'I need wood.\n{"name":"goToSurface"}');
    assert.equal(data.by, 'claude-x');
    assert.equal(data.made_up, false);
    assert.deepEqual(data.times, times, 'and what a start of the program costs');
    assert.ok(data.seconds >= 0 && data.seconds < 5);
});

test('the fourth day of one date is refused, for all agents, and one in which nothing was asked does not count', () => temporary(dir => {
    const file = path.join(dir, 'recordings/claude_days.json');
    const now = new Date(2026, 11, 25, 23, 50);
    for (let i = 0; i < MOST_DAYS; i++) {
        book(file, { run: `claude-${i}`, now });
        settle(file, `claude-${i}`, { questions: 20, seconds: 50, result: 'home' });
    }
    assert.throws(() => book(file, { run: 'claude-more', now }), /3 days today/);
    settle(file, 'claude-0', { questions: 0, seconds: 0, result: 'the game went down' });
    book(file, { run: 'claude-more', now });
    settle(file, 'claude-more', { questions: 31, seconds: 80.4, result: 'home' });
    assert.throws(() => book(file, { run: 'claude-again', now }), /3 days today/);
    book(file, { run: 'claude-next', now: new Date(2026, 11, 26, 0, 5) });
    const { date, questions, seconds } = JSON.parse(readFileSync(file, 'utf8')).find(({ run }) => run === 'claude-more');
    assert.deepEqual([date, questions, seconds], ['2026-12-25', 31, 80]);
    writeFileSync(`${file}.lock`, '');
    assert.throws(() => book(file, { run: 'claude-x', now: new Date(2026, 11, 27) }), /Somebody else/);
}));

test('nothing that Claude says, and no error, names the folder or the address of the owner', async () => {
    assert.equal(withoutOwner('spawn /home/somebody/x/claude ENOENT, "/home/somebody"'), 'spawn ~/x/claude ENOENT, "~"');
    assert.equal(withoutOwner('in C:\\Users\\somebody\\x'), 'in ~\\x');
    const said = 'I go to 12, 64. Is some.body+x@mail.example.org you, or <a@b.co>?\n```command\n{"name":"goToSurface"}\n```';
    const { think } = realBrain(() => {}, { model: model(said) });
    assert.equal((await think(messages)).text, said.replace('some.body+x@mail.example.org', '(an address)').replace('a@b.co', '(an address)'));
});

test('an address goes out however it is written, and then the name in it alone too, and nothing that is none', () => {
    for (const text of ['jane.doe@mail.example.org', 'JANE.DOE@MAIL.EXAMPLE.ORG', 'jane.doe at mail.example.org', 'jane.doe [at] mail [dot] org', 'jane dot doe at mail dot org', 'jane.doe\\u0040mail.example.org',
        'jane.doe%40mail.example.org', 'jane.doe@ mail.example.org', 'jane.doe@nzxt']) assert.equal(withoutOwner(`Is ${text}, you?`, []), 'Is (an address), you?', text);
    assert.equal(withoutOwner('So Jane.Doe, or jane_doe', []), 'So (a name), or (a name)');
    assert.equal(withoutOwner('\\/home\\/peter\\/x -home-peter-x, ~peter', ['peter']), '~\\/x -home-(a name)-x, ~(a name)');
    for (const text of ['I am at home.Then I walk to 12.5', 'I put 5 logs @ 12.30, 64', 'I arrive at the hill. No tree is at 12.4', '{"name":"goToCoordinates","params":{"x":1.5,"y":64}}']) assert.equal(withoutOwner(text, ['Max']), text);
});

test('a name that only this PC knows goes out of the results that came back', () => temporary(dir => {
    mkdirSync(path.join(dir, 'recordings/x'), { recursive: true });
    const [events, film] = ['events.jsonl', 'film.mp4'].map(name => path.join(dir, 'recordings/x', name));
    writeFileSync(events, '{"text":"Hello Peter!"}\n');
    writeFileSync(film, 'peter');
    writeFileSync(path.join(dir, 'days.json'), '[]');
    assert.deepEqual(cleanResults(dir, ['peter', '']), [path.join('recordings/x', 'events.jsonl')]);
    assert.equal(readFileSync(events, 'utf8'), '{"text":"Hello (a name)!"}\n');
    assert.equal(readFileSync(film, 'utf8'), 'peter');
}));

test('a question without an answer is told as one, with why, and not as something Claude said', async (t) => {
    const events = [], state = {};
    const { think, total } = realBrain(() => {}, { model: model(DISCONNECTED) });
    const { url, close } = await serve(listen(events, state), { think });
    t.after(close);
    const { choices } = await (await fetch(`${url}/chat/completions`, { method: 'POST', body: JSON.stringify({ model: 'x', messages }) })).json();
    assert.equal(choices[0].message.content, DISCONNECTED);
    const { text, data } = events.at(-1);
    assert.equal(text, 'Claude gave no answer: the limit is reached. Nobody decided in its place');
    assert.deepEqual([data.by, data.failed, state.last_answer], ['nobody', 'the limit is reached', undefined]);
    assert.deepEqual([total().failed, total().reason], [1, 'the limit is reached']);
});

test('a question that hangs has failed after a while, and one that still waits is counted too', async () => {
    const silent = { model_name: 'claude-x', problem: null, reason: null, sendRequest: () => new Promise(() => {}) };
    const { think, total } = realBrain(() => {}, { model: silent, seconds: 0.2 });
    const answer = think(messages);
    assert.deepEqual([total().questions, total().failed], [1, 1]);
    assert.equal((await answer).by, 'nobody');
    assert.equal(total().failed, 1);
    assert.ok(total().seconds >= 0.19);
});

test('the machine where the days play counts them by the date on which they begin, whoever starts them', () => temporary(dir => {
    const file = path.join(dir, 'claude_days.json');
    const late = new Date(2026, 11, 25, 23, 50);
    for (let i = 0; i < MOST_DAYS; i++) {
        countClaudeDay(file, { id: `r${i}`, name: `claude-${i}`, now: late });
        claudeDayEnded(file, `r${i}`, 20);
    }
    assert.throws(() => countClaudeDay(file, { id: 'r3', name: 'claude-3', now: late }), /3 days today/);
    claudeDayEnded(file, 'r1', 0); // nothing was asked
    countClaudeDay(file, { id: 'r3', name: 'claude-3', now: late });
    claudeDayEnded(file, 'r3', 12);
    assert.throws(() => countClaudeDay(file, { id: 'r4', name: 'claude-4', now: late }), /3 days today/);
    countClaudeDay(file, { id: 'r4', name: 'claude-4', now: new Date(2026, 11, 26, 0, 1) });
    writeFileSync(file, '[{');
    assert.throws(() => countClaudeDay(file, { id: 'r5', name: 'claude-5', now: new Date(2026, 11, 27) }));
}));

test('all days of one date have 90 questions together, and a day gets what is left of them', () => temporary(dir => {
    const file = path.join(dir, 'claude_days.json'), now = new Date(2026, 11, 25, 20);
    const begin = (id) => countClaudeDay(file, { id, name: id, now });
    assert.equal(begin('a'), 60);
    assert.equal(begin('b'), 30); // the first still plays, and may ask all of its own
    assert.throws(() => begin('c'), /90 questions today/);
    claudeDayEnded(file, 'a', 25);
    claudeDayEnded(file, 'b', 30);
    assert.equal(begin('c'), 35);
    const here = path.join(dir, 'here.json');
    for (const run of ['a', 'b']) {
        book(here, { run, now });
        settle(here, run, { questions: 45, seconds: 1, result: 'home' });
    }
    assert.throws(() => book(here, { run: 'c', now }), /90 questions today/);
}));

test('it can be counted what the first day with Claude spent its questions on', () => {
    const { commands, ...count } = countQuestions(JSON.parse(readFileSync(path.join(root, 'tests/unit/samples/claude_day_1.json'), 'utf8')));
    assert.deepEqual(count, { all: 60, until: 13, looked: 16, shortened: 4, silent: 2, failed: 0 });
    assert.equal(commands.placeHere, 22);
});

test('shortening the conversation beside the game takes no answer from the other questions, and nobody waits for it', async () => {
    const at = (n, kind, text, number) => ({ wall: 1000 + 50 * n, kind, text, data: { n: number } });
    const task = (n) => ({ wall: 1000 + 50 * n, kind: 'task', text: 'goTo', data: { name: 'goTo' } });
    const events = [at(2, 'question', 'shorten the conversation', 1), at(2, 'question', 'what next', 2), at(4, 'answer', 'notes', 1), at(6, 'answer', 'I go', 2), task(7),
        at(10, 'question', 'shorten the conversation', 3), at(10, 'question', 'what next', 4), at(12, 'answer', 'I go', 4), task(13), at(16, 'answer', 'notes', 3)];
    const { all, shortened, silent } = countQuestions(events);
    assert.deepEqual([all, shortened, silent], [4, 2, 0]);
    await temporary(dir => {
        writeFileSync(path.join(dir, 'run.json'), '{}');
        writeFileSync(path.join(dir, 'ticks.jsonl'), Array.from({ length: 20 }, (_, n) => `${JSON.stringify({ wall: 1000 + 50 * n, tick: n, ms: 50, at: [0, 64, 0] })}\n`).join(''));
        writeEvents(dir, events);
        const waited = finish(dir).rows.flatMap(({ n, waits }) => waits ? [n] : []);
        assert.deepEqual(waited, [2, 3, 4, 5, 6, 10, 11, 12]);
    });
});

test('when the program is not there, neither the reason nor the log tells where it was looked for', async (t) => {
    const before = process.env.MINDCRAFT_CLAUDE, logged = [];
    process.env.MINDCRAFT_CLAUDE = '/home/somebody/tests/claude.exe'; // .exe, so that no shell starts it on Windows
    t.mock.method(console, 'log', text => logged.push(text));
    t.after(() => { if (before === undefined) delete process.env.MINDCRAFT_CLAUDE; else process.env.MINDCRAFT_CLAUDE = before; });
    const stops = [];
    await realBrain(why => stops.push(why), { model: new Claude() }).think(messages);
    assert.match(stops[0], /was not found at "claude"/);
    assert.doesNotMatch([...stops, ...logged].join(), /somebody/);
});

test('the remote tool gives Claude to nothing but such a day', () => {
    const day = 'node tests/client/courses/run.js --suite big --courses day --film --claude --name claude-1';
    for (const [games, command] of [['1', 'npm test'], ['1', `${day} --repeats 4`], ['1', `bash -c "${day}"`], ['1', `${day}; env`], ['2', day]]) {
        const { status, stderr } = spawnSync(process.execPath, ['tests/remote/remote.mjs', '--claude', '--games', games, '--host', 'nowhere.invalid', '--', ...command.split(' ')], { cwd: root, encoding: 'utf8' });
        assert.equal(status, 2, command);
        assert.match(stderr, /only for the filmed days/);
    }
    for (const more of [['--env', 'NODE_OPTIONS=-r x'], ['--env', 'TEST_RUN_WHY'], ['--with', 'tests/client/courses/results/days1']]) {
        const { status, stderr } = spawnSync(process.execPath, ['tests/remote/remote.mjs', '--claude', '--games', '1', ...more, '--host', 'nowhere.invalid', '--', ...day.split(' ')], { cwd: root, encoding: 'utf8' });
        assert.equal(status, 2, more.join(' '));
        assert.match(stderr, /takes no --env/);
    }
    const rule = (file) => readFileSync(path.join(root, 'tests/remote', file), 'utf8').match(/^const CLAUDE_DAY = (.*?);/m)[1];
    assert.equal(rule('remote.mjs'), rule('there.mjs'));
    assert.match(day, new RegExp(rule('there.mjs').slice(1, -1)));
});

// The wrapper of there.mjs around a made-up Claude
const wrapped = (work) => temporary(dir => {
    const script = readFileSync(path.join(root, 'tests/remote/there.mjs'), 'utf8').replaceAll('\r', '').match(/const SIGNED_IN = `([\s\S]*?)`;/)[1].replaceAll('\\\\', '\\').replaceAll('MOST', '60');
    const [bin, folder] = ['bin', 'empty'].map(name => path.join(dir, name));
    [bin, folder].forEach(name => mkdirSync(name));
    const put = (name, text) => {
        writeFileSync(path.join(bin, name), `#!/bin/sh\n${text}\n`);
        chmodSync(path.join(bin, name), 0o755);
    };
    put('getent', 'echo "u:x:1:1::/real/home:/bin/sh"'); // in place of the system's list of users
    put('claude', 'echo "$HOME|$(basename "$(pwd)")"; for one in "$@"; do echo "[$one]"; done');
    put('timeout', 'echo "$1 $2 $3"; shift 3; exec "$@"');
    put('wrapper', script.replace(/^#!.*\n/, ''));
    const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, HOME: '/own/home', MINDCRAFT_CLAUDE_FOLDER: folder };
    return work({ bin, put, start: (...args) => spawnSync('sh', [path.join(bin, 'wrapper'), ...args], { encoding: 'utf8', env }) });
});
const no_shell = { skip: spawnSync('sh', ['-c', 'true']).status !== 0 };
const PROMPT = '/x/mindcraft-claude-code/system-1-2-ab.txt';

/** What the bot's class starts claude with. */
function flagsOfTheClass() {
    const source = readFileSync(path.join(root, 'src/models/claude_code.js'), 'utf8').match(/const args = \[([\s\S]*?)\n {8}\];/)[1].replace(/\/\/.*$/gm, '');
    return [...source.matchAll(/'([^']*)'|(prompt_file)/g)].map(([, flag, prompt]) => prompt ? PROMPT : flag);
}

test('only the program itself gets the home of the user, it starts in an empty folder, and with the flags of the class', no_shell, () => wrapped(({ start }) => {
    const flags = [...flagsOfTheClass(), '--model', 'claude-haiku-5-5'];
    const { stdout, stderr } = start(...flags);
    const [limit, where, ...given] = stdout.trim().split(/\r?\n/);
    assert.equal(where, '/real/home|empty', stderr);
    assert.equal(limit, '-k 5 60');
    assert.deepEqual(given.map(one => one.slice(1, -1)), flags);
}));

test('Claude is not started in another way, nor for a 61st question', no_shell, () => wrapped(({ bin, put, start }) => {
    const good = ['--print', '--system-prompt-file', PROMPT, '--model', 'x'];
    for (const args of [[...good, '--add-dir', '/'], [...good, '--tools', 'Bash'], [...good, 'auth'], ['auth', 'status'], ['--model', 'x'], ['--system-prompt-file', '/real/home/secret.txt', '--model', 'x'],
        ['--system-prompt-file', '/x/mindcraft-claude-code/system-/../../secret.txt', '--model', 'x']]) {
        const { status, stdout } = start(...args);
        assert.deepEqual([status, stdout], [64, ''], args.join(' '));
    }
    writeFileSync(path.join(bin, 'wrapper.asked'), 'x'.repeat(59));
    assert.equal(start(...good).status, 0);
    assert.equal(start(...good).status, 65);
    rmSync(path.join(bin, 'wrapper.asked'));
    put('wrapper', readFileSync(path.join(bin, 'wrapper'), 'utf8').replace('command -v claude', 'command -v no-such-claude'));
    assert.equal(start(...good).status, 127);
}));

test('a wrapper that finds no claude counts as one that is not there, and one that waited too long says so', async (t) => {
    const claude = new Claude();
    for (const [code, reason, problem] of [[127, /exit code 127/, /was not found/], [124, /nothing came within a minute/, null], [1, /limit/, null]]) {
        t.mock.method(Object.getPrototypeOf(Claude.prototype), '_run', () => Promise.reject(new Error(`Claude Code failed (exit code ${code}): you have hit your limit`)));
        assert.equal(await claude.sendRequest(messages.slice(1), 'x'), DISCONNECTED);
        assert.match(claude.reason, reason);
        if (problem) assert.match(claude.problem, problem);
        else assert.equal(claude.problem, null);
    }
});
