// One game of run.js, a process of its own with a slot of its own. It plays the walks it is given, one after the other: {route, way, time, film}.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { ClientBody } from '../../../src/body/client_body.js';
import { ClientLink } from '../../../src/body/client_link.js';
import { getReady } from '../../../src/body/calm/calm_walk.js';
import { TASKS } from '../../../src/body/skills/index.js';
import { TaskRunner } from '../../../src/body/task_runner.js';
import { readTicks } from '../courses/lib/ticks.js';
import { killAll, sleep, until } from '../lib/checks.js';
import { driver, endGame, focus, newWorld, pace, removeWorld, server, startGame, status, stopGame } from '../lib/game.js';
import { RELAY_PORT, removeTemp, token } from '../lib/places.js';
import { about, part, watchRunner } from '../lib/wall.js';
import { measure } from './measure.js';
import { ROUTES } from './routes.js';
import { WAYS } from './ways.js';

const LONGEST_S = 75;
const PICTURE = { width: 800, height: 450, per_tick: 3 };
const LAST_S = 1.2; // a film goes on so long after it arrived
const QUIET = ['gamerule send_command_feedback false', 'gamerule advance_time false', 'gamerule advance_weather false', 'gamerule spawn_mobs false', 'weather clear'];

let open = null; // the seed of the world
let link = null, body, runner, said, states;
const built = new Set();

/** A bot that has never seen anything, with its own connection: only to a new one does the mod tell all it sees again. */
async function newBot(calm) {
    if (link) await link.close();
    link = new ClientLink({ port: RELAY_PORT, token });
    body = new ClientBody(link);
    body.calm = calm;
    said = [];
    body.on('calm', one => said.push(one));
    states = [];
    body.on('state', ({ tick, x, y, z, yaw, pitch, on_ground }) => states.push([tick, x, y, z, yaw, pitch, on_ground ? 1 : 0].map(value => Math.round(value * 1000) / 1000)));
    const { hold } = body;
    body.hold = (keys, ...more) => (states.push(['hold', keys.join()]), hold.call(body, keys, ...more)); // whether it was told to stand, for whoever asks why it did
    runner = new TaskRunner(body, TASKS);
    watchRunner(runner);
    await link.listen();
    await until('the mod to connect', () => link.connected && body.state, 30);
}

async function world(seed, film) {
    if (open === seed) return;
    if (open !== null) await stopGame();
    await link?.close();
    link = null;
    await startGame({ film });
    await newWorld(seed);
    await focus();
    for (const line of [...QUIET, 'kill @e[type=!player]']) await server(line);
    open = seed;
    built.clear();
}

/** The ground of a route is there, with what is built on it, and has been loaded once from its start to its end. */
async function ground({ name, from, to, build = [] }) {
    if (built.has(name)) return;
    await server('forceload remove all');
    await server(`forceload add ${Math.min(from[0], to[0]) - 24} ${Math.min(from[2], to[2]) - 24} ${Math.max(from[0], to[0]) + 24} ${Math.max(from[2], to[2]) + 24}`);
    await server(`tp @a ${from[0] + 0.5} ${from[1] + 0.2} ${from[2] + 0.5}`);
    await sleep(4000);
    for (const line of build) await server(line);
    await sleep(1500);
    await server('kill @e[type=!player]');
    built.add(name);
}

async function toStart({ from, to, night }) {
    const [x, y, z] = [from[0] + 0.5, from[1], from[2] + 0.5];
    // it looks about where it has to go, as somebody who was just told
    const yaw = Math.round(Math.atan2(-(to[0] - from[0]), to[2] - from[2]) * 180 / Math.PI / 15) * 15;
    await server(`time set ${night ? 'midnight' : 'noon'}`);
    await server('effect give @a instant_health 1 5');
    await server('effect give @a saturation 1 5');
    let now;
    await until(`the player to stand at ${from}`, async () => {
        await server(`tp @a ${x} ${y + 0.05} ${z} ${yaw} 0`);
        await sleep(500);
        const before = await status();
        await sleep(300);
        now = await status();
        return Math.hypot(now.x - x, now.z - z) < 0.01 && Math.abs(now.y - y) < 1.3 && Math.abs(now.y - before.y) < 0.001;
    }, 40);
    return now;
}

async function play({ route: name, way, time, n, of, film, seed }) {
    const route = ROUTES.find(one => one.name === name), { calm, title } = WAYS[way];
    about('Going from A to B: the same routes, walked in different ways');
    part({ n, of, name: `${name}: ${title}`, about: `Going from A to B. Route: ${name.toLowerCase()}. Way it is trying: ${title}.`, attempt: { name: title, by: 'going from A to B' } });
    await world(route.seed, !!film);
    await ground(route);
    await newBot(calm && { ...calm, seed: seed ?? 1 + time * 7919 + ROUTES.indexOf(route) });
    await toStart(route);
    await sleep(700);
    if (film) {
        rmSync(film, { recursive: true, force: true });
        mkdirSync(film, { recursive: true });
        await driver('tape', { folder: path.resolve(film), film: PICTURE });
        await sleep(1000);
    }
    await driver('pace');
    states = [];
    await driver('motion');
    const told = Date.now(), stop = setTimeout(() => runner.stop('too long'), LONGEST_S * 1000);
    const result = await runner.run('goTo', { target: { block_loc: route.to }, closeness: 2 }, { name: 'walker' });
    clearTimeout(stop);
    if (film) await sleep(LAST_S * 1000);
    const ticks = readTicks(await driver('motion')), even = await pace();
    const end = film && await driver('tape', { stop: true });
    await runner.release?.();
    const seen = states, row = { route: name, kind: route.kind, exam: !!route.exam, way, time, seed: body.calm?.seed ?? null, ...measure(ticks, route.to), message: result.message, calm: said, late: Number(even.match(/95% in (\d+)/)?.[1]) };
    if (film) writeFileSync(path.join(film, 'told.json'), JSON.stringify({ told, ...end, ...row })); // for film.js
    return { row, states: seen, ticks: ticks.map(({ at, yaw, pitch, keys, ground: on, health }) => [...at, yaw, pitch, keys, on ? 1 : 0, health]) };
}

async function end() {
    endGame();
    await link?.close();
    killAll();
    await sleep(500);
    removeWorld();
    removeTemp();
    process.exit(0);
}

getReady();
process.on('message', job => {
    if (!job) return void end();
    play(job).then(done => process.send(done), error => process.send({ row: { route: job.route, way: job.way, time: job.time, error: error.message } }));
});
process.on('disconnect', () => void end());
