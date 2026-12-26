// Pictures of a recording, for a person to look at:
//   node trainer-mod/study/pictures.js above <out.png> <recording.mctr> [<more, as thin lines>]        the way from above
//   node trainer-mod/study/pictures.js time <out.png> <recording.mctr> --from 138 --to 147 [--title ...]     view and keys over time, in seconds of the film (20 ticks each)
//   node trainer-mod/study/pictures.js aside <out.png> you=<recording>[,...] [name=...]      how far the view is off the way, for how much of the time

import { writeFileSync } from 'node:fs';
import process from 'node:process';
import { createCanvas } from 'canvas';
import { KEY, readWalk, runs } from './study.js';

const INK = '#191919', SOFT = '#666666', GRID = '#e7e7e7', BASE = '#c2c2c2', COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600']; // in this order, checked for those who see colors differently
const SCALE = 2; // for sharp screens

function paper(width, height) {
    const canvas = createCanvas(width * SCALE, height * SCALE), pen = canvas.getContext('2d');
    pen.scale(SCALE, SCALE);
    pen.fillStyle = '#ffffff';
    pen.fillRect(0, 0, width, height);
    return { canvas, pen };
}

function text(pen, words, x, y, { size = 15, color = INK, align = 'left', bold = false } = {}) {
    pen.font = `${bold ? 'bold ' : ''}${size}px sans-serif`;
    pen.textAlign = align;
    pen.textBaseline = 'middle';
    pen.fillStyle = color;
    pen.fillText(words, x, y);
}

function stroke(pen, points, color, width) {
    pen.strokeStyle = color;
    pen.lineWidth = width;
    pen.lineJoin = pen.lineCap = 'round';
    pen.beginPath();
    for (const [x, y] of points) pen.lineTo(x, y);
    pen.stroke();
}

/** From above, north at the top: walking and searching in two colors, and a thin line where the eyes went when they left the way. */
export function above(files, title, places = []) {
    const walks = files.map(readWalk), all = walks[0].ticks, WIDTH = 900, EDGE = 40, TOP = 78;
    const [x0, x1] = [Math.min(...all.map(({ x }) => x)) - 12, Math.max(...all.map(({ x }) => x)) + 12], [z0, z1] = [Math.min(...all.map(({ z }) => z)) - 12, Math.max(...all.map(({ z }) => z)) + 12];
    const zoom = (WIDTH - 2 * EDGE) / (x1 - x0), height = Math.round((z1 - z0) * zoom + TOP + EDGE), { canvas, pen } = paper(WIDTH, height);
    const at = ({ x, z }) => [EDGE + (x - x0) * zoom, TOP + (z - z0) * zoom];
    text(pen, title, EDGE, 24, { size: 19, bold: true });
    [['on the way', COLORS[0]], ['looking for something', COLORS[1]], ['a look to the side', BASE]].forEach(([name, color], i) => {
        stroke(pen, [[EDGE + i * 190, 52], [EDGE + 24 + i * 190, 52]], color, i === 2 ? 2 : 4);
        text(pen, name, EDGE + 32 + i * 190, 52, { size: 14, color: SOFT });
    });
    for (const [a, b] of runs(all, ({ does, off }) => does === 'walks' && off !== null && Math.abs(off) > 25)) {
        const most = all.slice(a, b).reduce((one, other) => Math.abs(other.off) > Math.abs(one.off) ? other : one), turn = most.yaw * Math.PI / 180, [x, y] = at(most);
        stroke(pen, [[x, y], [x - Math.sin(turn) * 26, y + Math.cos(turn) * 26]], BASE, 2);
    }
    for (const is of [true, false]) for (const [a, b] of runs(all, ({ does }) => (does === 'walks') === is)) stroke(pen, all.slice(Math.max(0, a - 1), b).map(at), COLORS[is ? 0 : 1], 3);
    walks.slice(1).forEach(({ ticks }, i) => stroke(pen, ticks.map(at), COLORS[2 + i], 1.5));
    for (const { name, at: [x, z], side = 'left', up = 0 } of places) {
        const [px, py] = at({ x, z });
        pen.fillStyle = INK;
        pen.beginPath();
        pen.arc(px, py, 4.5, 0, 7);
        pen.fill();
        text(pen, name, px + (side === 'left' ? 10 : -10), py - up, { size: 14, align: side });
    }
    const long = 50 * zoom;
    stroke(pen, [[WIDTH - EDGE - long, 46], [WIDTH - EDGE, 46]], INK, 2);
    text(pen, '50 blocks, north is up', WIDTH - EDGE, 60, { size: 12, color: SOFT, align: 'right' });
    return canvas;
}

