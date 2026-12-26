// Plays a recording back as a film: the same world, the place of each tick and the view of each picture as they were recorded.
//   node trainer-mod/study/playback.js <recording.mctr> <world.zip> <folder> [--ticks 400] [--from 0]
// In the folder it leaves film.mkv, 60 pictures a second, ticks.jsonl as each filmed test does, and playback.json: which row of the film is the
// first tick of the recording, how far the game's own step was from the recorded one, and how often the crosshair was on the same block.
//
// The game does each tick by itself with the keys that were held, see Playback.java. So bells ring and blocks break as they did, but animals
// go their own ways. The time in a menu is left out: nothing of it is recorded.
// It needs a game and the graphics card. On NZXT: node tests/remote/agent.mjs --games 1 -- node trainer-mod/study/playback.js ...

import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { HELD, bits, parts } from './read.js';

export const FRAMES = 3; // pictures of the film for a tick
const TICK = 50_000; // microseconds
const BREAK = 500_000; // between two ticks, from which on the game stood

/**
 * When each tick was due. The game runs a tick in the first picture after that, so what is recorded is up to a picture late, and never early.
 * @param {number[]} times - of the ticks as recorded
 */
export function dueTimes(times) {
    const due = [];
    for (let from = 0; from < times.length;) {
        let to = from + 1;
        while (to < times.length && times[to] - times[to - 1] < BREAK) to++;
        let first = Infinity;
        for (let i = from; i < to; i++) first = Math.min(first, times[i] - (i - from) * TICK);
        for (let i = from; i < to; i++) due.push(first + (i - from) * TICK);
        from = to;
    }
    return due;
}

/** The view at some moments, which have to come in order: on the line between the picture before and the one after, 8 ms apart at 120 a second. */
export function viewAt(pictures, times) {
    let i = 0;
    return times.map(t => {
        while (i < pictures.length - 1 && pictures[i + 1].t <= t) i++;
        const a = pictures[i], b = pictures[i + 1] ?? a, part = b.t - a.t > BREAK || b === a ? 0 : Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)));
        return [a.yaw + (b.yaw - a.yaw) * part, a.pitch + (b.pitch - a.pitch) * part];
    });
}

/** What Playback.java reads. */
export function forTheGame(all) {
    const ticks = all.filter(part => part.what === 'tick'), pictures = all.filter(part => part.what === 'picture' && !Number.isNaN(part.yaw));
    const due = dueTimes(ticks.map(({ t }) => t)), views = viewAt(pictures, due.flatMap(t => Array.from({ length: FRAMES }, (_, i) => t + i * TICK / FRAMES)));
    const buttons = { 0: HELD.indexOf('attack'), 1: HELD.indexOf('use') };
    let clicks = 0;
    const clicked = [];
    for (const part of all) {
        if (part.what === 'button' && part.down && part.button in buttons) clicks |= 1 << buttons[part.button];
        else if (part.what === 'tick') {
            clicked.push(clicks);
            clicks = 0;
        }
    }
    const numbers = ticks.flatMap((tick, i) => [tick.x, tick.y, tick.z, ...tick.speed, tick.held, clicked[i], bits(['ground', 'sprinting'], tick.state).sprinting ? 1 : 0, tick.yaw, tick.pitch,
        ...views.slice(i * FRAMES, (i + 1) * FRAMES).flat()]);
    return { ticks, numbers, due };
}

const SIZE = [1920, 1010]; // their window was 1920 x 1009, and a film needs an even number
const FAR = 16; // chunks that are drawn
const TILE = 16; // chunks. The game keeps no more than 256 loaded at one word

/** Makes the land on both sides of the way, so that none is missing in the film. */
export async function makeLand(lib, ticks, until, far = FAR) {
    const tiles = new Set(), reach = (far + 2) * 16, size = TILE * 16;
    for (const { x, z } of ticks) for (const dx of [-reach, 0, reach]) for (const dz of [-reach, 0, reach]) tiles.add(`${Math.floor((x + dx) / size)} ${Math.floor((z + dz) / size)}`);
    for (const tile of tiles) {
        const [x, z] = tile.split(' ').map(one => one * size);
        await lib.driver('console', { command: `forceload add ${x} ${z} ${x + size - 1} ${z + size - 1}` });
        await until(`the land at ${tile}`, async () => {
            const said = await Promise.all([0, 0.33, 0.66, 1].flatMap(i => [0, 0.33, 0.66, 1].map(j => lib.driver('console', { command: `execute if loaded ${Math.round(x + i * (size - 1))} 0 ${Math.round(z + j * (size - 1))}` }))));
            return said.every(({ text }) => /passed/.test(text));
        }, 180);
        await lib.driver('console', { command: 'forceload remove all' });
    }
    return tiles.size;
}

