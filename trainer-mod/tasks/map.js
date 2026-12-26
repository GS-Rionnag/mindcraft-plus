// Draws a map of tests/client/courses/big/survey.js, with a grid of 64 blocks, to choose the places of a task on:
//   node tests/client/courses/big/survey.js --seeds 7 --reach 384
//   node trainer-mod/tasks/map.js tests/client/courses/results/land/7.json.gz map.png [task.json]

import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { gunzipSync } from 'node:zlib';
import { createCanvas } from 'canvas';

const [file, out, task_file] = process.argv.slice(2);
const map = JSON.parse(gunzipSync(readFileSync(file)));
const ZOOM = 2;
const COLORS = [[/sand|gravel/, [214, 200, 140]], [/snow|ice/, [235, 240, 245]], [/stone|andesite|granite|diorite|ore|deepslate|tuff|calcite/, [135, 135, 135]], [/terracotta/, [190, 110, 60]], [/./, [120, 170, 85]]];
const canvas = createCanvas(map.size * ZOOM, map.size * ZOOM);
const pen = canvas.getContext('2d');
for (let i = 0; i < map.size ** 2; i++) {
    const x = i % map.size, z = Math.floor(i / map.size);
    const slope = x ? map.height[i] - map.height[i - 1] : 0;
    let [r, g, b] = map.water[i] ? [50, 95, 190 - Math.min(90, map.water[i] * 8)] : COLORS.find(([names]) => names.test(map.names[map.top[i]]))[1];
    if (map.tree[i]) [r, g, b] = [25, 75, 25];
    const light = (map.water[i] ? 1 : 0.55 + (map.height[i] - 55) / 90) + Math.max(-0.3, Math.min(0.3, slope * 0.12));
    pen.fillStyle = `rgb(${[r, g, b].map(value => Math.max(0, Math.min(255, Math.round(value * light)))).join()})`;
    pen.fillRect(x * ZOOM, z * ZOOM, ZOOM, ZOOM);
}
pen.font = '14px sans-serif';
for (let at = Math.ceil(map.x / 64) * 64; at < map.x + map.size; at += 64) {
    const place = (at - map.x) * ZOOM;
    pen.fillStyle = 'rgba(0,0,0,0.35)';
    pen.fillRect(place, 0, 1, canvas.height);
    pen.fillRect(0, place, canvas.width, 1);
    pen.fillStyle = 'yellow';
    pen.fillText(`${at}`, place + 3, 13);
    pen.fillText(`${at}`, 2, place + 13);
}
if (task_file) {
    const task = JSON.parse(readFileSync(task_file, 'utf8'));
    const mark = (name, [x, z], color) => {
        pen.fillStyle = color;
        pen.fillRect((x - map.x) * ZOOM - 4, (z - map.z) * ZOOM - 4, 9, 9);
        pen.fillText(name, (x - map.x) * ZOOM + 8, (z - map.z) * ZOOM + 5);
    };
    mark('start', task.start.at, 'red');
    for (const { name, at } of task.hidden.places) mark(name, at, 'white');
}
writeFileSync(out, canvas.toBuffer('image/png'));
