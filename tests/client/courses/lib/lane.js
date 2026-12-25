// The process of one game. run.js starts one for each (games.js) and tells it what to play. It ends with run.js.

import process from 'node:process';
import { about, checked, part } from '../../lib/wall.js';
import { suiteOf } from './suites.js';

let game = null;
let work = Promise.resolve();
let ending = false;
const suites = new Map();

/** @param {{n, of, versions, attempt, commit}} page - which run of how many it is, and how the version stands, for the page that shows running tests. */
async function play({ suite, course: name, page = null, ...job }) {
    const key = JSON.stringify(suite);
    if (!suites.has(key)) suites.set(key, await suiteOf(suite));
    const { courses, settings } = suites.get(key);
    const course = courses.find(entry => entry.name === name);
    if (page) {
        about(page.versions > 1 ? `${page.versions} versions of the bot play the same practice courses, to see which is better` : 'The bot plays practice courses, and gets a score for each');
        part({ n: page.n, of: page.of, name: name.replaceAll('_', ' '), about: course.about, attempt: page.attempt, commit: page.commit });
    }
    const result = await game.play({ ...job, settings, course });
    const { row } = result;
    if (page) checked(`${name.replaceAll('_', ' ')}${page.versions > 1 ? `, version ${row.candidate}` : ''}`, !row.error && !!row.success, row.error ?? `${row.seconds} s, score ${row.score}`);
    return result;
}

async function begin(options) {
    const { [options.stand_in ? 'StandIn' : 'OneGame']: Game } = await import(options.stand_in ? './stand_in.js' : './one_game.js');
    game = new Game(options);
}

/** Closes everything it started, whatever it is doing. */
async function end() {
    if (ending) return;
    ending = true;
    const logs = await game?.close().catch(error => ({ runner: error.stack }));
    if (process.connected) await new Promise(resolve => { process.send({ logs }, resolve); });
    process.exit(0);
}

process.on('message', ({ options, job, stop }) => {
    if (stop) return void end();
    work = work.then(async () => {
        if (options) return begin(options);
        const result = await play(job).catch(error => ({ row: { candidate: job.code.name, course: job.course, repeat: job.repeat, error: `the runner failed: ${error.stack}`, seconds: 0 } }));
        if (!ending) process.send({ result });
    });
});
process.on('disconnect', end); // run.js is gone
process.on('SIGINT', () => {}); // run.js gets it too, and says when to stop
