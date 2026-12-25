// Films the test client's own picture while the bot runs a tunnel without and with the trick, from its own eyes and from
// behind, and puts the runs together with captions.
//
// node tests/client/film_tunnel.js out.mp4 [--again | --race]     --again only cuts it anew from the pictures and film.json,
// --race takes the last scene anew and keeps the others. The game has to draw 20 pictures a second: with fewer its ticks
// run in pairs, and no key can change between the two

import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { connected, openPage, startAgent } from './lib/agent.js';
import { killAll, sleep } from './lib/checks.js';
import { bot, driver, endGame, focus, newWorld, removeWorld, server, startGame, status, tap, windowless } from './lib/game.js';
import { connectApp } from './lib/outside.js';
import { game, removeTemp } from './lib/places.js';
import { startRelay } from './lib/relay.js';
import { G, dig, putAt, race, record, tricks } from './lib/tricks.js';
import { TUNNELS } from './lib/tunnels.js';
import { goThere } from './topics/travel.js';

const F5 = 294;
const pictures = path.join(game, 'screenshots');
const LIST = path.join(pictures, 'film.json');
const SCENES = [['straight', 'eyes', 'Through its own eyes'], ['straight', 'behind', 'From behind, with a roof of glass to see it'], ['bends', 'eyes', 'A low tunnel with two corners'],
    ['straight', 'eyes', 'The race switch', ['person', 'race']]];
const CAPTIONS = { off: 'BEFORE - trick off', on: 'AFTER - taps jump under the low roof', person: 'NORMAL - taps unevenly, like a person', race: 'RACE SWITCH ON - every tap exact' };

/** The camera behind the player goes through glass. Under stone this low it ends up in the player's head. */
async function glassRoof([ox, oz], rooms) {
    for (const [x1, x2, z1, z2, high] of rooms) {
        await server(`fill ${ox + x1} ${G + high} ${oz + z1} ${ox + x2} ${G + high} ${oz + z2} glass`);
        await server(`fill ${ox + x1} ${G + high + 1} ${oz + z1} ${ox + x2} ${G + 9} ${oz + z2} air`);
    }
}

async function shoot(scenes, takes) {
    if (windowless) throw new Error('CLIENT_TEST_WINDOW=1 is needed: without a window the game draws only single pictures.');
    startRelay();
    startAgent([]);
    await startGame();
    await newWorld();
    await connected();
    await openPage();
    await focus();
    for (const line of ['gamerule send_command_feedback false', 'gamerule advance_time false', 'time set noon']) await server(line);
    const app = await connectApp();
    let view = 'eyes';
    for (const [name, from, title, modes = ['off', 'on']] of scenes) {
        if (from !== view) for (let i = 0; i < (from === 'behind' ? 1 : 2); i++) await tap(F5);
        view = from;
        const [x, y, z] = TUNNELS[name].to;
        for (const mode of modes) {
            const place = await dig(name);
            if (from === 'behind') await glassRoof(place, TUNNELS[name].rooms);
            await putAt(place, name === 'bends' ? 1 : 0.5, 0.5);
            await tricks(mode === 'off' ? 'off' : 'on');
            if (modes.includes('race')) await race(mode === 'race');
            await sleep(15000); // until the chat has faded
            const file = `tunnel-${takes.length}-`;
            await driver('film', { name: file });
            const { rows } = await record(() => goThere(app, { block_loc: [place[0] + x, G + y, place[1] + z] }, 40, 0.6));
            await driver('film', {});
            const begin = rows.findIndex(row => row.keys.includes('forward')), end = rows.findLastIndex(row => row.keys.includes('forward'));
            takes.push({ file, title, mode, skip: Math.max(0, begin - 10), ticks: end - begin, rows });
            console.log(name, from, mode, ((end - begin) / 20).toFixed(2), 's,', (await status()).fps, 'pictures a second');
            await app.call('stop'); // the owner's hands are needed for F5
            await bot(false);
        }
    }
    await sleep(3000); // the last pictures are still being written
    writeFileSync(LIST, JSON.stringify(takes));
}

function cut(out) {
    const takes = JSON.parse(readFileSync(LIST, 'utf8'));
    const text = (words, y, size) => `drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':text='${words}':x=20:y=${y}:fontsize=${size}:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=8`;
    const parts = [];
    for (let i = 0; i < takes.length; i += 2) {
        const pair = takes.slice(i, i + 2);
        const longest = Math.max(...pair.map(take => take.ticks)) / 20 + 2;
        const inputs = pair.flatMap(({ file, skip }) => ['-framerate', '20', '-start_number', String(skip), '-i', path.join(pictures, `${file}%05d.png`)]);
        const side = ({ mode, ticks }, n) => `[${n}]scale=800:-2,${text(CAPTIONS[mode], 'h-50', 24)},` +
            `${text(`there after ${(ticks / 20).toFixed(1)} s`, 'h-100', 24).replace('drawtext=', `drawtext=enable='gte(t,${(ticks / 20 + 0.5).toFixed(2)})':`)},trim=end=${(ticks / 20 + 0.6).toFixed(2)},tpad=stop_mode=clone:stop_duration=30[s${n}]`;
        const part = path.join(pictures, `part-${i}.mp4`);
        const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-threads', '3', ...inputs, '-filter_complex', `${side(pair[0], 0)};${side(pair[1], 1)};[s0][s1]hstack,${text(pair[0].title, 20, 28)}`,
            '-t', longest.toFixed(2), '-r', '20', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '24', part], { encoding: 'utf8' });
        if (made.status !== 0) throw new Error(made.stderr || String(made.error));
        parts.push(part);
    }
    const list = path.join(pictures, 'parts.txt');
    writeFileSync(list, parts.map(part => `file '${part.replaceAll('\\', '/')}'`).join('\n'));
    const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out], { encoding: 'utf8' });
    if (made.status !== 0) throw new Error(made.stderr || String(made.error));
    for (const part of parts) rmSync(part);
    console.log('Made', out);
}

async function main() {
    const out = path.resolve(process.argv[2]);
    if (!process.argv.includes('--again')) {
        mkdirSync(pictures, { recursive: true });
        const race = process.argv.includes('--race');
        const kept = race ? JSON.parse(readFileSync(LIST, 'utf8')).slice(0, -2) : [];
        for (const { name } of readdirSync(pictures, { withFileTypes: true })) { // of the film before
            if (/^tunnel-\d-\d+\.png$/.test(name) && !kept.some(({ file }) => name.startsWith(file))) rmSync(path.join(pictures, name));
        }
        try {
            await shoot(race ? SCENES.slice(-1) : SCENES, kept);
        } finally {
            endGame();
            killAll();
            await sleep(500);
            removeWorld();
            removeTemp();
        }
    }
    cut(out);
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
