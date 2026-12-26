// Whether the page slows a test: the same walks in one game, in turns with nobody looking, with a tile, with the big
// view in single pictures, and with it as a video. It uses the page that runs, which should be open nowhere else, or starts one for itself.
//
// Usage: node tests/wall/measure.js [rounds, 6] [ways, closed,tile,big,video]
//        node tests/wall/measure.js [rounds, 6] --crowd
//
// --crowd: in turns with nobody, and with 200 visitors on the page for everyone (public.js), which has to run.

import { spawn } from 'node:child_process';
import process from 'node:process';
import { WebSocket } from 'ws';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connected, startAgent } from '../client/lib/agent.js';
import { killAll, seconds, sleep, start, until } from '../client/lib/checks.js';
import { driver, endGame, focus, newWorld, removeWorld, startGame, status } from '../client/lib/game.js';
import { connectApp } from '../client/lib/outside.js';
import { removeTemp } from '../client/lib/places.js';
import { startRelay } from '../client/lib/relay.js';
import { about, part } from '../client/lib/wall.js';
import { COURSES, build, goThere } from '../client/topics/travel.js';

const rounds = Number(process.argv[2] ?? 6);
const crowd = process.argv.includes('--crowd');
const CROWD_S = 45;
const WAYS = crowd ? { closed: null, crowd: { crowd: true } } : { closed: null, tile: { width: 320 }, big: { width: 1280, big: true }, video: { width: 1280, big: true, video: true } };
const names = (crowd ? null : process.argv[3])?.split(',') ?? Object.keys(WAYS);
const TICK = 50;
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
const at = (values, part_of) => [...values].sort((a, b) => a - b)[Math.floor(part_of * (values.length - 1))] ?? 0;

/** Looks at this very test as a page does. */
function openPage() {
    const page = { key: null, pictures: 0 };
    const host = `127.0.0.1:${PORT}`;
    page.socket = new WebSocket(`ws://${host}/live`, { origin: `http://${host}` });
    page.socket.on('message', (data, binary) => {
        if (binary) return page.pictures++;
        for (const run of JSON.parse(data.toString()).runs ?? []) if (run.state === 'runs' && run.about === ABOUT) Object.assign(page, { key: run.key, video: run.video });
    });
    page.look = way => {
        if (crowd) return; // which looks by itself
        page.socket.send(JSON.stringify({ look: way ? { tiles: { [page.key]: way.width }, big: way.big ? page.key : null } : { tiles: {}, big: null } }));
        page.film?.close();
        page.film = way?.video ? watch(page) : null;
    };
    return page;
}

/** Whether the page for everyone shows a picture of this very game. */
async function seenByVisitors() {
    const answer = await fetch(`http://127.0.0.1:${process.env.TEST_PUBLIC_PORT ?? 8610}/now.json`).catch(() => null);
    return !!answer?.ok && (await answer.json()).runs.some(run => run.about === ABOUT && run.picture);
}

/** Takes the video as the page does, and says what has arrived. */
function watch(page) {
    const film = new WebSocket(`ws://127.0.0.1:${PORT}/video`, { origin: `http://127.0.0.1:${PORT}` });
    let got = 0;
    const telling = setInterval(() => { if (film.readyState === 1) film.send(JSON.stringify({ got })); }, 80);
    film.on('open', () => film.send(JSON.stringify({ open: { key: page.key, width: 1280, height: 720, fps: 60 } })));
    film.on('message', (data, binary) => {
        if (!binary) return JSON.parse(data.toString()).end && console.log(`the video ended: ${data}`);
        got = JSON.parse(data.subarray(4, 4 + data.readUInt32BE(0)).toString()).n;
        page.pictures++;
    });
    film.on('error', () => {});
    film.on('close', () => clearInterval(telling));
    return film;
}

const PORT = process.env.TEST_WALL_PORT ?? 8600;
const answers = () => fetch(`http://127.0.0.1:${PORT}/`).then(({ ok }) => ok, () => false);

// with the time, since another one may run beside it, and each must look at itself. The crowd's shows on the page for everyone, so it has none
const ABOUT = crowd ? 'The bot walks and jumps while 200 people watch' : `Whether looking at a test slows it: the same walks with the page closed and open, since ${new Date().toLocaleTimeString()} (${process.pid})`;

