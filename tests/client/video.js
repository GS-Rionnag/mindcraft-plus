// Whether a game can be watched as a smooth video, and what that costs it. It walks and turns over natural land, in turns with nobody
// watching and with somebody, who opens the video as the page of all tests does.
//
// Usage: node tests/client/video.js [--rounds 2] [--seconds 15] [--size 1280x720] [--fps 60]
//
// On nzxt: node tests/remote/remote.mjs --games 1 -- node tests/client/video.js. The videos are in client-mod/run/<slot>/videos, and beside
// each is a picture of it.

import { execFileSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { openVideo } from '../wall/source.mjs';
import { check, count, killAll, sleep } from './lib/checks.js';
import { driver, endGame, newWorld, removeWorld, server, startGame } from './lib/game.js';
import { game } from './lib/places.js';
import { startRelay } from './lib/relay.js';
import { about, doing, door, packets } from './lib/wall.js';

const given = (name, otherwise) => process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : otherwise;
const rounds = Number(given('rounds', 2));
const seconds = Number(given('seconds', 15));
const [width, height] = given('size', '1280x720').split('x').map(Number);
const fps = Number(given('fps', 60));
const KEY_W = 87;
const GOT_MS = 100;
const LONGEST_MS = 50; // between two pictures. Beside fifteen other games the frames of a game are no more even than that
const MOST_KEY_MB = 10 / 8 / 4; // a key picture is a quarter of a second long at most, on a line of 10 Mbit/s

const at = (values, part) => [...values].sort((a, b) => a - b)[Math.floor(part * (values.length - 1))] ?? 0;
let x = 400;

async function walk() {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(100)) await driver('move', { x: x += 12, y: 300 });
}

/** Watches as the page does, and keeps what came. */
function watch() {
    const got = { packets: [], pictures: [], end: null };
    const each = packets((told, picture) => {
        if (told.end) return void (got.end = told.end);
        got.packets.push({ ...told, bytes: picture.length });
        got.pictures.push(Buffer.from(picture));
    });
    const video = openVideo(door(), { width, height, fps }, each, why => { got.end ??= why; });
    const timer = setInterval(() => { if (got.packets.length) video.got(got.packets.at(-1).n); }, GOT_MS);
    got.close = () => { clearInterval(timer); video.close(); };
    return got;
}

function look(got, asked, name) {
    const all = got.packets;
    if (!all.length) return check('pictures come', false, got.end ?? 'none, and no word why');
    const apart = all.slice(1).map((one, i) => one.at - all[i].at);
    const lasted = (all.at(-1).at - all[0].at) / 1000;
    const keys = all.filter(({ key }) => key);
    const file = path.join(game, 'videos', `${name}.h264`);
    writeFileSync(file, Buffer.concat(got.pictures));
    const run = (program, ...args) => execFileSync(program, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
    const [read, ...colours] = run('ffprobe', '-v', 'error', '-count_frames', '-show_entries', 'stream=nb_read_frames,color_space,color_range,has_b_frames', '-of', 'default=nw=1', file).split('\n').reverse();
    run('ffmpeg', '-loglevel', 'error', '-y', '-i', file, '-vf', `select=eq(n\\,${Math.floor(all.length / 2)})`, '-frames:v', '1', path.join(game, 'videos', `${name}.png`));
    console.log(`      ${(all.length / lasted).toFixed(1)} pictures a second, apart: half ${at(apart, 0.5)} ms, 95% ${at(apart, 0.95)}, 99% ${at(apart, 0.99)}, all ${at(apart, 1)}; the first after ${all[0].at - asked} ms; ` +
        `leave the game after: half ${at(all.map(({ age }) => age), 0.5)} ms, all ${at(all.map(({ age }) => age), 1)}; ${(statSync(file).size * 8 / 1e6 / lasted).toFixed(1)} Mbit/s; ${colours.join(' ')}`);
    check('every packet is a whole picture', read === `nb_read_frames=${all.length}`, `${all.length} packets, ${read}`);
    check('they are numbered without a gap', all.every(({ n }, i) => n === i + 1));
    check('the first is a key picture, and then one each second', all[0].key && keys.length >= lasted - 1, `${keys.length} in ${lasted.toFixed(1)} s`);
    check('key pictures are short', keys.every(({ bytes }) => bytes / 1e6 <= MOST_KEY_MB), `at most ${Math.max(...keys.map(({ bytes }) => bytes)) / 1000} KB`);
    check('the state of the game comes along', all.filter(({ state }) => state?.status?.x !== undefined).length > lasted * 4);
    check('they come evenly', at(apart, 0.95) <= LONGEST_MS, `95% within ${at(apart, 0.95)} ms`);
}

async function main() {
    about('Checks that a test can be watched as a smooth video, and that this does not slow it down');
    startRelay();
    await startGame();
    if (!door().video) throw new Error('This game got no place on the graphics card, so it gives no video. Try again when fewer are watched.');
    await newWorld('7');
    await server('time set 6000');
    await server('gamemode creative @a');
    mkdirSync(path.join(game, 'videos'), { recursive: true });
    await driver('key', { key: KEY_W, action: 1, mods: 0 });
    for (let round = 1; round <= rounds; round++) {
        for (const watched of [false, true]) {
            await server('execute as @p at @s run spreadplayers 0 0 0 4 false @s');
            await sleep(3000);
            doing(watched ? 'The game walks while somebody watches the video' : 'The same walk with nobody watching, to compare');
            console.log(`\n-- round ${round}, ${watched ? 'watched' : 'nobody watches'}`);
            const name = `round-${round}`;
            rmSync(path.join(game, 'videos', `${name}.h264`), { force: true });
            const asked = Date.now();
            const got = watched ? watch() : null;
            await sleep(3000); // the way to 60 pictures, which a page has too
            await driver('pace');
            await walk();
            const { ticks, frames, draws, fetches } = await driver('pace');
            const says = ({ count: n, half, p95, most }) => n ? `half in ${half} ms, 95% in ${p95}, all in ${most}` : 'none';
            console.log(`      ticks: ${says(ticks)}; frames: ${says(frames)}; drawing one: ${says(draws)}; bringing it: ${says(fetches)}`);
            if (!got) continue;
            got.close();
            look(got, asked, name);
        }
    }
    doing('Two watch, and the first is told so');
    const first = watch();
    await sleep(2000);
    const second = watch();
    await sleep(2000);
    check('a second one ends the first, and says so', first.end === 'Somebody else opened it' && second.packets.length > 20, `${first.end}, ${second.packets.length} pictures`);
    second.close();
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
