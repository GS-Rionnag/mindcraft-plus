// What a film costs the game, and whether its pictures are those of their rows. It walks and turns over natural land and films that.
//
// Usage: node tests/client/film.js [--per 0,1,2,3] [--seconds 15] [--watched] [--kill]
//
// per is how many pictures a tick has, 0 for no film. With --watched each is done a second time while somebody watches the video. With --kill the game is ended in the middle of the last film, which has to play all
// the same. On nzxt: node tests/remote/remote.mjs --games 1 -- node tests/client/film.js. The films are in client-mod/run/<slot>/films, and
// beside each is numbers.png: the corners of twenty of its pictures, where the game wrote the number of each. They should be those printed.

import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { openVideo } from '../wall/source.mjs';
import { check, count, killAll, sleep } from './lib/checks.js';
import { driver, endGame, gameRuns, killGame, newWorld, pace, removeWorld, server, startGame } from './lib/game.js';
import { game } from './lib/places.js';
import { startRelay } from './lib/relay.js';
import { about, doing, door, packets } from './lib/wall.js';

const given = (name, otherwise) => process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : otherwise;
const pers = given('per', '0,2').split(',').map(Number);
const seconds = Number(given('seconds', 15));
const watches = process.argv.includes('--watched') ? [false, true] : [false];
const kills = process.argv.includes('--kill');
const KEY_W = 87;
const PICTURES = 20;
const MOST_REPEATED = 0.05;
const LOST_S = 5; // at the end of the film of a game that was killed: ffmpeg had not written them yet

const run = (program, ...args) => execFileSync(program, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
let x = 400;

async function walk() {
    await driver('key', { key: KEY_W, action: 1, mods: 0 });
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(100)) await driver('move', { x: x += 12, y: 300 });
}

/** Counts the pictures, and puts the corners of some into one picture. */
function look(folder, told, per) {
    const film = path.join(folder, 'film.mkv');
    const pictures = Number(run('ffprobe', '-v', 'error', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', film));
    const rows = readFileSync(path.join(folder, 'ticks.jsonl'), 'utf8').split('\n').filter(line => line.endsWith('}')).length;
    const minutes = pictures / per / 1200;
    if (told) check(`every row has ${per} pictures`, pictures === rows * per && told.rows === rows, `${pictures} pictures, ${rows} rows`);
    else check('the film of a game that was killed plays', pictures > (seconds - LOST_S) * 20 * per, `${pictures} pictures, ${rows} rows`);
    if (told) check('few pictures came too late', told.film.repeated <= MOST_REPEATED * pictures, `${told.film.repeated} are the one before them once more`);
    const some = Array.from({ length: PICTURES }, () => Math.floor(Math.random() * pictures)).sort((a, b) => a - b);
    run('ffmpeg', '-loglevel', 'error', '-y', '-i', film, '-vf', `select=${some.map(n => `eq(n\\,${n})`).join('+')},crop=200:20:0:0,tile=2x${PICTURES / 2}`, '-fps_mode', 'passthrough', '-frames:v', '1', path.join(folder, 'numbers.png'));
    console.log(`      ${(statSync(film).size / 1e6 / minutes).toFixed(1)} MB a minute. The pictures in numbers.png: ${some.map(n => `${n} row ${Math.floor(n / per)}`).join(', ')}`);
}

/** Watches as the page of all tests does. Returns how to end it, which says how even it was. */
function watch() {
    const times = [];
    let end = null;
    const video = openVideo(door(), { width: 1280, height: 720, fps: 60 }, packets(told => {
        if (told.end) return void (end = told.end);
        times.push(told.at);
        if (told.n % 10 === 0) video.got(told.n);
    }), why => { end ??= why; });
    return () => {
        video.close();
        const apart = times.slice(1).map((time, i) => time - times[i]).sort((a, b) => a - b);
        const rate = apart.length / ((times.at(-1) - times[0]) / 1000);
        check('it can be watched all the time', !end && rate > 25, `${rate.toFixed(1)} pictures a second, 95% within ${apart[Math.floor(apart.length * 0.95)]} ms${end ? `, ended: ${end}` : ''}`);
    };
}

async function main() {
    about('Checks that a film of the game is whole and does not slow the game down', { tool: true });
    process.env.MINDCRAFT_DEV_FILM_NUMBERS = '1';
    startRelay();
    await startGame({ film: true });
    await newWorld('7');
    await server('time set 6000');
    await server('gamemode creative @a');
    for (const [per, watched] of pers.flatMap(per => watches.map(watched => [per, watched]))) {
        console.log(`\n-- ${per} pictures a tick${watched ? ', watched' : ''}`);
        doing(per ? `The game is filmed while it walks, with ${per * 20} pictures a second` : 'The same walk without a film, to compare');
        const close = watched ? watch() : null;
        const folder = path.join(game, 'films', `${per}${watched ? '-watched' : ''}`);
        rmSync(folder, { recursive: true, force: true });
        await server('execute as @p at @s run spreadplayers 0 0 0 4 false @s');
        await sleep(3000);
        await driver('tape', { folder, ...per ? { film: { width: 960, height: 540, per_tick: per } } : {} });
        await driver('pace');
        await walk();
        console.log(`      ${await pace()}`);
        close?.();
        if (kills && per === pers.at(-1) && watched === watches.at(-1)) {
            await killGame();
            check('the game is gone', !gameRuns());
            await sleep(3000); // ffmpeg writes what it has
            look(folder, null, per);
            return;
        }
        await driver('key', { key: KEY_W, action: 0, mods: 0 });
        const told = await driver('tape', { stop: true });
        if (per) look(folder, told, per);
    }
}

main().catch(error => {
    count.failures++;
    console.log('FAIL ', error.message);
}).finally(async () => {
    endGame();
    killAll();
    await sleep(500);
    removeWorld();
    console.log(`\n${count.failures ? `${count.failures} FAILED` : 'All passed'}, ${count.checks} checks`);
    process.exit(count.failures ? 1 : 0);
});
