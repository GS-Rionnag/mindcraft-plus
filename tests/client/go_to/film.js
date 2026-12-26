// Makes one film of the walks that run.js --film has filmed: for each route the ways next to each other, from the moment each
// was told to go.
//
// node tests/client/go_to/film.js [--routes 'meadow|forest'] [--ways main,calm,weaver] [--out go-to.mp4] [--crf 27] [--take 1]
//
// A route at night is shown brighter than the game is, and says so: else there is nothing to see.
//
// --take: which walk of each way, from 0, if run.js had --times. The first one in a game is no good: the world still loads, and the film jerks.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { ROUTES } from './routes.js';
import { WAYS } from './ways.js';

const RESULTS = path.resolve('results/go-to'), FILMS = path.join(RESULTS, 'films'), PARTS = path.join(FILMS, 'parts');
const RATE = 60, WIDE = 640, HIGH = 360, BAND = 56; // pixels of a picture, and of the bands with words over and under it
const BEFORE = 1, AFTER = 1.5; // seconds shown before the order, and after the last one is there
const LIGHT = Number(process.env.LIGHT ?? 2.4); // gamma for a route at night
const FONTS = ['C:/Windows/Fonts/segoeui.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/TTF/DejaVuSans.ttf', '/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf'];

const option = (name, other) => { const at = process.argv.indexOf(name); return at < 0 ? other : process.argv[at + 1]; };
const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

const take = option('--take', null), folderOf = (name, way) => path.join(FILMS, slug(name), take === null ? way : `${way}-${take}`);

function ffmpeg(args) {
    const { status, stderr } = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], { encoding: 'utf8' });
    if (status) throw new Error(`ffmpeg: ${stderr}`);
}

/** The second of a film at which it was told to go. */
function toldAt(dir, { told, per_tick }) {
    const walls = readFileSync(path.join(dir, 'ticks.jsonl'), 'utf8').split('\n').filter(line => line.endsWith('}')).map(line => JSON.parse(line).wall);
    const row = walls.findIndex(wall => wall >= told);
    if (row < 0) throw new Error(`${dir} ends before it was told to go`);
    return row * (per_tick ?? 3) / RATE;
}

const font = process.env.FONT ?? FONTS.find(existsSync);
if (!font) throw new Error('No font found. Name one with FONT.');
let texts = 0;
/** Words in the picture. From a file, since signs in the words mean something to ffmpeg. */
function words(text, { x, y, size = 26, from = 0, to = 1e6, color = 'white' }) {
    const file = path.join(PARTS, `text-${texts++}.txt`), plain = (name) => name.replaceAll('\\', '/').replace(':', '\\:');
    writeFileSync(file, text);
    return `drawtext=fontfile='${plain(font)}':textfile='${plain(file)}':x=${x}:y=${y}:fontsize=${size}:fontcolor=${color}:enable='between(t,${from},${to})'`;
}

function part(name, ways, crf) {
    const dark = ROUTES.find(route => route.name === name).night, light = dark ? `eq=gamma=${LIGHT},` : '';
    const walks = ways.map(way => {
        const dir = folderOf(name, way), about = JSON.parse(readFileSync(path.join(dir, 'told.json'), 'utf8'));
        return { way, about, film: path.join(dir, 'film.mkv'), from: toldAt(dir, about) };
    });
    const long = BEFORE + Math.max(...walks.map(({ about }) => about.seconds)) + AFTER, out = path.join(PARTS, `${slug(name)}.mp4`);
    const width = WIDE * walks.length, height = HIGH + 2 * BAND;
    const inputs = walks.flatMap(({ film, from }) => ['-ss', Math.max(0, from - BEFORE).toFixed(3), '-i', film]);
    const each = walks.map((_, i) => `[${i}:v]${light}fps=${RATE},scale=${WIDE}:${HIGH}:flags=lanczos,setsar=1,tpad=stop_mode=clone:stop_duration=60,trim=duration=${long.toFixed(3)},setpts=PTS-STARTPTS[p${i}]`);
    const said = walks.flatMap(({ way, about }, i) => {
        const x = i * WIDE + 16, y = HIGH + BAND + 12, there = BEFORE + about.seconds, end = about.arrived ? `there after ${about.seconds.toFixed(1)} s${about.hurt ? `, hurt ${about.hurt / 2} hearts` : ''}` : 'did not get there';
        const { title } = WAYS[way];
        return [words(title[0].toUpperCase() + title.slice(1), { x, y }), words(end, { x: `${(i + 1) * WIDE - 16}-text_w`, y, from: there, color: about.arrived ? '0x9be28f' : '0xff9a8a' })];
    });
    const { length: count } = walks;
    const all = `${each.join(';')};${walks.map((_, i) => `[p${i}]`).join('')}hstack=inputs=${count},pad=${width}:${height}:0:${BAND}:color=0x16181c,${[words(dark ? `${name} (picture made brighter)` : name, { x: '(w-text_w)/2', y: 11, size: 30 }), ...said].join(',')}[all]`;
    ffmpeg([...inputs, '-filter_complex', all, '-map', '[all]', '-an', '-r', String(RATE), '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-pix_fmt', 'yuv420p', out]);
    return { out, long };
}

const ways = option('--ways', Object.keys(WAYS).join()).split(','), fits = new RegExp(option('--routes', ''), 'i');
const routes = ROUTES.map(({ name }) => name).filter(name => fits.test(name) && ways.every(way => existsSync(path.join(folderOf(name, way), 'told.json'))));
if (!routes.length) throw new Error('There are no films of a route with all these ways. Make them with run.js --film.');
rmSync(PARTS, { recursive: true, force: true });
mkdirSync(PARTS, { recursive: true });
const parts = routes.map(name => part(name, ways, option('--crf', '27'))), list = path.join(PARTS, 'list.txt'), out = path.join(RESULTS, option('--out', 'go-to.mp4'));
writeFileSync(list, parts.map(one => `file '${one.out.replaceAll('\\', '/')}'\n`).join(''));
ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', out]);
console.log(`${out}: ${routes.length} routes, ${parts.reduce((sum, { long }) => sum + long, 0).toFixed(0)} s, ${(readFileSync(out).length / 1e6).toFixed(1)} MB`);
