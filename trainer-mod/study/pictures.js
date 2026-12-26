// Pictures of a recording, for a person to look at:
//   node trainer-mod/study/pictures.js above <out.png> <recording.mctr> [<more, as thin lines>]        the way from above
//   node trainer-mod/study/pictures.js time <out.png> <recording.mctr> --from 138 --to 147 [--title ...]     view and keys over time, in seconds of the film (20 ticks each)
//   node trainer-mod/study/pictures.js updown <out.png> 'You=<recording>@<from>' ['The bot=...@...'] [--seconds 10]      how the eyes go up and down
//   node trainer-mod/study/pictures.js dots <out.png> <out.json of study.js> You=you 'The bot=bot-1,bot-2'      what tells them apart, a dot for each walk

import { readFileSync, writeFileSync } from 'node:fs';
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

/** How far up and down the eyes go in some seconds of each walk, one below the other at the same scale. @param {[string, string, number][]} rows - name, recording, from */
export function updown(rows, seconds, title) {
    const WIDTH = 900, LEFT = 90, HIGH = 170, TOP = 60, LOW = 40, UP = -20, { canvas, pen } = paper(WIDTH, TOP + rows.length * HIGH + 36);
    text(pen, title, 20, 26, { size: 19, bold: true });
    rows.forEach(([name, file, from], row) => {
        const { ticks } = readWalk(file), top = TOP + row * HIGH, y = (pitch) => top + 30 + (Math.max(UP, Math.min(LOW, pitch)) - UP) / (LOW - UP) * (HIGH - 48), x = (i) => LEFT + i / (seconds * 20) * (WIDTH - LEFT - 30);
        text(pen, name, LEFT, top + 12, { size: 15, bold: true });
        for (const [pitch, words] of [[UP, `${-UP}° up`], [0, 'level'], [LOW / 2, `${LOW / 2}° down`], [LOW, `${LOW}° down`]]) {
            stroke(pen, [[LEFT, y(pitch)], [WIDTH - 30, y(pitch)]], pitch ? GRID : BASE, 1);
            text(pen, words, LEFT - 8, y(pitch), { size: 12, color: SOFT, align: 'right' });
        }
        stroke(pen, ticks.slice(from * 20, (from + seconds) * 20 + 1).map(({ pitch }, i) => [x(i), y(pitch)]), COLORS[row], 2.5);
    });
    for (let second = 0; second <= seconds; second += 2) text(pen, `${second} s`, LEFT + second / seconds * (WIDTH - LEFT - 30), TOP + rows.length * HIGH + 10, { size: 12, color: SOFT, align: 'center' });
    return canvas;
}

/** What tells walks apart, a row for each number and a dot for each walk. @param {Object} told - of study.js  @param {[string, string[]][]} groups - name, and which of told */
export function dots(told, groups, title) {
    const ROWS = [
        ['Up and down with the eyes', '° in 100 blocks', ['eyes', 'turning_in_100'], 1], ['In the air', '% of the time', ['jumps', 'air_part'], 100], ['Jumps', 'in 100 blocks', ['jumps', 'in_100'], 1],
        ['Runs aside, view fixed', '% of the time', ['side', 'still_and_away_part'], 100], ['Turns of 45° and more', 'in 100 blocks', ['view', 'big_in_100'], 1], ['How fast such a turn is', '° a second', ['view', 'by_size', '45 to 400', 'peak', 'half'], 1],
    ];
    const WIDTH = 900, LEFT = 260, HIGH = 58, TOP = 96, { canvas, pen } = paper(WIDTH, TOP + ROWS.length * HIGH + 8);
    text(pen, title, 20, 26, { size: 19, bold: true });
    const dot = (x, y, i) => {
        pen.fillStyle = '#ffffff';
        pen.beginPath();
        pen.arc(x, y, 9, 0, 7);
        pen.fill();
        pen.fillStyle = COLORS[i];
        pen.beginPath();
        pen.arc(x, y, 7, 0, 7);
        pen.fill();
    };
    groups.forEach(([name], i) => {
        dot(30 + i * 210, 60, i);
        text(pen, name, 44 + i * 210, 60, { size: 14, color: SOFT });
    });
    ROWS.forEach(([name, unit, way, times], row) => {
        const middle = TOP + row * HIGH + HIGH / 2, values = groups.map(([, walks]) => walks.map(walk => way.reduce((value, key) => value?.[key], told[walk].stretches.walking) * times)), most = Math.max(...values.flat()) * 1.05;
        text(pen, name, LEFT - 20, middle - 9, { align: 'right' });
        text(pen, unit, LEFT - 20, middle + 10, { size: 12, color: SOFT, align: 'right' });
        stroke(pen, [[LEFT, middle], [WIDTH - 90, middle]], GRID, 2);
        // the groups one above the other a little, so that none hides another
        values.forEach((list, i) => list.forEach(value => dot(LEFT + value / most * (WIDTH - 90 - LEFT), middle + (i - (groups.length - 1) / 2) * 9, i)));
        text(pen, String(Math.round(values[0][0])), WIDTH - 24, middle, { align: 'right', color: COLORS[0], bold: true });
    });
    return canvas;
}

const args = process.argv.slice(2), option = (name, other) => args.includes(name) ? args[args.indexOf(name) + 1] : other;
if (/pictures\.js$/.test(process.argv[1] ?? '')) {
    const [what, out, ...files] = args.filter((word, i) => !word.startsWith('--') && !args[i - 1]?.startsWith('--')), title = option('--title', '');
    const canvas = what === 'above' ? above(files, title, JSON.parse(option('--places', '[]'))) : what === 'time' ? time(files[0], Number(option('--from', 0)), Number(option('--to', 10)), title)
        : what === 'updown' ? updown(files.map(word => word.split(/[=@]/)).map(([name, file, from]) => [name, file, Number(from)]), Number(option('--seconds', 10)), title)
            : dots(JSON.parse(readFileSync(files[0], 'utf8')), files.slice(1).map(word => word.split('=')).map(([name, walks]) => [name, walks.split(',')]), title);
    writeFileSync(out, canvas.toBuffer('image/png'));
}
