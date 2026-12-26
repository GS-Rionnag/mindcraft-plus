// What a day spent its questions on, to compare one way of asking with another:
//   node tests/client/courses/big/questions.js results/<name>/recordings [the thing it should have, stone_sword]
// tests/unit/samples/claude_day_1.json is the first day with Claude, for the tests.

import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { list, readRecording } from '../../recording/store.js';

/** Commands that change nothing in the game: they ask for what could be told with each question. */
const LOOKS = new Set(['nearbyBlocks', 'stats', 'inventory', 'entities', 'craftable', 'getCraftingPlan', 'savedPlaces', 'searchWiki', 'help']);

/**
 * @param {Object[]} events - of a recording, or a sample of them. @param {string} thing - which it should make
 * @returns {{all, until, looked, shortened, silent, failed, commands: Object}} numbers of questions: until it had the thing, or null, and those that
 *   only looked, shortened the conversation, had an answer without a command, or had none. commands: how often each was given
 */
export function countQuestions(events, thing = 'stone_sword') {
    const count = { all: 0, until: null, looked: 0, shortened: 0, silent: 0, failed: 0, commands: {} };
    let gave = false; // whether the last answer had a command
    let asked = false;
    const ended = () => { if (asked && !gave) count.silent++; };
    for (const { kind, text, data } of events) {
        if (kind === 'question') {
            count.all++;
            if (text === 'shorten the conversation') { // it goes on beside the others, and never has a command
                count.shortened++;
                continue;
            }
            ended();
            asked = true;
            gave = false;
        } else if (kind === 'answer' && data?.failed) {
            count.failed++;
            gave = true;
        } else if (kind === 'task') {
            gave = true;
            count.commands[data.name] = (count.commands[data.name] ?? 0) + 1;
            if (LOOKS.has(data.name)) count.looked++;
        } else if (kind === 'report' && new RegExp(`You crafted \\d+ ${thing}\\b`).test(text)) count.until ??= count.all;
    }
    ended();
    return count;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
    if (!process.argv[2]) throw new Error('Name a folder with recordings.');
    const thing = process.argv[3] ?? 'stone_sword';
    for (const dir of list(path.resolve(process.argv[2]))) {
        const { all, until, looked, shortened, silent, failed, commands } = countQuestions(readRecording(dir).events, thing);
        console.log(`${path.basename(dir)}: ${all} questions, ${until === null ? `never had ${thing}` : `${until} until it had ${thing}`}, ${looked} only looked, ${shortened} shortened the conversation, ${silent} without a command, ${failed} without an answer`);
        console.log(`  ${Object.entries(commands).sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name} ${n}`).join(', ')}`);
    }
}
