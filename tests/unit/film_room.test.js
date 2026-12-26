import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import process from 'node:process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { giveRoomBack, roomForFilm } from '../client/lib/card.js';

const card = new URL('../client/lib/card.js', import.meta.url).href;
const first = 20000 + process.pid % 5000;

test('a film waits until fewer than the most are made, also when another process was killed', async () => {
    const other = spawn(process.execPath, ['--input-type=module', '-e',
        `import { roomForFilm } from '${card}'; await roomForFilm({ first: ${first}, most: 1 }); console.log('has it'); setInterval(() => {}, 1000);`],
    { cwd: fileURLToPath(new URL('../..', import.meta.url)), stdio: ['ignore', 'pipe', 'inherit'] });
    try {
        await once(other.stdout, 'data');
        await assert.rejects(roomForFilm({ first, most: 1, wait: 0 }), /1 others are being made/);
        await roomForFilm({ first, most: 2, wait: 0 }); // there is a second place
        giveRoomBack();
        const gone = once(other, 'exit');
        other.kill('SIGKILL');
        await gone;
        await roomForFilm({ first, most: 1, wait: 10 });
    } finally {
        other.kill('SIGKILL');
        giveRoomBack();
    }
});