/** The view beside the way, and the keys, for some seconds. */
export function time(file, from, to, title) {
    const { ticks } = readWalk(file), some = ticks.slice(from * 20, to * 20), WIDTH = 900, LEFT = 96, RIGHT = 20, VIEW = [66, 246], ROW = 24, { canvas, pen } = paper(WIDTH, 440);
    const x = (i) => LEFT + i / some.length * (WIDTH - LEFT - RIGHT), middle = (VIEW[0] + VIEW[1]) / 2, y = (off) => middle + Math.max(-1, Math.min(1, off / 90)) * -(VIEW[1] - VIEW[0]) / 2;
    text(pen, title, 20, 24, { size: 19, bold: true });
    for (let s = Math.ceil(from); s <= to; s++) {
        stroke(pen, [[x((s - from) * 20), VIEW[0] - 6], [x((s - from) * 20), 414]], GRID, 1);
        text(pen, `${s} s`, x((s - from) * 20), 426, { size: 12, color: SOFT, align: s === to ? 'right' : 'center' });
    }
    text(pen, '90° right', LEFT - 10, VIEW[0], { size: 13, color: SOFT, align: 'right' });
    text(pen, 'on the way', LEFT - 10, middle, { size: 13, color: SOFT, align: 'right' });
    text(pen, '90° left', LEFT - 10, VIEW[1], { size: 13, color: SOFT, align: 'right' });
    text(pen, 'where you look, against where you go', LEFT, 48, { size: 13, color: SOFT });
    stroke(pen, [[LEFT, middle], [WIDTH - RIGHT, middle]], BASE, 1);
    // where it hardly gets on, as at a step, there is no way to look beside
    for (const [a, b] of runs(some, ({ off }) => off !== null)) stroke(pen, some.slice(a, b).map(({ off }, i) => [x(a + i), y(off)]), COLORS[0], 2.5);
    [['W', 'forward'], ['A, left', 'left'], ['D, right', 'right'], ['space', 'jump'], ['sprint', 'sprint'], ['S, back', 'back']].forEach(([name, key], i) => {
        const at = VIEW[1] + 30 + i * ROW;
        text(pen, name, LEFT - 10, at, { size: 13, align: 'right' });
        for (const [a, b] of runs(some, ({ held }) => held & KEY[key])) {
            pen.fillStyle = ['left', 'right'].includes(key) ? COLORS[1] : '#8b8f96';
            pen.beginPath();
            pen.roundRect(x(a), at - 7, Math.max(2, x(b) - x(a) - 1), 14, 3);
            pen.fill();
        }
    });
    return canvas;
}

/** For how much of the walking the view is how far off the way. Each has a row of its own, so none hides another. */
export function aside(groups, title) {
    const STEPS = [[0, 5, 'less than 5° off'], [5, 15, '5 to 15°'], [15, 25, '15 to 25°'], [25, 60, '25 to 60°'], [60, 181, '60° and more']], WIDTH = 900, LEFT = 150, HIGH = 26 * groups.length + 26;
    const { canvas, pen } = paper(WIDTH, 80 + STEPS.length * HIGH);
    text(pen, title, 20, 24, { size: 19, bold: true });
    groups.forEach(([name], i) => {
        pen.fillStyle = COLORS[i];
        pen.fillRect(20 + i * 170, 46, 14, 14);
        text(pen, name, 40 + i * 170, 54, { size: 14, color: SOFT });
    });
    const parts = groups.map(([, files]) => { const all = files.flatMap(file => readWalk(file).ticks.filter(({ does, off, land }) => does === 'walks' && land !== 'river' && off !== null)); return STEPS.map(([low, high]) => all.filter(({ off }) => Math.abs(off) >= low && Math.abs(off) < high).length / all.length); });
    const most = Math.max(...parts.flat());
    STEPS.forEach(([, , name], step) => {
        const top = 80 + step * HIGH;
        text(pen, name, LEFT - 12, top + 13 * groups.length, { size: 14, align: 'right' });
        groups.forEach((_, i) => {
            const long = Math.max(2, parts[i][step] / most * (WIDTH - LEFT - 80));
            pen.fillStyle = COLORS[i];
            pen.beginPath();
            pen.roundRect(LEFT, top + i * 26, long, 22, [0, 4, 4, 0]);
            pen.fill();
            text(pen, `${Math.round(parts[i][step] * 100)} %`, LEFT + long + 8, top + i * 26 + 11, { size: 13, color: SOFT });
        });
    });
    stroke(pen, [[LEFT, 74], [LEFT, 70 + STEPS.length * HIGH]], BASE, 1);
    return canvas;
}

const args = process.argv.slice(2), option = (name, other) => args.includes(name) ? args[args.indexOf(name) + 1] : other;
if (/pictures\.js$/.test(process.argv[1] ?? '')) {
    const [what, out, ...files] = args.filter((word, i) => !word.startsWith('--') && !args[i - 1]?.startsWith('--')), title = option('--title', '');
    const canvas = what === 'above' ? above(files, title, JSON.parse(option('--places', '[]'))) : what === 'time' ? time(files[0], Number(option('--from', 0)), Number(option('--to', 10)), title)
        : aside(files.map(word => [word.slice(0, word.indexOf('=')), word.slice(word.indexOf('=') + 1).split(',')]), title);
    writeFileSync(out, canvas.toBuffer('image/png'));
}
