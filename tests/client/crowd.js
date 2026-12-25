// How many test games can run at once on this machine: plays the same thing in 1, 2, 4 ... games and says how evenly they ran.
//
// Usage: node tests/client/crowd.js 1 2 4 8        with -- and a command it plays that: node tests/client/crowd.js 4 8 -- node tests/client/terrain.js 2
//
// Each game is a process of its own, with the slot numbers from CLIENT_TEST_SLOT on. It stops before the memory of the machine runs out.

import { spawn } from 'node:child_process';
import os from 'node:os';
import process from 'node:process';
import { readFileSync } from 'node:fs';
import { buildClient } from './lib/build.js';
import { kill } from './lib/checks.js';

const LEAST_FREE_GB = 12;
const split = process.argv.indexOf('--');
const crowds = process.argv.slice(2, split < 0 ? undefined : split).map(Number);
const command = split < 0 ? ['node', 'tests/client/run.js', 'look', 'walk'] : process.argv.slice(split + 1);
const first = Number(process.env.CLIENT_TEST_SLOT ?? 0);

function memoryFree() {
    if (process.platform !== 'linux') return os.freemem() / 2 ** 30;
    return Number(readFileSync('/proc/meminfo', 'utf8').match(/MemAvailable:\s+(\d+)/)[1]) / 2 ** 20;
}

function processor() {
    const times = os.cpus().map(cpu => cpu.times);
    const idle = times.reduce((sum, { idle }) => sum + idle, 0);
    return { idle, all: times.reduce((sum, time) => sum + Object.values(time).reduce((a, b) => a + b, 0), 0) };
}

async function crowd(count) {
    const before = memoryFree();
    let least = before;
    const cpu = processor();
    const began = Date.now();
    const games = Array.from({ length: count }, (_, i) => {
        const child = spawn(command[0], command.slice(1), { env: { ...process.env, CLIENT_TEST_SLOT: String(first + i) } });
        child.text = '';
        for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { child.text += data; });
        return child;
    });
    let short = false;
    const watch = setInterval(() => {
        least = Math.min(least, memoryFree());
        if (memoryFree() < LEAST_FREE_GB && !short) {
            short = true;
            games.forEach(kill);
        }
    }, 500);
    await Promise.all(games.map(child => new Promise(resolve => { child.on('close', resolve); })));
    clearInterval(watch);
    const now = processor();
    const seconds = (Date.now() - began) / 1000;
    const threads = os.cpus().length * (1 - (now.idle - cpu.idle) / (now.all - cpu.all));
    console.log(`\n${count} at once: ${seconds.toFixed(0)} s, ${threads.toFixed(1)} of ${os.cpus().length} threads busy on the machine, ${(before - least).toFixed(1)} GB of memory at most${short ? '. STOPPED: too little memory left' : ''}`);
    for (const child of games) {
        const lines = child.text.split('\n').filter(line => /^FAIL|passed|FAILED|ticks 50 ms|started with/.test(line.trim()));
        console.log(lines.map(line => `  ${line.trim().slice(0, 400)}`).join('\n'));
    }
    return !short;
}

async function main() {
    console.log(`built in ${(await buildClient()).seconds.toFixed(1)} s`);
    for (const count of crowds) if (!await crowd(count)) break;
}

main().then(() => process.exit(0), error => {
    console.error(error);
    process.exit(1);
});
