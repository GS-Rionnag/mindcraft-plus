// Whether a film of playback.js shows what the person saw: draws the edges of the block that the crosshair was on, as recorded, into the picture of
// that moment, at twenty moments. The camera for that is worked out here from the recording alone, so the lines lie on the block only if place, view, width
// of the picture and land are all right.
//   node trainer-mod/study/check.js <recording.mctr> <folder of playback.js> <out.png>

import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { createCanvas, loadImage } from 'canvas';
import { FRAMES, forTheGame } from './playback.js';
import { parts } from './read.js';

async function main() {
    const [file, folder, out] = process.argv.slice(2), WIDTH = 1920, HEIGHT = 1010, EACH = [640, 400], COLUMNS = 4, MOMENTS = 20;
    const SPRINT = 2, SWIMS = 32, EYES = 1.62, EYES_SWIMMING = 0.4, WIDER = 1.15; // the last is what sprinting does to the angle of the picture
    const all = [...parts(readFileSync(file))], { ticks, numbers } = forTheGame(all), { row, from, ticks: count } = JSON.parse(readFileSync(path.join(folder, 'playback.json'), 'utf8')), size = numbers.length / ticks.length;
    const settings = all.find(part => part.what === 'settings');

    // the game goes half of the way to the new width in each tick, and the picture of a tick's beginning is still the one before
    const wide = [1];
    let eyes = EYES;
    const heights = [EYES];
    for (const { state } of ticks) {
        wide.push(wide.at(-1) + ((state & SPRINT ? 1 + (WIDER - 1) * settings.fov_effects : 1) - wide.at(-1)) / 2);
        heights.push(eyes += ((state & SWIMS ? EYES_SWIMMING : EYES) - eyes) / 2);
    }

    const on = ticks.map((tick, i) => ({ tick, i })).filter(({ tick, i }) => i > from + 2 && i < from + count && tick.crosshair?.block);
    const moments = Array.from({ length: MOMENTS }, (_, k) => on[Math.floor((k + 0.5) * on.length / MOMENTS)]);
    const canvas = createCanvas(EACH[0] * COLUMNS, EACH[1] * Math.ceil(MOMENTS / COLUMNS)), pen = canvas.getContext('2d');
    for (const [k, { tick, i }] of moments.entries()) {
        const picture = path.join(folder, 'one.png'), at = ((row + i - from) * FRAMES + 0.5) / (20 * FRAMES);
        spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(at), '-i', path.join(folder, 'film.mkv'), '-frames:v', '1', picture]);
        const before = ticks[i - 1], [yaw, pitch] = numbers.slice(i * size + 11, i * size + 13).map(one => one * Math.PI / 180), focal = HEIGHT / 2 / Math.tan(settings.fov * wide[i - 1] * Math.PI / 360);
        const eye = [before.x, before.y + heights[i - 1], before.z];
        const ahead = [-Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)], right = [-Math.cos(yaw), 0, -Math.sin(yaw)];
        const up = [right[1] * ahead[2] - right[2] * ahead[1], right[2] * ahead[0] - right[0] * ahead[2], right[0] * ahead[1] - right[1] * ahead[0]];
        const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        const on_picture = (point) => { const d = point.map((one, axis) => one - eye[axis]), far = dot(d, ahead); return far < 0.05 ? null : [WIDTH / 2 + dot(d, right) / far * focal, HEIGHT / 2 - dot(d, up) / far * focal]; };
        const [left, top] = [(WIDTH - EACH[0] * 1.5) / 2, (HEIGHT - EACH[1] * 1.5) / 2], [x, y] = [k % COLUMNS * EACH[0], Math.floor(k / COLUMNS) * EACH[1]];
        pen.save();
        pen.beginPath();
        pen.rect(x, y, EACH[0] - 4, EACH[1] - 4);
        pen.clip();
        pen.drawImage(await loadImage(picture), left, top, EACH[0] * 1.5, EACH[1] * 1.5, x, y, EACH[0], EACH[1]);
        pen.strokeStyle = '#ff2bd6';
        pen.lineWidth = 2;
        const corners = Array.from({ length: 8 }, (_, n) => on_picture([0, 1, 2].map(axis => tick.crosshair.at[axis] + (n >> axis & 1))));
        for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) if (!(a & bit) && corners[a] && corners[a | bit]) {
            pen.beginPath();
            for (const [px, py] of [corners[a], corners[a | bit]]) pen.lineTo(x + (px - left) / 1.5, y + (py - top) / 1.5);
            pen.stroke();
        }
        pen.fillStyle = '#ffffff';
        pen.font = 'bold 20px sans-serif';
        pen.fillText(`${(i / 20).toFixed(1)} s  ${tick.crosshair.block}`, x + 10, y + 26);
        pen.restore();
        rmSync(picture);
    }
    writeFileSync(out, canvas.toBuffer('image/png'));
}

main().catch(error => { console.error(error); process.exit(1); });
