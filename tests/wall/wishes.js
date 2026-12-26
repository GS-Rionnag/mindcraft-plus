// What the owner asked for, and which of it is in the version of the bot that a test or a film shows. Otherwise they see an old
// fault in an old version, and say what they said already.

import { execFile } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const list_file = process.env.TEST_WALL_WISHES || path.join(homedir(), '.orca/bots/mindcraft/memory/training/wishes.json');
const AGAIN_MS = 60000; // a commit that is not here now may be fetched later
const IN_MAIN = 'in main';

const isCommit = (name) => /^[0-9a-f]{7,40}$/.test(name ?? '');
const git = (args, cwd) => new Promise(resolve => {
    execFile('git', args, { cwd, windowsHide: true, timeout: 20000 }, (error, out, err) => resolve({ code: error ? error.code : 0, out: out.trim(), err }));
});

const kept = new Map(); // question: its answer, for good once it is known
function once(question, ask) {
    if (!kept.has(question)) {
        const answer = ask();
        kept.set(question, answer);
        answer.then(value => { if (value === null) setTimeout(() => kept.delete(question), AGAIN_MS).unref(); }, () => kept.delete(question));
    }
    return kept.get(question);
}

/** Whether a commit is in another. null if that cannot be told. */
export function isIn(commit, other) {
    if (!isCommit(commit) || !isCommit(other)) return Promise.resolve(null);
    return once(`${commit} ${other}`, async () => {
        const { code } = await git(['merge-base', '--is-ancestor', commit, other], root);
        return code === 0 ? true : code === 1 ? false : null;
    });
}

/** Whether any of some commits is in another: the same thing may be on two branches as different commits. null if that cannot be told. */
async function anyIn(commits, other) {
    const told = await Promise.all(commits.map(commit => isIn(commit, other)));
    return told.includes(true) ? true : told.length && !told.includes(null) ? false : null;
}

/** The commit a folder was at, at a time, from the log git keeps of each folder. null if that cannot be told. */
export function commitAt(folder, at) {
    if (!folder || !at) return Promise.resolve(null);
    return once(`${folder} ${at}`, async () => {
        const { code, out, err } = await git(['rev-parse', '--verify', `HEAD@{${new Date(at).toISOString().replace(/\.\d+/, '')}}`], folder);
        // it gives the oldest it has when its log does not go back so far
        return code === 0 && isCommit(out) && !/only goes back/.test(err) ? out : null;
    });
}

/** A word without its ending, so that "digs" and "digging" are "dig". */
function stem(word) {
    const short = word.replace(/(ings?|ed|ers?|es|s)$/, '').replace(/([^aeiou])\1$/, '$1').replace(/e$/, '');
    return short.length > 2 ? short : word;
}
const stems = (text) => new Set(String(text).toLowerCase().split(/[^a-z]+/).filter(word => word).map(stem));

/** What a wish is about, as a list. Agents write the file by hand, and one word is easily written without the brackets. */
const topics = (about) => [about ?? []].flat().map(String);

export class Wishes {
    constructor(file = list_file) {
        this.file = file;
        this.read_at = null;
        this.known = [];
    }

    /** All of them, the newest first: [{id, say, about, state, commit, since}]. commit may also be a list, of which any one counts. */
    list() {
        try {
            const at = statSync(this.file).mtimeMs;
            if (at !== this.read_at) {
                const all = JSON.parse(readFileSync(this.file, 'utf8')).filter(wish => typeof wish?.say === 'string');
                this.known = all.reverse().sort((a, b) => String(b.since ?? '').localeCompare(String(a.since ?? '')));
                this.read_at = at;
            }
        } catch { /* there is none, or it is being written */ }
        return this.known;
    }

    /** For the page with all of them, in three groups. */
    groups() {
        const group = (does) => this.list().filter(does).map(({ say, since }) => ({ say, since: since ?? null }));
        const built = ({ state }) => state === 'being built';
        return { there: group(({ state }) => state === IN_MAIN), checked: group(wish => wish.state !== IN_MAIN && !built(wish)), built: group(built) };
    }

    /**
     * What of it is in a version.
     * @param {string | null} commit - the version, if it is known.
     * @param {string | null} text - what the test or film is about. Only what concerns that is told, or everything without a text.
     * @returns {{known, missing, there, building, older}} the sentences. building has no commit yet, so an agent may be trying it in this
     *   very version. older: something is missing that the bot in use has.
     */
    async of(commit, text = null) {
        const words = text === null ? null : stems(text);
        const all = this.list().filter(({ about }) => !words || topics(about ?? 'all').some(word => word === 'all' || words.has(stem(word.toLowerCase()))));
        const told = await Promise.all(all.map(async wish => {
            const brings = [wish.commit ?? []].flat();
            return { ...wish, brings, there: await anyIn(brings, commit) };
        }));
        const missing = told.filter(({ there }) => there === false);
        const say = (wishes) => wishes.map(wish => wish.say);
        return { known: isCommit(commit) && (await isIn(commit, commit)) === true, missing: say(missing), there: say(told.filter(({ there }) => there)),
            building: say(told.filter(({ brings, state }) => !brings.length && state !== IN_MAIN)), older: missing.some(({ state }) => state === IN_MAIN) };
    }

    /** Whether a text names anything the wishes are about. */
    names(text) {
        const words = stems(text);
        return this.list().some(({ about }) => topics(about).some(word => word !== 'all' && words.has(stem(word.toLowerCase()))));
    }
}
