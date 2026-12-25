// Writes what is worth looking at in the runs of a course: one page for each course, with a few small pictures.

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Buffer } from 'node:buffer';
import { gunzipSync, gzipSync } from 'node:zlib';
import { arrival } from './judge.js';
import { findMoments, groupMoments, keysAround, KINDS, picturesOf, stateText, timeLost } from './moments.js';
import { nearest } from './pictures.js';
import { TICK_S } from './ticks.js';

const MOST = 8; // moments of a candidate on a course
const LEAST = 0.15; // weight, below which it is not worth the reading
const MOST_LOST = 2; // stretches of a run

const FIELDS = ['tick', 'ms', 'at', 'yaw', 'pitch', 'flags', 'keys', 'health', 'drop', 'ground', 'items',
    'state', 'free', 'friction', 'slowness', 'food', 'charge', 'foe'];
const nameOf = ({ candidate, course, repeat }) => `${candidate}__${course}__${repeat}`;
const folders = (out) => ({ recordings: path.join(out, 'recordings'), pictures: path.join(out, 'pictures') });

/** Keeps every tick of a run, packed, with what happened and the goal, and its pictures. */
export function saveRun(out, row, { ticks, happenings = [], goal = null, pictures }) {
    if (!ticks?.length) return;
    const { recordings, pictures: shots } = folders(out);
    for (const dir of [recordings, shots]) mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(recordings, `${nameOf(row)}.json.gz`), gzipSync(JSON.stringify({ fields: FIELDS, goal, happenings, ticks: ticks.map(tick => FIELDS.map(field => tick[field])) })));
    for (const { tick, jpeg } of pictures) writeFileSync(path.join(shots, `${nameOf(row)}__${tick}.jpg`), Buffer.from(jpeg, 'base64'));
}

/** @returns {{ticks, happenings, goal}} */
export function readRun(out, row) {
    const { fields, ticks, happenings = [], goal = null } = JSON.parse(gunzipSync(readFileSync(path.join(folders(out).recordings, `${nameOf(row)}.json.gz`))));
    return { ticks: ticks.map(values => Object.fromEntries(fields.map((field, i) => [field, values[i] ?? undefined]))), happenings, goal };
}

const listed = (dir) => { try { return readdirSync(dir); } catch { return []; } };

/** A test of whether a run was recorded. */
export function recordedOf(out) {
    const files = new Set(listed(folders(out).recordings));
    return (row) => files.has(`${nameOf(row)}.json.gz`);
}

/** One moment as text. pictures are those there are of the run that is its example. */
function momentText(number, { moment, run, runs, times, kind }, of, pictures) {
    const shown = [...new Set(picturesOf(run.ticks, moment).map(tick => nearest(pictures, tick)))].filter(picture => picture);
    return { shown, text: [
        `${number}. **${KINDS[kind].name}**, in ${runs} of ${of} runs${times > runs ? `, ${times} times` : ''}. Run ${run.repeat + 1} at ${(moment.from * TICK_S).toFixed(1)} s ${moment.what}.`,
        `   - state: ${stateText(run.ticks, moment)}`,
        `   - keys: ${keysAround(run.ticks, moment)}`,
        ...shown.length ? [`   - before, at and after: ${shown.map(({ tick, file }) => `[${((tick - run.ticks[0].tick) * TICK_S).toFixed(1)} s](../pictures/${file})`).join(', ')}`] : [],
    ].join('\n') };
}

/**
 * Writes moments/<course>.md for every course, and deletes the pictures that none of them shows.
 * @param {string} out - the folder of the results.
 * @param {Object} run - what results.json holds.
 */
export function writeMoments(out, { candidates, courses, rows }) {
    const { pictures: shots } = folders(out);
    const recorded = recordedOf(out);
    const files = listed(shots);
    const used = new Set();
    mkdirSync(path.join(out, 'moments'), { recursive: true });
    for (const course of courses) {
        const mine = rows.filter(row => row.course === course && !row.error && recorded(row)).map(row => ({ row, repeat: row.repeat, ticks: readRun(out, row).ticks }));
        const wins = mine.filter(({ row }) => row.success);
        const best = wins.length ? wins.reduce((a, b) => (arrival(b.row) - arrival(a.row) || a.row.time - b.row.time) > 0 ? b : a) : null;
        const text = [`# ${course}`, '', best ? `The best run is run ${best.repeat + 1} of ${best.row.candidate}, ${best.row.time} s. Time lost is against it.` : 'Nobody has got there yet.', '',
            'Positions are x y z in the course, y up. A direction of 270° is east, along x, and 0° south, along z. The keys are those from half a second before to half a second after.', ''];
        for (const { name } of candidates) {
            const runs = mine.filter(({ row }) => row.candidate === name);
            if (!runs.length) continue;
            for (const one of runs) one.moments = [...findMoments(one.ticks), ...one.row.success && best ? timeLost(one.ticks, best.ticks).slice(0, MOST_LOST) : []];
            const times = runs.filter(({ row }) => row.success).map(({ row }) => row.time).sort((a, b) => a - b);
            const groups = groupMoments(runs).filter(({ weight }) => weight >= LEAST);
            text.push(`## ${name}`, '', `${times.length} of ${runs.length} runs got there${times.length ? `, in ${times[0]} to ${times.at(-1)} s, half of them within ${times[Math.floor((times.length - 1) / 2)]} s` : ''}.`, '');
            for (const [i, group] of groups.slice(0, MOST).entries()) {
                const start = `${nameOf(group.run.row)}__`;
                const { shown, text: lines } = momentText(i + 1, group, runs.length, files.filter(file => file.startsWith(start)).map(file => ({ file, tick: Number(file.slice(start.length, -4)) })));
                shown.forEach(({ file }) => used.add(file));
                text.push(lines);
            }
            if (!groups.length) text.push('Nothing odd.');
            else if (groups.length > MOST) text.push('', `${groups.length - MOST} more that mattered less.`);
            text.push('');
        }
        writeFileSync(path.join(out, 'moments', `${course}.md`), text.join('\n'));
    }
    return files.filter(file => !used.has(file));
}

export function dropPictures(out, files) {
    for (const file of files) rmSync(path.join(folders(out).pictures, file), { force: true });
}
