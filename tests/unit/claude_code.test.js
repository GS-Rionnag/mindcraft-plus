// The files with prompts that the claude-code model hands to its CLI: none may stay behind. No model is called.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { ClaudeCode, withoutAddresses } from '../../src/models/claude_code.js';

const temp = mkdtempSync(path.join(tmpdir(), 'mindcraft-prompts-'));
after(() => rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
const folder = path.join(temp, 'mindcraft-claude-code');
const prompts = () => readdirSync(folder).filter(name => name.startsWith('system-'));

/** Runs code with the model in a process whose temp folder is that of the test, and node itself as a CLI that fails. */
const args = (code) => ['--input-type=module', '-e', `
    import { ClaudeCode } from ${JSON.stringify(pathToFileURL(path.resolve('src/models/claude_code.js')).href)};
    const model = new ClaudeCode('', '', { cli_path: process.execPath });
    ${code}`];
const env = { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp };

test('the prompt is deleted when the process ends in the middle of an answer', () => {
    // the prompt is written at once, so that it is there when the process ends in the same turn
    const { stdout, stderr, status } = spawnSync(process.execPath, args(`
        import { readdirSync } from 'node:fs';
        model.sendRequest([{ role: 'user', content: 'hi' }], 'diamond_ore at 7, 60, 9');
        console.log('there:', readdirSync(${JSON.stringify(folder)}).length);
        process.exit(1);`), { env, encoding: 'utf8' });
    assert.equal(status, 1, stderr);
    assert.match(stdout, /there: 1/);
    assert.deepEqual(prompts(), []);
});

test('the prompt of a process that was killed is deleted by the next start, and that of one that runs is not', async () => {
    mkdirSync(folder, { recursive: true });
    const gone = spawnSync(process.execPath, ['-e', '']).pid;
    const running = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
    try {
        writeFileSync(path.join(folder, `system-${gone}-1-a.txt`), 'old');
        writeFileSync(path.join(folder, `system-${running.pid}-1-a.txt`), 'in use');
        assert.equal(spawnSync(process.execPath, args(''), { env }).status, 0);
        assert.deepEqual(prompts(), [`system-${running.pid}-1-a.txt`]);
        assert.ok(existsSync(folder));
    } finally {
        const ended = new Promise(resolve => { running.once('exit', resolve); });
        running.kill();
        await ended;
    }
});

test('the prompt says in one sentence what the lines of the program are, and that the game goes on', () => {
    const { stdout, stderr } = spawnSync(process.execPath, args(`
        import { readFileSync, readdirSync } from 'node:fs';
        model.sendRequest([{ role: 'user', content: 'hi' }], 'You are a player.');
        console.log('PROMPT' + readFileSync(${JSON.stringify(folder)} + '/' + readdirSync(${JSON.stringify(folder)}).find(name => name.includes('-' + process.pid + '-')), 'utf8'));
        process.exit(1);`), { env, encoding: 'utf8' });
    const prompt = stdout.split('PROMPT')[1];
    assert.match(prompt, /^You are a player\.\n\n[^.]*its own computer and account[^.]*nothing to do with the game[^.]*leave them out of what you say and just go on playing\.\s*$/, stderr);
    // told to keep quiet about them, it stepped out of the game to say so
    assert.doesNotMatch(prompt, /never|do not|reveal/i);
});

test('it writes down how long the program ran, and what the program says it took', { skip: process.platform === 'win32' && 'the stand-in program is a shell script' }, async (t) => {
    // the names of the result line are those in the program's own description of it, 2.1.241
    const program = path.join(temp, 'stand-in.sh');
    writeFileSync(program, '#!/bin/sh\ncat > /dev/null\nsleep 0.1\necho \'{"type":"result","subtype":"success","is_error":false,"duration_ms":70,"duration_api_ms":50,"result":"I walk."}\'\n', { mode: 0o700 });
    const log = t.mock.method(console, 'log', () => {});
    const model = new ClaudeCode('', '', { cli_path: program });
    assert.equal(await model.sendRequest([{ role: 'user', content: 'hi' }], 'x'), 'I walk.');
    const { all_ms, ...own } = model.times;
    assert.deepEqual(own, { duration_ms: 70, duration_api_ms: 50 });
    assert.ok(all_ms >= 100, `${all_ms} ms`);
    assert.ok(log.mock.calls.some(({ arguments: [line] }) => line === `Claude Code took ${all_ms} ms: 70 by its own count, of these 50 for the model.`));
});

const command = (name, params) => `Here you are.\n\`\`\`command\n${JSON.stringify({ name, params })}\n\`\`\``;

/** What the bot gets when the model answers so. */
function answered(t, text, { system = 'You are a player.', asked = 'What next?' } = {}) {
    t.mock.method(ClaudeCode.prototype, '_run', () => Promise.resolve(text));
    t.mock.method(console, 'log', () => {});
    return new ClaudeCode('').sendRequest([{ role: 'user', content: asked }], system);
}

test('no e-mail address gets into the chat, on a sign or into a log, however it is written', async (t) => {
    for (const address of ['kim.sample@mail.example.org', 'KIM.SAMPLE@Example.Org', 'kim.sample at example.org', 'kim dot sample at example dot org', 'kim.sample [at] example [dot] org', 'kim.sample(at)example.org',
        'kim.sample%40example.org', 'kim.sample\\u0040example.org', 'kim.sample @ example.org', 'kim.sample @example.org', 'kim+games@example.co.uk']) {
        assert.equal(await answered(t, `I am ${address}, hello!`), 'I am (an address), hello!', address);
        for (const [name, params] of [['openChat', { message: `write to ${address}` }], ['placeSign', { lines: ['mail', address] }]]) {
            const got = await answered(t, command(name, params).replaceAll('\\\\u0040', '\\u0040'));
            assert.doesNotMatch(got, /sample|games|example/i, address);
            assert.equal(JSON.parse(got.match(/\{.*\}/)[0]).name, name);
        }
    }
    t.mock.method(ClaudeCode.prototype, '_run', () => Promise.reject(new Error('the limit of kim.sample@example.org is reached')));
    const log = t.mock.method(console, 'log', () => {});
    await new ClaudeCode('').sendRequest([{ role: 'user', content: 'x' }], 'x');
    assert.doesNotMatch(log.mock.calls.map(call => call.arguments.join()).join(), /sample/);
});

test('the name before the @ goes out alone too, but not when it is one the bot told, such as a player', async (t) => {
    await answered(t, 'I am robin.sample@example.org');
    assert.equal(await answered(t, 'Robin Sample is the owner'), '(a name) is the owner');
    const follow = command('followPlayer', { player_name: 'robin_sample' });
    assert.equal(await answered(t, follow, { asked: 'robin_sample: follow me' }), follow);
});

test('an answer without an address stays exactly as it was', async (t) => {
    for (const text of ['', 'I give @a a torch. Hi @Steve.how are you?', 'Come on, @Alex_99!', 'Max@Home asked, and x@y too', command('newAction', { prompt: 'run /tp @s 1.5 64 -3.2, then /kill @e[type=item,distance=..5]' }),
        command('goToCoordinates', { x: 1.5, y: 64, z: -3.25 }), 'I am at home.Then I look at me.it is dark', 'We meet at spawn, 12.5 blocks away. 5 logs @ 12.30, 64', 'Look at the hill. Dot by dot I walk at dusk',
        "@decorator.name and const a = b.c;\n\tskills.log(bot, 'at ' + pos.x);"]) assert.equal(await answered(t, text), text);
    // and a very long one is read at once
    const began = Date.now();
    for (const part of ['a', 'a.', 'a dot ', 'a at ', 'a-', '@', 'a@', ' ', '( ', 'a.a@']) withoutAddresses(part.repeat(50000));
    assert.ok(Date.now() - began < 5000, `${Date.now() - began} ms`);
});
