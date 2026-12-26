// Puts the hands below the film that playback.js made: the keys that were held, and where the mouse went in the last quarter of a second.
//   node trainer-mod/study/strip.js <recording.mctr> <folder of playback.js> <out.mp4> [--crf 26] [--height 1080] [--part 1/4]      one of four parts, to be put together with ffmpeg's concat

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createCanvas } from 'canvas';
import { FRAMES, forTheGame, viewAt } from './playback.js';
import { HELD, bits, parts } from './read.js';

export const HEIGHT = 70;
const WIDTH = 1920, FPS = 20 * FRAMES;
const KEYS = [['forward', 'W', 50], ['left', 'A', 50], ['back', 'S', 50], ['right', 'D', 50], ['jump', 'Space', 150], ['sprint', 'Ctrl', 84], ['sneak', 'Shift', 84], ['attack', 'left click', 126], ['use', 'right click', 136]];
const LATELY = 250_000; // microseconds of the mouse's way that are drawn
const PIXELS = 5; // for a degree
const TEXT = 15; // pictures, after which the words change, or nobody could read them

/** Draws the hands of one moment. @param {Object} held - by name  @param {number[][]} way - yaw and pitch, the last one is now. clicks: also the buttons of the mouse */
export function drawHands(pen, { held, way, words, width = WIDTH, left = 24, clicks = true }) {
    pen.fillStyle = '#16181c';
    pen.fillRect(0, 0, width, HEIGHT);
    pen.textBaseline = 'middle';
    pen.textAlign = 'center';
    pen.font = '24px sans-serif';
    let x = left;
    for (const [name, label, wide] of clicks ? KEYS : KEYS.slice(0, -2)) {
        pen.fillStyle = held[name] ? '#ffd166' : '#2b2f36';
        pen.beginPath();
        pen.roundRect(x, 11, wide, HEIGHT - 22, 7);
        pen.fill();
        pen.fillStyle = held[name] ? '#16181c' : '#8d949e';
        pen.fillText(label, x + wide / 2, HEIGHT / 2 + 1);
        x += wide + (name === 'right' || name === 'sneak' ? 26 : 8);
    }
    const from = x + 26, to = width - 330, middle = (from + to) / 2, [yaw, pitch] = way.at(-1);
    pen.fillStyle = '#20242a';
    pen.fillRect(from, 5, to - from, HEIGHT - 10);
    pen.fillStyle = '#4a515b';
    pen.fillRect(middle - 1, 5, 2, HEIGHT - 10);
    // it began in the middle and is now at the end of the line
    const [yaw0, pitch0] = way[0], clamp = (value, most) => Math.max(-most, Math.min(most, value));
    const at = ([a, b]) => [middle + clamp((a - yaw0) * PIXELS, (to - from) / 2 - 8), HEIGHT / 2 + clamp((b - pitch0) * PIXELS, HEIGHT / 2 - 13)];
    pen.strokeStyle = pen.fillStyle = '#7bdff2';
    pen.lineWidth = 5;
    pen.beginPath();
    pen.moveTo(...at(way[0]));
    for (const one of way.slice(1)) pen.lineTo(...at(one));
    pen.stroke();
    pen.beginPath();
    pen.arc(...at([yaw, pitch]), 8, 0, 7);
    pen.fill();
    pen.fillStyle = '#c9ced6';
    pen.textAlign = 'left';
    pen.fillText(words, to + 20, HEIGHT / 2 + 1);
}

/** How far the view went, in words. */
export function wordsOf(way) {
    const right = Math.round(way.at(-1)[0] - way[0][0]), down = Math.round(way.at(-1)[1] - way[0][1]);
    const said = [right && `${Math.abs(right)}° ${right > 0 ? 'right' : 'left'}`, down && `${Math.abs(down)}° ${down > 0 ? 'down' : 'up'}`].filter(one => one);
    return said.length ? said.join(', ') : 'mouse still';
}

/** The way of the mouse before each moment, every 25 ms of it. The moments have to come in order. */
export function waysBefore(pictures, times) {
    const views = Array.from({ length: 11 }, (_, i) => viewAt(pictures, times.map(t => t - LATELY + i * LATELY / 10)));
    return times.map((_, i) => views.map(list => list[i]));
}

async function main() {
    const [file, folder, out] = process.argv.slice(2), crf = process.argv.includes('--crf') ? process.argv[process.argv.indexOf('--crf') + 1] : '26', high = process.argv.includes('--height') ? process.argv[process.argv.indexOf('--height') + 1] : '1080';
    const all = [...parts(readFileSync(file))], { ticks, due } = forTheGame(all), pictures = all.filter(part => part.what === 'picture' && !Number.isNaN(part.yaw));
    const { row, from, ticks: count } = JSON.parse(readFileSync(path.join(folder, 'playback.json'), 'utf8'));
    const [part, of] = (process.argv.includes('--part') ? process.argv[process.argv.indexOf('--part') + 1] : '1/1').split('/').map(Number), first = Math.floor(count * (part - 1) / of), last = Math.floor(count * part / of);
    const times = Array.from({ length: (last - first) * FRAMES }, (_, i) => due[from + first + Math.floor(i / FRAMES)] + i % FRAMES * 50_000 / FRAMES);
    const ways = waysBefore(pictures, times);
    const ffmpeg = spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-ss', ((row + first) / 20).toFixed(3), '-i', path.join(folder, 'film.mkv'), '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${WIDTH}x${HEIGHT}`, '-framerate', String(FPS), '-i', '-',
        '-filter_complex', `[0:v]setpts=PTS-STARTPTS,format=yuv420p[a];[1:v]format=yuv420p[b];[a][b]vstack=shortest=1,scale=-2:${high}:flags=lanczos`, '-frames:v', String(times.length), '-r', String(FPS), '-c:v', 'libx264', '-preset', 'medium', '-crf', crf, '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
    const done = once(ffmpeg, 'exit'), canvas = createCanvas(WIDTH, HEIGHT), pen = canvas.getContext('2d');
    let words = '';
    ffmpeg.stdin.on('error', () => {}); // it may have all it needs
    for (let i = 0; i < times.length && ffmpeg.exitCode === null; i++) {
        const way = ways[i];
        if (i % TEXT === 0) words = wordsOf(way);
        drawHands(pen, { held: bits(HELD, ticks[from + first + Math.floor(i / FRAMES)].held), way, words });
        if (!ffmpeg.stdin.write(canvas.toBuffer('raw'))) await Promise.race([once(ffmpeg.stdin, 'drain'), done]);
    }
    ffmpeg.stdin.end();
    const [code] = await done;
    if (code) throw new Error(`ffmpeg ended with ${code}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exit(1); });
