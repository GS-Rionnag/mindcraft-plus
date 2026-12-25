// A candidate is a version of the code that plays the courses: its src/, and the mod from its client-mod/. It is copied
// when a run begins, so that work going on in its folder does not get into the run half way.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { root } from '../../lib/places.js';

export const MAX_CANDIDATES = 16;
const all_copies = path.join(path.dirname(fileURLToPath(import.meta.url)), '../candidates');
// each process has its own: a second one that shared it once deleted the code of a race that was still going on
const copies = path.join(all_copies, String(process.pid));

const PARTS = ['main.js', 'settings.js', 'package.json', 'src', 'profiles', 'bots/execTemplate.js', 'bots/lintTemplate.js',
    'client-mod/src/main', 'client-mod/input-only-allowed.txt'];
// what not every version has: the owner's numbers for the hands, and what the candidate is about
export const LIMITS = 'human_limits.json';
const IDEA = 'IDEA.md';
const STAND_IN = 'stand_in.json'; // see stand_in.js

const git = (args, options = {}) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options }).trim();

function hashOf(dir) {
    const hash = createHash('sha256');
    const add = (at) => {
        for (const entry of readdirSync(at, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
            const file = path.join(at, entry.name);
            if (entry.isDirectory()) add(file);
            else hash.update(path.relative(dir, file).replaceAll('\\', '/') + '\0').update(readFileSync(file, 'utf8').replaceAll('\r\n', '\n'));
        }
    };
    add(dir);
    return hash.digest('hex').slice(0, 10);
}

/** Reads "base", "name=where" or "where", where being a folder with the code in it, or a commit or branch. */
export function readSpec(text) {
    const named = text.match(/^([\w.-]+)=(.+)$/);
    const where = named ? named[2] : text;
    const name = named ? named[1] : path.basename(where);
    return { name: name.replace(/[^\w.-]/g, '_'), where };
}

/** Who made it and what it tries, from its IDEA.md: lines that begin with "By:" and "Idea:", or all of it. */
export function readIdea(text) {
    const line = (word) => text.match(new RegExp(`^${word}:[ \\t]*(.+)$`, 'mi'))?.[1].trim();
    return { by: line('by') ?? null, idea: line('idea') ?? (text.replace(/^(#.*|by:.*)$/gim, '').trim().split(/\n\s*\n/)[0].replace(/\s+/g, ' ').trim() || null) };
}

/**
 * Copies the code of a candidate.
 * @param {{name, where}} spec - see readSpec.
 * @returns {{name, dir, origin}} origin says where it came from.
 */
export function copyCode({ name, where }) {
    const dir = path.join(copies, name);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const folder = where === 'base' ? root : path.resolve(where);
    const origin = { from: where };
    let idea = null;
    if (existsSync(path.join(folder, 'main.js'))) {
        for (const part of PARTS) {
            // a folder with only a changed src has the rest from here
            const own = path.join(folder, part);
            cpSync(existsSync(own) ? own : path.join(root, part), path.join(dir, part), { recursive: true,
                filter: file => !file.includes(path.join('models', 'logs')) });
        }
        for (const file of [LIMITS, STAND_IN]) if (existsSync(path.join(folder, file))) cpSync(path.join(folder, file), path.join(dir, file));
        if (existsSync(path.join(folder, IDEA))) idea = readFileSync(path.join(folder, IDEA), 'utf8');
        try {
            // a plain folder inside another repository, such as ideas/ here, would get the commit of that one
            if (git(['rev-parse', '--show-prefix'], { cwd: folder }).trim()) throw new Error('not a checkout of its own');
            origin.commit = git(['rev-parse', '--short', 'HEAD'], { cwd: folder });
            origin.changed = git(['status', '--porcelain', '--', 'src', 'client-mod/src/main'], { cwd: folder }).split('\n').filter(line => line).map(line => line.trim());
        } catch { /* not a git checkout */ }
    } else {
        try {
            origin.commit = git(['rev-parse', '--short', '--verify', `${where}^{commit}`]);
        } catch {
            throw new Error(`${where} is neither a folder with a main.js in it nor a commit or branch.`);
        }
        const more = git(['ls-tree', '--name-only', origin.commit, LIMITS, IDEA]).split('\n');
        // unpacked where it lies: one tar on Windows wants C:\ paths, and another takes them for another computer's
        git(['archive', '-o', path.join(dir, 'code.tar'), origin.commit, ...PARTS, ...more.filter(file => file === LIMITS)]);
        execFileSync('tar', ['-xf', 'code.tar'], { cwd: dir });
        rmSync(path.join(dir, 'code.tar'));
        if (more.includes(IDEA)) idea = git(['show', `${origin.commit}:${IDEA}`]);
    }
    origin.src = hashOf(path.join(dir, 'src'));
    origin.mod = hashOf(path.join(dir, 'client-mod'));
    if (idea) Object.assign(origin, readIdea(idea));
    return { name, dir, origin };
}

function isAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch (err) {
        return err.code === 'EPERM';
    }
}

/** Removes the copies of this process, and those of processes that ended without doing it. */
export function removeCopies() {
    if (!existsSync(all_copies)) return;
    for (const name of readdirSync(all_copies)) {
        const pid = Number(name);
        if (pid !== process.pid && !(pid > 0 && !isAlive(pid))) continue;
        rmSync(path.join(all_copies, name), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
}
