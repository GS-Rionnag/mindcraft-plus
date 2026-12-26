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
const CHANGE_S = 8; // for changing to the graphics card, and for staying there a while and changing back
const LONGEST_MS = 40; // between two pictures: it begins with 30 a second
const STILL_MS = 50; // the game may stand while it changes between the processor and the graphics card
const CARD_MS = 20_000; // until it is off it again
const MOST_KEY_MB = 10 / 8 / 4; // a key picture is a quarter of a second long at most, on a line of 10 Mbit/s

const at = (values, part) => [...values].sort((a, b) => a - b)[Math.floor(part * (values.length - 1))] ?? 0;
let x = 400;

async function walk(how_long) {
    for (const end = Date.now() + how_long * 1000; Date.now() < end; await sleep(100)) await driver('move', { x: x += 12, y: 300 });
}

const apart = { alone: [], watched: [] }; // 95% of the ticks, in ms

/** Says how even the game was since the last time, and checks how it changed if it should have. */
async function paced(change) {
    const { ticks, frames, draws, fetches, changes } = await driver('pace');
    const says = ({ count: n, half, p95, most }) => n ? `half in ${half} ms, 95% in ${p95}, all in ${most}` : 'none';
    console.log(`      ticks: ${says(ticks)}; frames: ${says(frames)}; drawing one: ${says(draws)}; bringing it: ${says(fetches)}`);
    if (change) {
        const [took] = changes;
        check(`it goes ${change}`, changes.length === 1 && !took.failed, JSON.stringify(took));
        if (took && !took.failed) check('it stands still for a moment only', took.stood_still <= STILL_MS, `${took.stood_still} ms, and ${took.slices} frames before took at most ${took.longest_slice} longer`);
    }
    return ticks.p95;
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
    const between = all.slice(1).map((one, i) => one.at - all[i].at);
    const lasted = (all.at(-1).at - all[0].at) / 1000;
    const keys = all.filter(({ key }) => key);
    const file = path.join(game, 'videos', `${name}.h264`);
    writeFileSync(file, Buffer.concat(got.pictures));
    const run = (program, ...args) => execFileSync(program, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
    const [read, ...colours] = run('ffprobe', '-v', 'error', '-count_frames', '-show_entries', 'stream=nb_read_frames,color_space,color_range,has_b_frames', '-of', 'default=nw=1', file).split('\n').reverse();
    run('ffmpeg', '-loglevel', 'error', '-y', '-i', file, '-vf', `select=eq(n\\,${Math.floor(all.length / 2)})`, '-frames:v', '1', path.join(game, 'videos', `${name}.png`));
    // how many in each 4 s: it begins with half as many, and has to go up soon
    const each = Array.from({ length: Math.floor(lasted / 4) }, (_, i) => Math.round(all.filter(({ at: when }) => Math.floor((when - all[0].at) / 4000) === i).length / 4));
    console.log(`      made by ${all[0].encoder}, pictures a second in each 4 s: ${each.join(' ')}`);
    console.log(`      ${(all.length / lasted).toFixed(1)} pictures a second, apart: half ${at(between, 0.5)} ms, 95% ${at(between, 0.95)}, 99% ${at(between, 0.99)}, all ${at(between, 1)}; the first after ${all[0].at - asked} ms; ` +
        `leave the game after: half ${at(all.map(({ age }) => age), 0.5)} ms, all ${at(all.map(({ age }) => age), 1)}; ${(statSync(file).size * 8 / 1e6 / lasted).toFixed(1)} Mbit/s; ${colours.join(' ')}`);
    check('every packet is a whole picture', read === `nb_read_frames=${all.length}`, `${all.length} packets, ${read}`);
    check('they are numbered without a gap', all.every(({ n }, i) => n === i + 1));
    check('the first is a key picture, and then one each second', all[0].key && keys.length >= lasted - 1, `${keys.length} in ${lasted.toFixed(1)} s`);
    check('key pictures are short', keys.every(({ bytes }) => bytes / 1e6 <= MOST_KEY_MB), `at most ${Math.max(...keys.map(({ bytes }) => bytes)) / 1000} KB`);
    check('the state of the game comes along', all.filter(({ state }) => state?.status?.x !== undefined).length > lasted * 4);
    check('they come evenly', at(between, 0.95) <= LONGEST_MS, `95% within ${at(between, 0.95)} ms`);
}

async function main() {
    about('Checks that a test can be watched as a smooth video, and that this does not slow it down');
    startRelay();
    await startGame();
    if (!door().video) throw new Error('This computer has no graphics card for a video.');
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
            await driver('pace');
            const asked = Date.now();
            const got = watched ? watch() : null;
            await walk(CHANGE_S);
            const over = await paced(watched && 'to the graphics card');
            await walk(seconds);
            const during = await paced();
            got?.close();
            const closed = Date.now();
            do await walk(CHANGE_S / 2); while (Date.now() - closed < CHANGE_S * 1000 || (await driver('status')).card && Date.now() - closed < CARD_MS);
            const back = await paced(watched && 'back');
            apart[watched ? 'watched' : 'alone'].push(over, during, back);
            if (got) look(got, asked, name);
        }
    }
    console.log(`\n95% of the ticks, with nobody watching: ${apart.alone.join(', ')} ms; while it changes over, is watched, and changes back: ${apart.watched.join(', ')} ms`);
    doing('Two watch, and the first is told so');
    const first = watch();
    await sleep(5000);
    const second = watch();
    await sleep(2000);
    check('a second one ends the first, and says so', first.end === 'Somebody else opened it' && second.packets.length > 20, `${first.end}, ${second.packets.length} pictures`);
    second.close();
    doing('The video is opened and closed many times');
    for (let i = 0; i < 20; i++) {
        const one = watch();
        await sleep(500);
        one.close();
    }
    const last = watch();
    await sleep(4000);
    check('opened twenty times in ten seconds, the game goes on and gives a video', (await driver('status')).x !== undefined && last.packets.length > 20, `${last.packets.length} pictures`);
    last.close();
    await sleep(500);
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
