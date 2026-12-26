// node harness/many.mjs <processes> <from> <to> <families> [versions]: run.mjs in several processes
import { spawn } from 'node:child_process';
import { FAMILIES } from './worlds.mjs';
const [n, from, to, names, which = 'main,new', mode = ''] = process.argv.slice(2);
const jobs = [];
for (const f of names === 'all' ? Object.keys(FAMILIES) : names.split(',')) for (let s = Number(from); s < Number(to); s += 5) jobs.push([s, Math.min(s + 5, Number(to)), f]);
const work = async () => { while (jobs.length) { const [a, b, f] = jobs.shift(); await new Promise(done => { const p = spawn(process.execPath, ['harness/run.mjs', a, b, f, which, mode], { stdio: ['ignore', 'inherit', 'pipe'] }); let err = ''; p.stderr.on('data', d => err += d); p.on('exit', code => { if (code) console.error(f, a, err.slice(0, 500)); done(); }); }); } };
await Promise.all(Array.from({ length: Number(n) }, work));
