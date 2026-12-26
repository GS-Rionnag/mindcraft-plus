// For those who work on the test machine itself (NZXT): makes a workspace there ready, and runs what is heavy in the queue all runs share.
//
//   node tests/remote/agent.mjs                               the npm packages, as links to the copy all workspaces share. Under a minute
//   node tests/remote/agent.mjs [options] -- <command>        runs a command, such as npm test. The options are those of remote.mjs
//
// A run is what remote.mjs does from another machine, without ssh: a copy of the workspace as it is now, so you can go on editing.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const HOME = path.join(os.homedir(), 'mindcraft-tests');
if (process.platform !== 'linux' || !existsSync(HOME)) {
    console.error('agent.mjs is for the test machine itself. From elsewhere: node tests/remote/remote.mjs -- <command>');
    process.exit(2);
}

const args = process.argv.slice(2);
const split = args.indexOf('--');
if (!args.length) {
    const { status } = spawnSync(process.execPath, [file('there.mjs'), 'ready'], { input: JSON.stringify({ dir: file('../..') }) + '\n', stdio: ['pipe', 'inherit', 'inherit'] });
    process.exit(status ?? 1);
}
if (split < 0) {
    console.error('Usage: agent.mjs, or agent.mjs [options of remote.mjs] -- <command>');
    process.exit(2);
}
// a test game that is not said to be one would share its cores with simulations
const options = args.slice(0, split);
const line = args.slice(split + 1).join(' ');
const plays = /test:client|tests\/client\/[\w/]+\.js/.test(line) && !args.includes('--list');
if (plays && !options.includes('--games')) {
    const games = line.match(/--games[ =](\d+)/)?.[1];
    if (!games && line.includes('crowd.js')) {
        console.error('crowd.js plays in several games at once: say how many at most, as in agent.mjs --games 4 -- node tests/client/crowd.js 1 2 4');
        process.exit(2);
    }
    options.push('--games', games ?? '1');
}
const temp = path.join(HOME, 'tmp'); // nothing goes to /tmp
mkdirSync(temp, { recursive: true });
const child = spawn(process.execPath, [file('remote.mjs'), '--host', 'local', ...options, ...args.slice(split)],
    { stdio: 'inherit', env: { ...process.env, TMPDIR: temp, MINDCRAFT_REMOTE_PARENT: String(process.pid) } }); // it ends when this is killed
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal));
child.on('exit', (code) => process.exit(code ?? 130));
