// The files with prompts that the claude-code model hands to its CLI: none may stay behind. No model is called.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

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
    assert.match(prompt, /^You are a player\.\n\n[^.]*its own computer and account[^.]*nothing to do with the game[^.]*go on playing\.\s*$/, stderr);
    // told to keep quiet about them, it stepped out of the game to say so
    assert.doesNotMatch(prompt, /never|do not|reveal/i);
});
