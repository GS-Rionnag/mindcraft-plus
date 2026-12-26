// Asks the page for everyone for everything it has, and for much it does not have, and searches all of it for what may never go out.
//
// Usage: node tests/wall/public_search.js [port, 8610]
//
// What it looks for it takes from this PC itself: users, computers, workspaces, agents, ids of runs and letters, ports, processes.

import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { hostname, homedir, userInfo } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { workspaces } from './orca.js';
import { PublicState } from './public_state.js';
import { namesIn, secretIn } from './public_words.js';
import { Source } from './source.mjs';

const PORT = Number(process.argv[2] ?? 8610);
const LIVE_S = 20;
const CODE = 'https://github.com/GS-Rionnag/mindcraft-plus';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const at = `http://127.0.0.1:${PORT}`;
const wait = (ms) => new Promise(resolve => { setTimeout(resolve, ms); });

async function forbidden() {
    const git = (...args) => { try { return execFileSync('git', args, { cwd: root, encoding: 'utf8' }); } catch { return ''; } };
    const places = await workspaces().catch(() => []);
    const source = new Source();
    source.scan();
    const runs = [...source.current.values()];
    const [name, mail] = ['user.name', 'user.email'].map(what => git('config', what).trim());
    const branches = git('for-each-ref', '--format=%(refname:short)').split('\n').filter(branch => branch.includes('/'));
    const list = {
        users: [userInfo().username, mail, mail.split('@')[0], homedir(), homedir().replaceAll('\\', '/')], computers: [hostname(), 'nzxt'].filter(one => !/^(computer|desktop|pc)$/i.test(one)),
        workspaces: places.flatMap(place => [place.name, path.basename(place.path ?? '')]).filter(one => /[-_]/.test(one ?? '')), branches,
        agents: places.flatMap(({ agents }) => agents.map(({ id }) => id)), reasons: [...places.flatMap(({ agents }) => agents.map(({ does }) => does)), ...runs.map(({ why }) => why)].filter(one => one?.length > 12),
        commands: runs.map(({ command }) => (command ?? []).join(' ')).filter(one => one.length > 8), runs: runs.map(({ id }) => id), tokens: runs.map(({ token }) => token), addresses: [':8600', '127.0.0.1', 'localhost'],
        commits: git('log', '--all', '-300', '--format=%H%n%h').split('\n'),
        orca: ['orca_session', 'msg_', 'ctx_', 'task_', 'term_'],
    };
    if (name && !name.includes('GS-Rionnag')) list.users.push(name);
    return Object.entries(list).flatMap(([kind, words]) => [...new Set(words)].filter(word => word && word.length > 3).map(word => ({ kind, word: word.toLowerCase() })));
}

async function main() {
    const never = await forbidden();
    const names = new PublicState().names();
    const found = [];
    let answers = 0, bytes = 0;
    const search = (where, text, binary = false) => {
        const low = text.toLowerCase();
        for (const { kind, word } of never) {
            // in the middle of a film some short word stands by chance
            if (binary && word.length < 7) continue;
            if (low.includes(word)) found.push(`${where}: ${kind} "${word}"`);
        }
    };
    /** Looks at an answer: its status, its headers and all that is in it. */
    async function look(where, options) {
        const { silent, ...asked } = options ?? {};
        let answer = await fetch(at + where, asked);
        for (let tries = 0; answer.status === 503 && tries < 10; tries++) { await wait(3000); answer = await fetch(at + where, asked); }
        const body = Buffer.from(await answer.arrayBuffer());
        answers++;
        bytes += body.length;
        const type = answer.headers.get('content-type') ?? '';
        search(`${where} (headers)`, [...answer.headers].map(pair => pair.join(': ')).join('\n').replaceAll(at, ''));
        search(where, body.toString(/image\/jpeg|video/.test(type) ? 'latin1' : 'utf8'), /image\/jpeg|video/.test(type));
        return { status: answer.status, type, body };
    }
    /** Each text of the page, by itself, through the check it should have gone through. */
    function texts(where, value) {
        if (typeof value === 'string') {
            const secret = /^[0-9a-f]{16,32}$/.test(value) ? null : secretIn(value, names);
            if (secret) found.push(`${where}: ${secret.why} "${secret.found}"`);
        } else if (value && typeof value === 'object') for (const inner of Object.values(value)) texts(where, inner);
    }

    const html = await look('/');
    // the link to the code is meant to be there, and the names in it are public
    for (let i = found.length - 1; i >= 0; i--) if (/^\/: (?:workspaces|branches) "mindcraft-plus"$/.test(found[i]) && !html.body.toString().replaceAll(CODE, '').includes('mindcraft-plus')) found.splice(i, 1);
    for (const [, where] of html.body.toString().matchAll(/(?:src|href)="(\/[^"]+)"/g)) await look(where);
    const page = JSON.parse((await look('/page.json')).body);
    texts('/page.json', page);
    // the wishes are meant to be there, and an agent may call its work by the same words. Anywhere else they still count
    const without = JSON.stringify({ ...page, wishes: null }).toLowerCase(), wishes = Object.values(page.wishes).flat().map(({ say }) => say.toLowerCase());
    for (let i = found.length - 1; i >= 0; i--) {
        const reason = found[i].match(/^\/page\.json: reasons "(.*)"$/)?.[1];
        if (reason && !without.includes(reason) && wishes.some(say => say.includes(reason))) found.splice(i, 1);
    }
    const films = new Set([...page.films.map(({ id }) => id), ...page.asks.flatMap(({ pairs }) => pairs.flatMap(({ before, now }) => [before.film, now.film]))]);
    const pictures = new Set([...page.films.map(({ poster }) => poster), ...page.asks.map(({ picture }) => picture)].filter(one => one));
    for (const id of films) await look(`/film/${id}.mp4`);
    for (const id of pictures) await look(`/picture/${id}.jpg`);
    let live = 0;
    const seen = new Set();
    for (const end = Date.now() + LIVE_S * 1000; Date.now() < end; await wait(1000)) {
        const now = JSON.parse((await look('/now.json')).body);
        texts('/now.json', now);
        for (const { picture } of now.runs) {
            if (!picture || seen.has(picture)) continue;
            seen.add(picture);
            if ((await look(`/live/${picture}.jpg`)).status === 200) live++;
        }
    }
    // what is not there, and what is refused
    const odd = ['/films', '/feedback', '/public', '/kept/x', '/live', '/../server.js', '/%2e%2e%2fkeys.json', '/film/x.mp4', '/x?y=z', '/%00', '/%ff', '/public_state.js', '/settings.json', '/.git/config', `/${'x'.repeat(5000)}`];
    for (const where of odd) {
        const { status } = await look(where);
        if (status !== 404) found.push(`${where}: ${status} and not 404`);
    }
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
        const { status } = await look('/page.json', { method, ...method !== 'OPTIONS' && { body: '{"on":false}' } });
        if (status !== 404) found.push(`${method}: ${status} and not 404`);
    }
    console.log(`Searched ${answers} answers, ${(bytes / 1e6).toFixed(1)} MB, for ${never.length} words: ${page.films.length} films, ${page.asks.length} prompts, ${pictures.size} pictures, ${live} live pictures.`);
    console.log(found.length ? `${found.length} found:\n${found.join('\n')}` : 'Nothing found that may not go out.');
    process.exit(found.length ? 1 : 0);
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
