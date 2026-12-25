// How it follows somebody out of sight, with their name tag on the screen and without: seconds behind, stops and degrees turned.
//
//   node tests/unit/tag_numbers.js [--times 10] [--trace] [scene ...]

import { spawn } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { SCENES, play } from './helpers/tag_scenes.js';

const args = process.argv.slice(2);
const at = args.indexOf('--times');
const times = at < 0 ? 10 : Number(args.splice(at, 2)[1]);
const trace = args.includes('--trace');
const names = args.filter(arg => !arg.startsWith('--'));
const mean = (list) => list.length ? (list.reduce((a, b) => a + b, 0) / list.length).toFixed(1) : '-';

async function numbers(name) {
    for (const tags of [false, true]) {
        const runs = [];
        for (let i = 0; i < times; i++) runs.push(await play(name, { tags, chance: times < 2 ? 0 : i / (times - 1) - 0.5 }));
        const there = runs.filter(run => run.behind !== null);
        console.log(`${name.padEnd(22)} ${tags ? 'tag   ' : 'no tag'} with them ${String(there.length).padStart(2)} of ${times}, after ${mean(there.map(run => run.behind)).padStart(4)} s, ` +
            `stops ${mean(runs.map(run => run.stops))}, turned ${mean(runs.map(run => run.turned))}, lost ${runs.filter(run => run.lost).length}`);
        if (trace) for (const run of runs) console.log(run.message, '\n' + run.trace.filter((_, i) => i % 10 === 0).map((row, i) => `${i / 2} ${row.join(' ')}`).join('\n'));
    }
}

const failed = (error) => {
    console.error(error);
    process.exitCode = 1;
};

const scenes = names.length ? names : Object.keys(SCENES);
if (scenes.length === 1) {
    numbers(scenes[0]).catch(failed);
} else { // each in a process of its own, as many at once as there are
    for (const name of scenes) {
        spawn(process.execPath, [fileURLToPath(import.meta.url), '--times', String(times), ...trace ? ['--trace'] : [], name], { stdio: 'inherit' })
            .on('exit', code => { if (code) process.exitCode = code; });
    }
}
