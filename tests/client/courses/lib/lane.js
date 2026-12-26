// The process of one game. run.js starts one for each (games.js) and tells it what to play. It ends with run.js.

import process from 'node:process';
import { whenStarted } from '../../lib/checks.js';
import { about, checked, part } from '../../lib/wall.js';
import { suiteOf } from './suites.js';

// the game and the bots are processes of their own, and go on when this one is killed
whenStarted((pid, runs) => { if (process.connected) process.send({ [runs ? 'started' : 'gone']: pid }); });

let game = null;
let work = Promise.resolve();
let ending = false;
const suites = new Map();

async function play({ suite, course, tell, ...job }) {
    const key = JSON.stringify(suite);
    if (!suites.has(key)) suites.set(key, await suiteOf(suite));
    const { courses, settings } = suites.get(key);
    const played = courses.find(({ name }) => name === course);
    if (!tell) return game.play({ ...job, settings, course: played });
    const name = course.replaceAll('_', ' ').replace(/\.\d+$/, '');
    about(tell.about);
    part({ n: tell.n, of: tell.of, name, about: played.about, attempt: tell.attempt, commit: tell.commit });
    const result = await game.play({ ...job, settings, course: played });
    const { row } = result;
    if (!row.error) checked(`${name}${tell.attempt ? `, version ${row.candidate}` : ''}`, row.success, row.success ? `there in ${row.time.toFixed(1)} s` : row.note);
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
