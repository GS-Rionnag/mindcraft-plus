// Writes the numbers behind the runs in a folder of results anew: node tests/client/courses/numbers.js results/<name>

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { writeNumbers } from './lib/numbers_report.js';

const given = process.argv[2] ?? '';
const out = [given, path.join(path.dirname(fileURLToPath(import.meta.url)), given)].find(dir => given && existsSync(path.join(dir, 'results.json')));
if (out) {
    writeNumbers(out, JSON.parse(readFileSync(path.join(out, 'results.json'), 'utf8')));
    console.log(`Written in ${path.join(out, 'numbers')}`);
} else {
    console.error('Name a folder of results, such as results/2026-12-25-20-10-00.');
    process.exitCode = 1;
}
