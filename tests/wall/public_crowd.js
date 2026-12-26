// Many visitors at once on the page for everyone, each as a browser does it, to see that it holds up and that nothing else feels it.
//
// Usage: node tests/wall/public_crowd.js [visitors, 200] [seconds, 30] [--flood]
//        TEST_PUBLIC_PORT=8610  TEST_WALL_PORT=8600, whose answers are timed meanwhile
//
// --flood: 20 more who ask as fast as they can, for anything.

import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import process from 'node:process';
import { PublicState } from './public_state.js';

const args = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
const visitors = Number(args[0] ?? 200), seconds = Number(args[1] ?? 30), flood = process.argv.includes('--flood');
const port = Number(process.env.TEST_PUBLIC_PORT ?? 8610), owner_port = Number(process.env.TEST_WALL_PORT ?? 8600);
const wait = (ms) => new Promise(resolve => { setTimeout(resolve, ms); });
const part = (values, share) => [...values].sort((a, b) => a - b)[Math.floor(share * (values.length - 1))] ?? 0;
const ms = (value) => `${value.toFixed(value < 10 ? 1 : 0)} ms`;
const end = Date.now() + 5000 + seconds * 1000;
const told = { answers: {}, bytes: 0, times: [], pictures: 0, pictures_late: 0, words_late: 0, lost: {} };

function ask(where, { address, agent, to = port, headers = {} }) {
    return new Promise(resolve => {
        const began = performance.now();
        const req = http.get({ host: '127.0.0.1', port: to, path: where, agent, headers: { ...address && { 'cf-connecting-ip': address, 'accept-encoding': 'gzip' }, ...headers } }, res => {
            const parts = [];
            res.on('data', data => parts.push(data));
            res.on('close', () => resolve({ status: res.statusCode, ms: performance.now() - began, body: Buffer.concat(parts) }));
        });
        req.setTimeout(20000, () => req.destroy(new Error(`nothing for 20 s, ${req.socket?.connecting ?? true ? 'not connected' : 'connected'}`)));
        req.on('error', error => resolve({ status: 0, why: error.code ?? error.message, ms: performance.now() - began, body: Buffer.alloc(0) }));
    });
}
async function counted(where, options) {
    const answer = await ask(where, options);
    told.answers[answer.status] = (told.answers[answer.status] ?? 0) + 1;
    if (answer.status === 503 && options.visitor && !/^\/(?:live|picture|film)\//.test(where)) told.words_late++;
    told.bytes += answer.body.length;
    if (!answer.status) {
        const what = `${where.split('/')[1] || 'the page'}: ${answer.why}, asked after ${Math.floor((performance.now() - answer.ms) / 5000) * 5} s`;
        told.lost[what] = (told.lost[what] ?? 0) + 1;
    }
    if (!/mp4/.test(where)) told.times.push(answer.ms);
    return answer;
}

/** One visitor: opens the page, looks at a film, and watches what is live. */
async function visit(i) {
    const options = { visitor: true, address: `10.${i >> 8}.${i & 255}.7`, agent: new http.Agent({ keepAlive: true, maxSockets: 6 }) };
    await wait(Math.random() * 2000);
    const html = (await counted('/', options)).body;
    await Promise.all(['/page.json', '/now.json'].map(where => counted(where, options)));
    if (!html.length) return;
    const page = await ask('/page.json', { ...options, headers: { 'accept-encoding': '' } });
    const { films } = page.status === 200 ? JSON.parse(page.body.toString()) : { films: [] };
    await Promise.all(films.slice(0, 6).map(({ poster }) => counted(`/picture/${poster}.jpg`, options)));
    // one in ten opens a film. Cloudflare would answer nearly all of these
    if (i % 10 === 0 && films.length) counted(`/film/${films[i / 10 % films.length].id}.mp4`, { ...options, headers: { range: 'bytes=0-1500000' } }).catch(() => {});
    const seen = new Set();
    while (Date.now() < end) {
        const began = Date.now();
        const { status, body } = await counted('/now.json', { ...options, headers: { 'accept-encoding': '' } });
        if (status === 200) {
            for (const { picture } of JSON.parse(body.toString()).runs) {
                if (!picture || seen.has(picture)) continue;
                seen.add(picture);
                const got = await counted(`/live/${picture}.jpg`, options);
                told[got.status === 200 ? 'pictures' : 'pictures_late']++;
            }
        }
        await wait(Math.max(0, 1000 - (Date.now() - began)));
    }
    options.agent.destroy();
}

async function harm(i) {
    const options = { address: `172.16.0.${i}`, agent: new http.Agent({ keepAlive: true, maxSockets: 20 }) };
    const wheres = ['/', '/page.json', '/now.json', '/x', '/film/y.mp4', '/../../keys.json', `/?${i}`];
    while (Date.now() < end) await Promise.all(Array.from({ length: 20 }, (_, k) => counted(wheres[(k + i) % wheres.length], options)));
    options.agent.destroy();
}

/** Seconds of the processor and MB of memory of the page's process. */
function costs() {
    try {
        const { pid } = new PublicState().told();
        const [cpu, memory] = execFileSync('powershell', ['-NoProfile', '-Command', `$p = Get-Process -Id ${Number(pid)}; "$($p.CPU.ToString([cultureinfo]::InvariantCulture)) $($p.WorkingSet64)"`], { encoding: 'utf8', windowsHide: true }).split(' ').map(Number);
        return { cpu, memory: memory / 1e6 };
    } catch { return { cpu: 0, memory: 0 }; }
}

async function owner(until) {
    const times = [];
    while (Date.now() < until) {
        const { status, ms: took } = await ask('/live', { to: owner_port });
        if (status) times.push(took);
        await wait(100);
    }
    return times;
}

async function main() {
    const before = await owner(Date.now() + 5000);
    const [first, began] = [costs(), Date.now()];
    const [during] = await Promise.all([owner(end), ...Array.from({ length: visitors }, (_, i) => visit(i)), ...flood ? Array.from({ length: 20 }, (_, i) => harm(i)) : []]);
    const last = costs(), took = (Date.now() - began) / 1000;
    console.log(`${visitors} visitors${flood ? ' and 20 who mean harm' : ''}, ${Math.round(took)} s: ${Object.entries(told.answers).map(([status, many]) => `${many} times ${status === '0' ? 'no answer' : status}`).join(', ')}. ${(told.bytes / 1e6 / took).toFixed(1)} MB a second.`);
    for (const [what, many] of Object.entries(told.lost)) console.log(`No answer ${many} times: ${what}`);
    console.log(`An answer took ${ms(part(told.times, 0.5))}, 1 of 20 ${ms(part(told.times, 0.95))}, 1 of 100 ${ms(part(told.times, 0.99))}. Live pictures: ${told.pictures} came, ${told.pictures_late} did not. The page or what is live was refused to an ordinary visitor ${told.words_late} times.`);
    console.log(`The program took ${((last.cpu - first.cpu) / took * 100).toFixed(0)}% of one core and ${last.memory.toFixed(0)} MB.`);
    console.log(`The owner's page answered in ${ms(part(before, 0.5))}, 1 of 20 in ${ms(part(before, 0.95))} before, and in ${ms(part(during, 0.5))}, 1 of 20 in ${ms(part(during, 0.95))}, longest ${ms(Math.max(0, ...during))} meanwhile.`);
}

main().then(() => process.exit(0), error => {
    console.error(error);
    process.exit(1);
});
