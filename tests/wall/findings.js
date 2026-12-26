// What an agent found in a film and wrote into the small file beside it: chapters, findings with drawings, and a study to read.
// It is written by hand or by a script on another computer, so what is not right in it is left out and named, and the rest shows.
//
// Usage: node tests/wall/findings.js <film.mp4>   says what the page will show of it

import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { frames } from './mp4.js';
import { parse } from './page/markdown.js';

const MOST = { file: 4 * 1024 * 1024, chapters: 200, findings: 500, title: 300, text: 4000, drawings: 50, points: 5000 }; // points: of all drawings of a finding, which are drawn anew with each picture
const LATE_S = 1; // a stretch may end this much after the film: whoever writes it rounds

const besideOf = (film) => film.replace(/\.\w+$/, '.json');
/** What the small file beside a film says. Throws a SyntaxError when it says nothing that can be read. */
export function toldBeside(film) {
    if (statSync(besideOf(film)).size > MOST.file) throw new SyntaxError('too large');
    return JSON.parse(readFileSync(besideOf(film), 'utf8').replace(/^\ufeff/, ''));
}
const part = (value) => Number.isFinite(value) && value >= 0 && value <= 1;
const words = (value, most) => typeof value === 'string' && value.length <= most ? value.trim() : null;

/** One drawing, or null when it is none. Points are parts of the picture from the left and the top; a circle's size is a part of its width. */
function drawingOf(given) {
    const { line, circle } = given ?? {};
    if (Array.isArray(line) && line.length && line.length <= MOST.points && line.every(point => Array.isArray(point) && point.length === 2 && point.every(part))) return { line };
    if (Array.isArray(circle) && circle.length === 3 && circle.every(part) && circle[2] > 0) return { circle };
    return null;
}

/** The stretch of one entry in seconds, or what is wrong with it. */
function stretchOf({ from, to }, end) {
    if (!Number.isFinite(from) || !Number.isFinite(to)) return { wrong: 'its time is no number of seconds' };
    if (from < 0 || to < from) return { wrong: 'it ends before it begins' };
    if (from >= end || to > end + LATE_S) return { wrong: 'it is not in the film' };
    return { from, to: Math.min(to, end) };
}

/**
 * What is beside a film.
 * @param {string} film - its file.
 * @param {number} end - its length in seconds.
 * @returns {{chapters: {title, from, to}[], findings: {title, text, from, to, draw}[], report: string | null, faults: string[]}} report is the
 *   name of a text beside the film. faults: what was left out and why, in words.
 */
export function foundIn(film, end) {
    const found = { chapters: [], findings: [], report: null, faults: [] };
    let told;
    try {
        told = toldBeside(film);
    } catch (error) {
        return error instanceof SyntaxError ? { ...found, faults: [error.message === 'too large' ? 'The file beside the film is too large to be read.' : 'The file beside the film cannot be read. It may be being written.'] } : found;
    }
    const take = (name, what, most, more) => {
        const list = told?.[name];
        if (list === undefined || list === null) return;
        if (!Array.isArray(list)) return void found.faults.push(`"${name}" is no list.`);
        if (list.length > most) found.faults.push(`Only the first ${most} of ${list.length} ${name} are shown.`);
        list.slice(0, most).forEach((given, i) => {
            const title = words(given?.title, MOST.title);
            const { wrong, ...stretch } = title ? stretchOf(given, end) : { wrong: 'it has no title' };
            if (wrong) return void found.faults.push(`${what} ${i + 1} is left out: ${wrong}.`);
            found[name].push({ title, ...stretch, ...more?.(given, i) });
        });
        found[name].sort((a, b) => a.from - b.from || a.to - b.to);
    };
    take('chapters', 'Chapter', MOST.chapters);
    take('findings', 'Finding', MOST.findings, ({ text = '', draw = [] }, i) => {
        const drawings = (Array.isArray(draw) ? draw : [draw]).slice(0, MOST.drawings).map(drawingOf);
        if (drawings.includes(null)) found.faults.push(`A drawing of finding ${i + 1} is left out: its points are not from 0 to 1, or it is neither a line nor a circle.`);
        if (words(text, MOST.text) === null) found.faults.push(`The text of finding ${i + 1} is left out: it is too long, or no text.`);
        let points = 0;
        const few = drawings.filter(drawing => drawing && (points += drawing.line?.length ?? 1) <= MOST.points);
        if (points > MOST.points) found.faults.push(`Finding ${i + 1} has more than ${MOST.points} points, and those after them are left out.`);
        return { text: words(text, MOST.text) ?? '', draw: few };
    });
    if (told?.report) {
        if (reportFile(film, told.report)) found.report = told.report;
        else found.faults.push('The study is not there. It has to be a .md file beside the film.');
    }
    return found;
}

/** A file beside the film with this ending, by its bare name: nothing here leads anywhere else. */
function besideFile(film, name, ending) {
    if (typeof name !== 'string' || !ending.test(name) || /[\\/:]/.test(name)) return null;
    const file = path.join(path.dirname(film), name);
    // a link could lead out of the folder
    try { return lstatSync(file).isFile() ? file : null; } catch { return null; }
}
const reportFile = (film, name) => besideFile(film, name, /\.md$/i);

/** The study to a film, as it was written, or null. */
export function reportOf(film, end) {
    const { report } = foundIn(film, end);
    if (!report) return null;
    const file = reportFile(film, report);
    return statSync(file).size > MOST.file ? null : readFileSync(file, 'utf8').replace(/^\ufeff/, '');
}

/** The file of a picture in the study. Only one that the study shows, so that no other picture beside the film can be asked for. */
export function reportPicture(film, end, name) {
    return parse(reportOf(film, end) ?? '').some(({ kind, file }) => kind === 'picture' && file === name) ? besideFile(film, name, /\.png$/i) : null;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
    const file = process.argv[2];
    const film = file && frames(file);
    if (!film) {
        console.error(file ? 'This is no film the page can play.' : 'Usage: node tests/wall/findings.js <film.mp4>');
        process.exit(1);
    }
    const { chapters, findings, report, faults } = foundIn(file, film.end);
    console.log(`${chapters.length} chapters, ${findings.length} findings, ${report ? `the study ${report}` : 'no study'}`);
    for (const fault of faults) console.log(fault);
    process.exit(faults.length ? 1 : 0);
}
