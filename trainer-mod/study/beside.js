// Two walks side by side, stretch by stretch, from what playback.js made of each: the picture, below it the hands and whose they are, and a
// sentence above on what to look at.
//   node trainer-mod/study/beside.js <plan.json> <out.mp4>
// The plan: {"sides": [{"name", "file", "folder"}, the other], "stretches": [{"title", "at": [[from, to], [from, to]], "slow": 2}]}
// file is the recording and folder that of playback.js. Times are seconds of the walk, 20 ticks each. slow: so many times slower than it was.
// Who is there first waits in its last picture.

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { createCanvas } from 'canvas';
import { FRAMES, forTheGame } from './playback.js';
import { HELD, bits, parts } from './read.js';
import { HEIGHT, drawHands, waysBefore, wordsOf } from './strip.js';

const FPS = 20 * FRAMES, WIDE = 960, PICTURE = 506, ABOVE = 72, SCALE = 0.75, HANDS = 54, BELOW = HANDS + 42;
const TEXT = 15; // pictures, after which the words change

function readSide({ name, file, folder }) {
    const all = [...parts(readFileSync(file))];
    return { name, folder, ...forTheGame(all), pictures: all.filter(part => part.what === 'picture' && !Number.isNaN(part.yaw)), film: JSON.parse(readFileSync(path.join(folder, 'playback.json'), 'utf8')) };
}

/** What stands above the pictures. */
function drawTitle({ title }) {
    const canvas = createCanvas(2 * WIDE, ABOVE), pen = canvas.getContext('2d');
    pen.fillStyle = '#16181c';
    pen.fillRect(0, 0, 2 * WIDE, ABOVE);
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillStyle = '#ffffff';
    pen.font = 'bold 36px sans-serif';
    pen.fillText(title, WIDE, ABOVE / 2);
    return canvas.toBuffer('image/png');
}

async function makeStretch(stretch, sides, out) {
    const slow = stretch.slow ?? 1, longest = Math.max(...stretch.at.map(([from, to]) => to - from)), count = Math.round(longest * slow * FPS), above = `${out}.png`;
    writeFileSync(above, drawTitle(stretch));
    const hands = sides.map(({ ticks, due, pictures }, side) => {
        const [from, to] = stretch.at[side], last = Math.round(to * FPS) - 1, frames = Array.from({ length: count }, (_, i) => Math.min(last, Math.round(from * FPS) + Math.floor(i / slow)));
        const ways = waysBefore(pictures, frames.map(frame => due[Math.floor(frame / FRAMES)] + frame % FRAMES * 50_000 / FRAMES));
        return frames.map((frame, i) => ({ held: bits(HELD, ticks[Math.floor(frame / FRAMES)].held), way: ways[i] }));
    });
    const films = sides.flatMap(({ folder, film }, side) => {
        const [from, to] = stretch.at[side];
        if (from * 20 < film.from || to * 20 > film.from + film.ticks) throw new Error(`"${stretch.title}": ${from} to ${to} is not in the film in ${folder}`);
        return ['-ss', (film.row / 20 + from - film.from / 20).toFixed(3), '-t', (to - from).toFixed(3), '-i', path.join(folder, 'film.mkv')];
    });
    const picture = (side) => `[${side}:v]setpts=${slow}*(PTS-STARTPTS),fps=${FPS},scale=${WIDE}:${PICTURE}:flags=lanczos,format=yuv420p,tpad=stop=-1:stop_mode=clone[p${side}]`;
    const ffmpeg = spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...films, '-loop', '1', '-framerate', String(FPS), '-i', above, '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${2 * WIDE}x${BELOW}`, '-framerate', String(FPS), '-i', '-',
        '-filter_complex', `${picture(0)};${picture(1)};[p0][p1]hstack[p];[2:v]format=yuv420p[t];[3:v]format=yuv420p[h];[t][p][h]vstack=3`, '-frames:v', String(count), '-r', String(FPS), '-c:v', 'libx264', '-threads', '4', '-preset', 'medium', '-crf', '24', '-pix_fmt', 'yuv420p', out], { stdio: ['pipe', 'inherit', 'inherit'] });
    const done = once(ffmpeg, 'exit'), canvas = createCanvas(2 * WIDE, BELOW), pen = canvas.getContext('2d'), words = ['', ''];
    pen.fillStyle = '#16181c';
    pen.fillRect(0, 0, 2 * WIDE, BELOW);
    pen.fillStyle = '#c9ced6';
    pen.font = '22px sans-serif';
    pen.textAlign = 'center';
    sides.forEach(({ name }, side) => pen.fillText(name + (slow > 1 ? `, ${slow} times slower` : ''), WIDE * (side + 0.5), BELOW - 14));
    ffmpeg.stdin.on('error', () => {}); // it may have all it needs
    for (let i = 0; i < count && ffmpeg.exitCode === null; i++) {
        hands.forEach((list, side) => {
            if (i % TEXT === 0) words[side] = wordsOf(list[i].way);
            pen.setTransform(SCALE, 0, 0, SCALE, side * WIDE, (HANDS - HEIGHT * SCALE) / 2);
            drawHands(pen, { ...list[i], words: words[side], width: WIDE / SCALE, clicks: false });
        });
        if (!ffmpeg.stdin.write(canvas.toBuffer('raw'))) await Promise.race([once(ffmpeg.stdin, 'drain'), done]);
    }
    ffmpeg.stdin.end();
    const [code] = await done;
    rmSync(above);
    if (code) throw new Error(`ffmpeg ended with ${code}`);
    return count / FPS;
}

async function main() {
    const [plan_file, out] = process.argv.slice(2), plan = JSON.parse(readFileSync(plan_file, 'utf8')), sides = plan.sides.map(readSide);
    const pieces = plan.stretches.map((_, i) => `${out}.${i}.mp4`), list = `${out}.txt`;
    const long = await Promise.all(plan.stretches.map((stretch, i) => makeStretch(stretch, sides, pieces[i])));
    writeFileSync(list, pieces.map(piece => `file '${path.resolve(piece)}'\n`).join(''));
    const [code] = await once(spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', out], { stdio: 'inherit' }), 'exit');
    for (const one of [...pieces, list]) rmSync(one);
    if (code) throw new Error(`ffmpeg ended with ${code}`);
    let from = 0;
    plan.stretches.forEach(({ title }, i) => console.log(`${from.toFixed(2)} to ${(from += long[i]).toFixed(2)}: ${title}`)); // for the chapters
}

main().catch(error => { console.error(error); process.exit(1); });
