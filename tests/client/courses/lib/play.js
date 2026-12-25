// Plays one course with one candidate in the test client. The course is built, run and scored by the code of
// tests/challenges, which talks to a server's console: here that is the console of the client's own world.

import { Cell } from '../../../challenges/lib/cell.js';
import { runJob, scoreRun } from '../../../challenges/lib/job.js';
import { NORMAL_RATE, errorOf } from './report.js';
import { mean } from './stats.js';
import { sleep } from '../../lib/checks.js';
import { driver, status } from '../../lib/game.js';
import { relay } from '../../lib/relay.js';

export const PLAYER = 'TestOwner';

/** The console of the test client's world, with the one function of tests/challenges/lib/rcon.js that courses need. */
export const world_console = {
    async run(command) {
        return (await driver('console', { command })).text;
    },
};

// every run has a place of its own, far from the last. A bot that remembers what it saw would else know a course the
// second time, or believe in blocks of the one before
let places = 0;
const nextPlace = () => [4000 + 256 * places++, 230, 4000];

/** The course as runJob is to see it: shorter in seconds when the world runs faster, and over when the bot gives up. */
function courseFor(course, candidate, speed) {
    const copy = { ...course, settle: (course.settle ?? 1) / speed };
    Object.defineProperty(copy, 'timeout', { get: () => candidate.gave_up ? 0 : course.timeout / speed, enumerable: true });
    return copy;
}

async function tickTime() {
    const reply = await world_console.run('tick query');
    return Number(reply.match(/Average time per tick: ([\d.]+)/i)?.[1] ?? 0);
}

/**
 * @returns {Promise<{row, trace, reports}>} row is one line of results.json. With an error in it, the run is no
 *   result: the rest of the row may be missing.
 */
export async function play({ course, candidate, repeat, template, tick_rate = NORMAL_RATE }) {
    const began = Date.now();
    const speed = tick_rate / NORMAL_RATE;
    const base = { candidate: candidate.name, course: course.name, repeat };
    const failed = (error) => ({ row: { ...base, error, seconds: Math.round((Date.now() - began) / 1000) }, trace: [], reports: [] });
    try {
        await candidate.ready();
    } catch (error) {
        return failed(`the bot is not there: ${error.message}`);
    }
    const cell = new Cell(world_console, nextPlace());
    candidate.begin();
    relay.from_mod.length = 0;
    const connections = relay.connections;
    const frames = [];
    let playing = true;
    const sampling = (async () => {
        while (playing) {
            frames.push((await status()).fps);
            await sleep(1000);
        }
    })().catch(() => {}); // the game is gone, which the run finds out itself
    try {
        await cell.prepare();
        const job = await runJob({ course: courseFor(course, candidate, speed), repeat, solution: candidate, agent: PLAYER, cell, template });
        const motion = await candidate.motion;
        await candidate.rest();
        const mspt = await tickTime();
        // the focus coming and going does not disturb the bot. It does so by itself when another game closes
        const stopped = relay.from_mod.find(({ message }) => message.event === 'control' && !message.bot && ['input', 'key', 'command'].includes(message.reason));
        const { trace, reports, solution: _, agent: __, ...result } = job;
        if (speed !== 1) {
            for (const key of ['time', 'still']) result[key] = Math.round(result[key] * speed * 10) / 10;
            result.score = scoreRun(result, course);
        }
        if (candidate.gave_up && !result.success) result.note = `gave up after ${result.attempts} tries. ${result.note}`;
        result.time = Math.min(result.time, course.timeout);
        const error = errorOf(result, { connections: relay.connections - connections, fps: mean(frames), mspt, rate: tick_rate,
            touched: stopped?.message.reason });
        return {
            row: { ...base, ...result, turned: motion?.turned ?? null, nods: motion?.nods ?? null, jitter: motion?.jitter ?? null, error, seconds: Math.round((Date.now() - began) / 1000), fps: Math.round(mean(frames)), mspt },
            trace: trace.map(([t, x, y, z]) => [t, x - cell.origin[0], y - cell.origin[1], z - cell.origin[2]].map(n => Math.round(n * 10) / 10)),
            reports,
        };
    } catch (error) {
        await candidate.stop(); // whatever it is doing, it is not to do it in the next course
        return failed(`the runner failed: ${error.message}`);
    } finally {
        playing = false;
        await sampling;
        await cell.unload().catch(() => {});
    }
}
