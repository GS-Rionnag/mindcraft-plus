// The saved starts of chapters: the world as it was when one began in a whole day, with the player in it, what the bot remembered and what it had
// seen. A chapter can then be played alone. They lie beside the packed worlds, in results/land/worlds/starts/<world>, and not in git.

import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { gunzipSync, gzipSync } from 'node:zlib';
import { until } from '../../lib/checks.js';
import { driver } from '../../lib/game.js';
import { relay, tellAgent } from '../../lib/relay.js';
import { hashOf, results, saves } from './world.js';

export const starts_folder = (world) => path.join(results, 'worlds/starts', world);

/** What the bot was told of the land, without the creatures: they get other ids. */
export const landOnly = (messages) => messages.filter(({ message }) => message.event === 'seen').map(({ message: { entities: _, ...land } }) => land);

/** The bot writes its conversation down when a command has ended. Until the first one has, its first answer is missing, in which it says where home is. */
export function withAnswer(memory, answer) {
    const kept = JSON.parse(memory);
    if (answer && !kept.turns?.some(({ role }) => role === 'assistant')) kept.turns = [...kept.turns ?? [], { role: 'assistant', content: answer, time: Date.now() }];
    return JSON.stringify(kept);
}

/** The chapters of a folder of saved starts that can be played from there. */
export const savedIn = (folder) => existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.seen.json.gz')).map(name => name.slice(0, -'.seen.json.gz'.length)) : [];

/**
 * Saves the start of a chapter while the day goes on.
 * @param {string} folder @param {string} chapter - its id. @param {Object} describes - the world, with the chapters that have begun.
 * @param {{memory: string, last_answer: string, seen: Object[]}} bot - the file in which it keeps the conversation and goal, the last thing the model said, and all that the mod told it.
 */
export async function saveStart(folder, chapter, { folder: played, ...describes }, { memory, last_answer, seen }) {
    mkdirSync(folder, { recursive: true });
    const remembered = existsSync(memory) ? withAnswer(readFileSync(memory, 'utf8'), last_answer) : null;
    if (!remembered) return; // it was only just told what to do, as in the first chapter, which begins with the day
    const land = landOnly(seen);
    await driver('save_world');
    const file = path.join(folder, `${chapter}.tgz`);
    // not at once with everything else, or the bot would hear nothing from the game meanwhile
    const code = await new Promise(resolve => {
        spawn('tar', ['-czf', path.basename(file), '--exclude', 'session.lock', '-C', path.relative(folder, path.join(saves, played)), '.'], { cwd: folder, stdio: 'inherit' }).on('exit', resolve).on('error', () => resolve(-1));
    });
    // 1 of GNU tar is "file changed as we read it": the game goes on, and the archive is whole. Any other tar means an error by it
    if (code !== 0 && !(code === 1 && process.platform === 'linux')) throw new Error(`The start of ${chapter} was not saved: tar ended with ${code}`);
    writeFileSync(path.join(folder, `${chapter}.seen.json.gz`), gzipSync(JSON.stringify(land)));
    writeFileSync(path.join(folder, `${chapter}.json`), JSON.stringify({ ...describes, chapter, memory: remembered, file: hashOf(file) }, null, 1));
}

/** Makes the starts of one day those that chapters are played from. @param {Object} day - of days.js. */
export function keepStarts(folder, world, { chapters, spans, result }) {
    const to = starts_folder(world);
    rmSync(to, { recursive: true, force: true });
    mkdirSync(to, { recursive: true });
    const whole = savedIn(folder);
    for (const name of readdirSync(folder)) if (whole.includes(name.split('.')[0])) cpSync(path.join(folder, name), path.join(to, name));
    chapters.forEach((chapter, i) => {
        const file = path.join(to, `${chapter}.json`);
        // how it went on there, to compare with
        writeFileSync(file, JSON.stringify({ ...existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}, ended: chapters[i + 1] ? `went on to ${chapters[i + 1]}` : result, seconds: spans[i] }, null, 1));
    });
}

/** @returns {{world: string, memory: string, seen: Object[]}} world is the name for open() of world.js. */
export function startOf(world, chapter) {
    const file = path.join(starts_folder(world), chapter);
    if (!savedIn(starts_folder(world)).includes(chapter)) throw new Error(`The start of ${chapter} is not saved. Play whole days with --starts first. A chapter that did not come in the best of them has none.`);
    return { world: `starts/${world}/${chapter}`, memory: JSON.parse(readFileSync(`${file}.json`, 'utf8')).memory, seen: JSON.parse(gunzipSync(readFileSync(`${file}.seen.json.gz`))) };
}

/** Tells the bot again what it had seen, or it would look for a way that it knows. */
export async function giveBack({ seen }) {
    let world = null;
    await until('the state of the game', () => (world = relay.from_mod.findLast(({ message }) => message.event === 'state')?.message.world), 30);
    // each copy of a world has its own name
    for (const land of seen) tellAgent(JSON.stringify({ ...land, world }));
}
