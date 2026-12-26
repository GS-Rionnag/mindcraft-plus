// Brings up the owner's page and the page for everyone, and brings back one that ends. For after a restart of the PC.
//
// Usage: node tests/wall/start.mjs [public]     public: only the one for everyone. TEST_WALL_FILMS names the folders with films, as for the pages themselves
//
// Nothing starts it by itself. A page that runs already is left alone, also when somebody else started it.

import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, statSync, renameSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { guestEnv, guestFlags, guest_folder, publicEnv, publicFlags } from './public_start.js';
import { PublicState, public_folder } from './public_state.js';

const here = path.dirname(fileURLToPath(import.meta.url));
mkdirSync(public_folder, { recursive: true }); // before node is told that it may be read
new PublicState().begin(); // which the public page may not write itself
mkdirSync(path.join(guest_folder, 'box', 'notes'), { recursive: true });
const env = publicEnv(process.env);
const owner = { script: 'server.js', port: Number(process.env.TEST_WALL_PORT ?? 8600), env: process.env };
const everyone = { script: 'public.js', port: Number(process.env.TEST_PUBLIC_PORT ?? 8610), env, flags: publicFlags() };
// only beside a public page that was started here: another one has its own
const copies = { script: 'public_copies.js', env, beside: everyone };
// for invited people. Its packages are its own, and where nobody has installed them nobody is invited
const guests = existsSync(path.join(here, 'guests', 'node_modules')) ? [{ script: 'guests/guest.js', port: Number(process.env.TEST_GUEST_PORT ?? 8611), env: guestEnv(process.env), flags: guestFlags() }] : [];
if (!guests.length) console.log('No page for guests: npm ci --ignore-scripts in tests/wall/guests makes it ready.');
const PAGES = process.argv[2] === 'public' ? [everyone, copies, ...guests] : [owner, everyone, copies, ...guests];
const LOOK_MS = 10000, LONGEST_MS = 5 * 60000, MOST_LOG = 5 * 1024 * 1024;

const answers = (port) => new Promise(resolve => {
    const socket = net.connect({ host: '127.0.0.1', port, timeout: 3000 });
    const end = (does) => { socket.destroy(); resolve(does); };
    socket.on('connect', () => end(true));
    socket.on('timeout', () => end(true)); // something is there
    socket.on('error', () => end(false));
});

function start(page) {
    const log = path.join(public_folder, `${path.basename(page.script)}.log`);
    try { if (statSync(log).size > MOST_LOG) renameSync(log, `${log}.old`); } catch { /* the first */ }
    const out = openSync(log, 'a');
    page.child = spawn(process.execPath, [...page.flags ?? [], path.join(here, page.script)], { cwd: path.join(here, '../..'), env: page.env, stdio: ['ignore', out, out], windowsHide: true });
    closeSync(out);
    page.began = Date.now();
    console.log(`${new Date().toLocaleString('sv-SE')} started ${page.script}${page.port ? `: http://127.0.0.1:${page.port}` : ''}`);
    const gone = () => { page.child = null; };
    page.child.on('exit', gone);
    page.child.on('error', gone);
}

async function look(page) {
    if (page.child || Date.now() < (page.next ?? 0) || (page.beside ? !page.beside.child : await answers(page.port))) return;
    // one that ends again and again is started less and less often
    page.wait = page.began && Date.now() - page.began < LONGEST_MS ? Math.min(LONGEST_MS, (page.wait ?? LOOK_MS) * 2) : LOOK_MS;
    page.next = Date.now() + page.wait;
    start(page);
}

const all = () => { for (const page of PAGES) look(page).catch(error => console.error(error.message)); };
all();
setInterval(all, LOOK_MS);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
    for (const { child } of PAGES) child?.kill();
    process.exit();
});
