// Plays one filmed day of the big run in which the real Claude decides, on nzxt:
//   node tests/client/courses/big/claude_day.js [--from <commit>]
// The owner allowed three on one day of the calendar, over all agents. The count is claude_days.json beside the recordings on this PC. The film
// comes to results/<name>/recordings, and not to the owner's page by itself.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { recordings_folder } from '../../recording/store.js';
import { book, dateOf, settle } from './claude.js';

const argv = yargs(hideBin(process.argv)).option('from', { type: 'string', describe: 'The commit to play, if not this workspace as it is' }).strict().parse();
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const count = path.join(recordings_folder(), 'claude_days.json');
const now = new Date();
const name = `claude-${dateOf(now)}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;

book(count, { run: name, now });
const { status } = spawnSync(process.execPath, ['tests/remote/remote.mjs', '--claude', '--games', '1', '--minutes', '40', '--with', 'tests/client/courses/results/land/worlds', ...argv.from ? ['--from', argv.from] : [], '--',
    'node', 'tests/client/courses/run.js', '--suite', 'big', '--courses', 'day', '--film', '--claude', '--name', name], { cwd: root, stdio: 'inherit' });
const file = path.join(root, 'tests/client/courses/results', name, 'days.json');
const [day] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
if (day?.claude) {
    settle(count, name, { ...day.claude, result: day.result });
    console.log(`${name}: ${day.result}. ${day.claude.questions} questions, ${Math.round(day.claude.seconds)} s of thinking, ${day.claude.failed} without an answer`);
} else console.log(`It is not known what ${name} asked, so it counts as a day. If it never began, write 0 for its questions in ${count}.`);
process.exitCode = status ?? 1;
