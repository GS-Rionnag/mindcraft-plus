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
import { Claude, MOST_DAYS, book, realBrain, settle, withoutOwner } from '../client/courses/big/claude.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const messages = [{ role: 'system', content: 'You are a player.' }, { role: 'user', content: 'What next?' }];
const DISCONNECTED = 'My brain disconnected, try again.';
const model = (answer, problem = null) => ({ model_name: 'claude-x', problem, asked: [], sendRequest(...request) { this.asked.push(request); return Promise.resolve(answer); } });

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
    const { think, used } = realBrain(why => stops.push(why), { model: claude, most: 3 });
    for (let i = 0; i < 5; i++) await think(messages);
    assert.equal(claude.asked.length, 3);
    assert.equal(used.questions, 3);
    assert.deepEqual(stops, ['asked 3 questions']);
    assert.deepEqual(claude.asked[0], [messages.slice(1), 'You are a player.']);
});

test('a day ends at once when Claude is not signed in, and after three questions without an answer', async () => {
    for (const [problem, times] of [['Claude Code is not signed in.', 1], [null, 3]]) {
        const stops = [], claude = model(DISCONNECTED, problem);
        const { think } = realBrain(why => stops.push(why), { model: claude });
        for (let i = 0; i < 6; i++) await think(messages);
        assert.equal(claude.asked.length, times);
        assert.deepEqual(stops, [problem ?? 'Claude did not answer 3 times']);
    }
});

test('the film tells which model answered, how long it took and what it said', async (t) => {
    const told = [];
    const { think } = realBrain(() => {}, { model: model('I need wood.\n```command\n{"name":"goToSurface"}\n```') });
    const { url, close } = await serve(event => told.push(event), { think });
    t.after(close);
    await (await fetch(`${url}/chat/completions`, { method: 'POST', body: JSON.stringify({ model: 'x', messages }) })).json();
    const { data, text } = told.at(-1);
    assert.equal(text, 'I need wood.\n{"name":"goToSurface"}');
    assert.equal(data.by, 'claude-x');
    assert.equal(data.made_up, false);
    assert.ok(data.seconds >= 0 && data.seconds < 5);
});

test('the fourth day of one date is refused, for all agents, and one in which nothing was asked does not count', () => temporary(dir => {
    const file = path.join(dir, 'recordings/claude_days.json');
    const now = new Date(2026, 11, 25, 23, 50);
    for (let i = 0; i < MOST_DAYS; i++) book(file, { run: `claude-${i}`, now });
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

test('only the program itself gets the home of the user, and it starts in an empty folder', { skip: spawnSync('sh', ['-c', 'true']).status !== 0 }, () => temporary(dir => {
    const script = readFileSync(path.join(root, 'tests/remote/there.mjs'), 'utf8').match(/const SIGNED_IN = `([\s\S]*?)`;/)[1];
    const [bin, folder] = ['bin', 'empty'].map(name => path.join(dir, name));
    [bin, folder].forEach(name => mkdirSync(name));
    // in place of the system's list of users, and of Claude
    for (const [name, text] of [['getent', 'echo "u:x:1:1::/real/home:/bin/sh"'], ['claude', 'echo "$HOME|$(basename "$(pwd)")|$1|$2"'], ['wrapper', script.replace(/^#!.*\n/, '')]]) {
        writeFileSync(path.join(bin, name), `#!/bin/sh\n${text}\n`);
        chmodSync(path.join(bin, name), 0o755);
    }
    const { stdout, stderr } = spawnSync('sh', [path.join(bin, 'wrapper'), '--print', 'two words'], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, HOME: '/own/home', MINDCRAFT_CLAUDE_FOLDER: folder } });
    assert.equal(stdout.trim(), '/real/home|empty|--print|two words', stderr);
}));