async function main() {
    const { killAll, sleep, until } = await import('../../tests/client/lib/checks.js');
    const { game, removeTemp } = await import('../../tests/client/lib/places.js');
    const lib = await import('../../tests/client/lib/game.js');
    const [file, zip, folder] = process.argv.slice(2).filter((word, i, all) => !word.startsWith('--') && !all[i - 1]?.startsWith('--')).map(one => path.resolve(one));
    const option = (name, other) => process.argv.includes(name) ? Number(process.argv[process.argv.indexOf(name) + 1]) : other;
    const { ticks, numbers } = forTheGame([...parts(readFileSync(file))]), each = numbers.length / ticks.length, from = option('--from', 0), to = from + option('--ticks', ticks.length);
    const some = ticks.slice(from, to), saves = path.join(game, 'saves');
    let title = null;
    try {
        await lib.startGame({ film: true, size: SIZE, options: [`renderDistance:${FAR}`, 'maxFps:260', 'guiScale:4', 'fov:0.0', 'fovEffectScale:1.0', 'bobView:true', 'simulationDistance:12'] });
        title = spawnSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).stdout.split('/')[0];
        rmSync(path.join(saves, title), { recursive: true, force: true });
        spawnSync('unzip', ['-q', zip, '-d', saves]);
        await lib.oldWorld(title);
        await lib.focus();
        await lib.driver('pause_unfocused', { on: false });
        for (const command of ['gamerule fall_damage false', 'gamerule send_command_feedback false', 'gamerule show_advancement_messages false']) await lib.driver('console', { command });
        console.log(`${await makeLand(lib, some, until)} pieces of land of 256 blocks`);
        const [{ x, y, z, yaw, pitch }] = some;
        await lib.driver('console', { command: `tp @a ${x} ${y} ${z} ${yaw} ${pitch}` });
        await sleep(15_000);
        const told = path.join(folder, 'told.json');
        rmSync(path.join(folder, 'film.mkv'), { force: true });
        await lib.driver('tape', { folder, film: { width: SIZE[0], height: SIZE[1], per_tick: FRAMES, crf: 16, threads: 8 } }, { within: 60 });
        writeFileSync(told, JSON.stringify(numbers.slice(from * each, to * each)));
        await sleep(3000);
        await lib.driver('playback', { file: told, fps: 20 * FRAMES });
        const began = Date.now();
        let now;
        do {
            await sleep(1000);
            now = await lib.driver('playback');
            if (now.tick % 400 < 20) console.log(`${now.tick} of ${some.length} ticks, ${((Date.now() - began) / 1000).toFixed(0)} s`);
        } while (!now.over);
        const { film } = await lib.driver('tape', { stop: true }, { within: 120 });
        const rows = readFileSync(path.join(folder, 'ticks.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line)).slice(now.row, now.row + some.length);
        const other = [];
        rows.forEach(({ target }, i) => {
            const was = some[i].crosshair, key = (one) => one?.block ? `${one.block} ${one.at}` : one ? 'a creature' : 'nothing';
            if (key(was?.creature ? { id: 1 } : was) !== key(target)) other.push([from + i, key(was), key(target)]);
        });
        const off = now.off.map((value, i) => [value, from + i]).sort((a, b) => b[0] - a[0]);
        const result = { row: now.row, from, ticks: some.length, film, step_off: { half: off[off.length >> 1][0], most: off.slice(0, 20) }, blocks: some.filter(({ crosshair }) => crosshair?.block).length, other };
        writeFileSync(path.join(folder, 'playback.json'), JSON.stringify(result));
        rmSync(told);
        console.log(JSON.stringify({ ...result, other: other.length }), JSON.stringify(other.slice(0, 40)));
    } finally {
        lib.endGame();
        killAll();
        await sleep(1000);
        if (title) rmSync(path.join(saves, title), { recursive: true, force: true });
        removeTemp();
    }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().then(() => process.exit(), error => { console.error(error); process.exit(1); });
