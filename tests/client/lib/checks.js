// What the tests are written with: checks, waits, and the child processes to end afterwards.

import { spawn, spawnSync } from 'node:child_process';
import process from 'node:process';
import { checked, sectionBegan, waitsFor } from './wall.js';

const began = Date.now();
const children = [];

/** How many checks failed so far, and how many there were. */
export const count = { failures: 0, checks: 0 };

export const sleep = (ms) => new Promise(resolve => { setTimeout(resolve, ms); });
export const seconds = () => Math.round((Date.now() - began) / 1000);
export const section = (name) => {
    console.log(`\n-- ${name} (${seconds()} s)`);
    sectionBegan(name);
};

export function check(what, ok, detail = '') {
    count.checks++;
    if (!ok) count.failures++;
    checked(what, ok, detail);
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${detail === '' ? '' : `  [${detail}]`}`);
}

/** Waits until fn gives something, and returns it. */
export async function until(what, fn, limit = 15) {
    const end = Date.now() + limit * 1000;
    const over = waitsFor(what);
    try {
        while (Date.now() < end) {
            const value = await fn();
            if (value) return value;
            await sleep(50);
        }
    } finally {
        over();
    }
    throw new Error(`Waited ${limit} s for: ${what}`);
}

/** Starts a process that ends with the test. What it writes is in its text. */
export function start(command, args, options) {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
    child.text = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { child.text += data; });
    child.on('error', error => { child.text += error.message; });
    children.push(child);
    return child;
}

/** A process and all that it started, and those started, as Windows ends them. */
function familyOf(pid) {
    const all = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' }).stdout.trim().split('\n').map(line => line.trim().split(/\s+/).map(Number));
    const family = [pid];
    for (const parent of family) family.push(...all.filter(([, of]) => of === parent).map(([child]) => child));
    return family;
}

export function kill(child) {
    if (child.exitCode !== null || child.signalCode !== null) return; // its number may be another program's by now
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']);
    else for (const pid of familyOf(child.pid)) try { process.kill(pid, 'SIGKILL'); } catch { /* it ended with the others */ }
}

export function killAll() {
    children.forEach(kill);
}
