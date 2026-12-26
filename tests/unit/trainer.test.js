// The tasks of trainer-mod, and that what goes into a world says nothing of what is looked at.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readTask, shown } from '../../trainer-mod/tasks/check.js';

const folder = fileURLToPath(new URL('../../trainer-mod/tasks/', import.meta.url));
const files = readdirSync(folder).filter(name => name.endsWith('.json'));

test('every task is whole, and only its story goes into the world', () => {
    assert.ok(files.length >= 3);
    for (const name of files) {
        const task = readTask(path.join(folder, name));
        assert.equal(`${task.id}.json`, name);
        assert.deepEqual(Object.keys(shown(task)), ['id', 'title', 'text']);
    }
});

test('a task that hints or lacks something is refused', () => {
    const temp = mkdtempSync(path.join(os.tmpdir(), 'trainer-'));
    const file = path.join(temp, 'one.json');
    const good = readTask(path.join(folder, files[0]));
    for (const [change, says] of [[{ text: 'We watch how you walk.' }, /hint/], [{ id: 'No Good' }, /id:/], [{ title: '../up' }, /title:/], [{ hidden: undefined }, /hidden:/]]) {
        writeFileSync(file, JSON.stringify({ ...good, ...change }));
        assert.throws(() => readTask(file), says);
    }
    rmSync(temp, { recursive: true });
});