async function main() {
    // the crowd's game has to be one that visitors see. The other is not marked as a check of the tools: those never get the graphics card,
    // and with it the video
    about(ABOUT, { tool: crowd ? false : null });
    startRelay();
    startAgent([]);
    await startGame();
    await newWorld();
    await connected();
    await focus();
    const app = await connectApp();
    if (!await answers()) {
        start('node', [path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.js')], { env: { ...process.env, TEST_WALL_FAR: '' } });
        await until('the page to start', answers, 20);
    }
    const page = openPage();
    await until('the page to know this test', () => page.key, 20);
    if (crowd) await until('visitors to see this game', seenByVisitors, 30);
    if (names.includes('video')) await until('a video: all places on the graphics card may be taken', () => page.video, 20);
    const found = Object.fromEntries(names.map(name => [name, { ticks: [], server: [], frames: [], answers: [], walks: [], arrived: 0, pictures: 0 }]));
    for (let round = 0; round < rounds; round++) {
        for (let i = 0; i < names.length; i++) {
            const name = names[(i + round) % names.length]; // in turns, so that whatever else the PC does meets all alike
            part({ n: round * names.length + i + 1, of: rounds * names.length, name: `page ${name}` });
            const into = found[name];
            const visitors = WAYS[name]?.crowd && spawn(process.execPath, [fileURLToPath(new URL('public_crowd.js', import.meta.url)), '200', String(CROWD_S)], { stdio: 'inherit' });
            const visitors_gone = visitors && new Promise(resolve => { visitors.on('exit', resolve); });
            if (visitors) await sleep(8000); // until all are there
            for (const course of [COURSES.flat, COURSES.wall]) {
                page.look(null);
                const { to } = await build(course);
                page.look(WAYS[name]);
                await sleep(1500);
                const { pictures } = page;
                await driver('motion');
                await driver('pace');
                let playing = true;
                const asking = (async () => {
                    while (playing) {
                        const began = performance.now();
                        await status();
                        into.answers.push(performance.now() - began);
                        await sleep(200);
                    }
                })();
                const { states, answer } = await goThere(app, { block_loc: to }, 60);
                playing = false;
                await asking;
                const { frames } = await driver('motion');
                const pace = await driver('pace');
                into.ticks.push(pace.ticks);
                into.server.push(pace.server);
                const times = frames.filter((_, k) => k % 3 === 0);
                into.frames.push(...times.slice(1).map((time, k) => time - times[k]));
                into.walks.push(states.length * TICK / 1000);
                if (answer.text.includes('DONE')) into.arrived++;
                into.pictures += page.pictures - pictures;
            }
            if (visitors) await visitors_gone;
        }
    }
    console.log(`\npage     walks  got there  seconds a walk  frames a second  frame ms: mean, 1 of 100, longest  answer ms: mean, 1 of 20  pictures`);
    for (const [name, { frames, answers, walks, arrived, pictures }] of Object.entries(found)) {
        console.log(`${name.padEnd(8)} ${String(walks.length).padStart(5)}  ${String(arrived).padStart(9)}  ${mean(walks).toFixed(2).padStart(14)}  ${(1000 / mean(frames)).toFixed(1).padStart(15)}  ` +
            `${`${mean(frames).toFixed(1)}, ${at(frames, 0.99)}, ${Math.max(...frames)}`.padStart(33)}  ${`${mean(answers).toFixed(1)}, ${at(answers, 0.95).toFixed(1)}`.padStart(24)}  ${String(pictures).padStart(8)}`);
    }
    console.log('\npage     ticks of the client, ms: mean, 1 of 100, longest       ticks of the world, ms each took: mean, 1 of 100, longest');
    const even = (list) => `${mean(list.map(pace => pace.mean)).toFixed(2)}, ${mean(list.map(({ p99 }) => p99)).toFixed(1)}, ${Math.max(...list.map(({ most }) => most)).toFixed(1)}`;
    for (const [name, { ticks, server }] of Object.entries(found)) console.log(`${name.padEnd(8)} ${even(ticks).padStart(30)}  ${even(server).padStart(45)}`);
    await app.close();
    page.socket.close();
}

main().then(() => 0, error => {
    console.error(error);
    return 1;
}).then(async code => {
    endGame();
    killAll();
    await sleep(500);
    removeWorld();
    removeTemp();
    console.log(`${seconds()} s`);
    process.exit(code);
}).catch(() => process.exit(1));
