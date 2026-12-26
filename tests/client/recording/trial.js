// Makes a trial recording of the film of the low tunnel, so that the page has one to be built on before the first big run:
//   node tests/client/recording/trial.js <folder with film.json and tunnel-run.mp4> [<folder for recordings>]
//
// The film is four parts of two takes side by side. Here the takes come one after the other, which gives each picture its row.

import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { KEY, STATE } from '../courses/lib/ticks.js';
import { begin, recordings_folder, finish, writeEvents, writeRows } from './store.js';

const AFTER = 12; // pictures of a take after its last step, then the film shows the last one again
const HELD = 2; // seconds that a part is longer than its longest take
const NAMES = { off: 'without the trick', on: 'with the trick', person: 'as a person taps', race: 'every tap exact' };
const KEYS = { forward: 'W', back: 'S', left: 'A', right: 'D', jump: 'jump', sneak: 'sneak', sprint: 'sprint' };
const LOW = [960, 540];

function main(from, folder = recordings_folder()) {
    const takes = JSON.parse(readFileSync(path.join(from, 'film.json'), 'utf8'));
    const began = new Date('2026-12-25T15:12:00').getTime();
    const [rows, chapters, events, cuts] = [[], [], [], []];
    let part_begins = 0;
    for (const [i, { title, mode, skip, ticks, rows: all }] of takes.entries()) {
        // the last take can end a row or two sooner than its pictures
        const mine = all.slice(skip, skip + ticks + AFTER);
        const { length } = mine;
        chapters.push({ id: `take-${i}`, title: `${title}, ${NAMES[mode]}`, edition: `tunnel-${i >> 1}`, from: rows.length, to: rows.length + length - 1, result: 'done' });
        for (const [kind, text] of [['chapter', chapters.at(-1).title], ['task', 'goTo the end of the tunnel']])
            events.push({ n: rows.length, tick: 1000 + rows.length, wall: began + 50 * rows.length, kind, text, data: {} });
        cuts.push(`[0]trim=start_frame=${part_begins}:end_frame=${part_begins + length},setpts=PTS-STARTPTS,crop=iw/2:ih:${i % 2 ? 'iw/2' : 0}:0,scale=${LOW.join(':')}[t${i}]`);
        if (i % 2) part_begins += Math.round((Math.max(ticks, takes[i - 1].ticks) / 20 + HELD) * 20);
        for (const { x, y, z, yaw, pitch, on_ground, sprinting, health, keys } of mine) {
            const n = rows.length;
            rows.push({ n, wall: began + 50 * n, slot: 0, screen: null, target: null, near: [], waits: 0, tick: 1000 + n, ms: 50 * n, at: [x, y, z].map(value => Math.round(value * 1000) / 1000), yaw, pitch,
                // between two takes it was put elsewhere
                flags: n === chapters.at(-1).from ? 2 : 0, keys: keys.reduce((sum, key) => sum | KEY[KEYS[key]], 0), health, drop: 0, ground: on_ground, items: 0, state: sprinting ? STATE.sprinting : 0 });
        }
    }
    const dir = begin({ scenario: 'The low tunnel (trial)', world: 'flat', commit: null, branch: 'GS-Rionnag/tunnel-run', agent: 'the tunnel worker', machine: 'this PC', command: null, began, trial: true }, { folder, id: '2026-12-25-1512-tuna' });
    writeRows(dir, rows);
    writeEvents(dir, events);
    const film = path.join(dir, 'film.mp4');
    rmSync(film, { force: true });
    const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(from, 'tunnel-run.mp4'), '-filter_complex', `${cuts.join(';')};${takes.map((_, i) => `[t${i}]`).join('')}concat=n=${takes.length}[all]`,
        '-map', '[all]', '-r', '20', '-c:v', 'libx264', '-crf', '26', '-g', '20', '-bf', '0', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', film], { encoding: 'utf8' });
    if (made.status !== 0) throw new Error(made.stderr || String(made.error));
    const { run } = finish(dir, { result: 'done', chapters, ended: began + 50 * rows.length, film: { width: LOW[0], height: LOW[1], per_tick: 1, pictures: rows.length, repeated: 0 } });
    console.log(`${dir}: ${rows.length} rows, ${run.chapters.length} chapters`);
}

main(process.argv[2], process.argv[3]);
