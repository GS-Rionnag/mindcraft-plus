// Stands in for a game and the bots, to try the runner itself: many games at once without one window. What a candidate does is
// in its stand_in.json: time (seconds, on average), spread, hurt and fails (shares of the runs), stop (seconds it stands still
// half way), crash, gone or no_start (true), and leaves: a file for the number of a process that is left behind when it is gone.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { sleep, start } from '../../lib/checks.js';
import { countOdd, findMoments, picturesOf } from './moments.js';
import { mostDone } from './limits.js';
import { arrival } from './judge.js';
import { keepFor } from './pictures.js';
import { KEY } from './ticks.js';
import { steadiness } from './view.js';

const FASTER = 100; // than a real run
// one grey point
const JPEG = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

function walk(length, seconds, stop, hurt) {
    const count = Math.round(seconds * 20);
    const still = Math.round(stop * 20);
    let x = 2.5;
    const step = length / Math.max(1, count - still);
    return Array.from({ length: count + 1 }, (_, i) => {
        const stands = i >= count / 2 && i < count / 2 + still;
        if (i && !stands) x += step;
        return { tick: 1000 + i, ms: i * 50, at: [x, 1, 4.5], yaw: -90, pitch: 10, flags: 0, keys: stands ? 0 : KEY.W, health: hurt && i > count / 3 ? 18 : 20, drop: 0, ground: true, items: 0 };
    });
}

export class StandIn {
    constructor() {
        this.logs = {};
    }

    async play({ code: { name, dir }, course, repeat }) {
        const file = path.join(dir, 'stand_in.json');
        const is = { time: 5, spread: 0.3, hurt: 0, fails: 0, stop: 0, ...existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {} };
        this.logs[name] = `${this.logs[name] ?? ''}${course.name}\n`;
        const base = { candidate: name, course: course.name, repeat };
        if (is.leaves) {
            writeFileSync(is.leaves, String(start(process.execPath, ['-e', 'setInterval(() => {}, 1000)']).pid));
            await sleep(300);
        }
        if (is.gone) process.exit(1);
        if (is.no_start) return { row: { ...base, error: 'the bot is not there: it did not start', seconds: 0 }, bot_failed: true };
        const time = Math.round(20 * (is.time + (Math.random() - 0.5) * 2 * is.spread + is.stop)) / 20;
        await sleep(time * 1000 / FASTER);
        if (is.crash) return { row: { ...base, error: 'the bot crashed', seconds: time / FASTER } };
        const [success, damage] = [Math.random() >= is.fails, Math.random() < is.hurt ? 2 : 0];
        const ticks = walk(20, time, is.stop, damage);
        const moments = findMoments(ticks);
        const row = { ...base, success, time, progress: success ? 1 : 0.5, deaths: 0, damage, still: 0, closest: success ? 1 : 10, start_distance: 20, note: '', turned: 40, nods: 0, jitter: 0,
            ...countOdd(moments), ...mostDone(ticks), ...steadiness(ticks), error: null, seconds: time / FASTER, fps: 60, mspt: 5, client_ticks: 20 };
        row.score = arrival(row);
        const pictures = Array.from({ length: Math.ceil(time * 2) }, (_, i) => ({ tick: 1000 + i * 10, jpeg: JPEG }));
        return { row, trace: [], reports: [], ticks, pictures: keepFor(pictures, moments.flatMap(moment => picturesOf(ticks, moment)), ticks[0].tick, ticks.at(-1).tick) };
    }

    close() {
        return Promise.resolve(this.logs);
    }
}
