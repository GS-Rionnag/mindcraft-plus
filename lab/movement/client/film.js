// Films the test client, and nothing else on the screen, while it plays the best plain sprint and the best tape in the low
// corridor. The pictures come from the game itself, one a tick, and are put side by side with ffmpeg.
//
// node C:/Users/giris/.orca/bots/mindcraft/skills/client-slot/client-slot.mjs -- node lab/movement/client/film.js out.mp4
//     --again     only makes the film again, from pictures that are still there after it failed

import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { sleep } from '../../../tests/client/lib/checks.js';
import { server, tap } from '../../../tests/client/lib/game.js';
import { build } from '../courses.js';
import { RESULTS } from '../train.js';
import { Client, FLOOR_Y, pictures } from './real.js';
import { HUMAN } from '../../../src/body/human.js';

const F5 = 294;

const best = (set) => JSON.parse(readFileSync(path.join(RESULTS, `${set}.json`), 'utf8')).filter(run => run.course === 'low').sort((a, b) => a.best.score - b.best.score)[0].best;
const remove = (name) => { for (const file of readdirSync(pictures)) if (file.startsWith(name)) rmSync(path.join(pictures, file)); };

/** Puts the pictures of two or three [name, {ticks}, title] side by side in one film, and removes them. */
export function sideBySide(takes, out) {
    const label = (text, ticks) => `drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':text='${text}  ${(ticks / 20).toFixed(1)} s':x=20:y=h-46:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=8`;
    const inputs = takes.flatMap(([name]) => ['-framerate', '20', '-i', path.join(pictures, `${name}%05d.png`)]);
    // the shorter one stands still on its last picture until the other is there too
    const stay = 'tpad=stop_mode=clone:stop_duration=60', long = Math.max(...takes.map(([, { ticks }]) => ticks)) / 20 + 1.5;
    const each = takes.map(([, { ticks }, title], i) => `[${i}]${label(title, ticks)},${stay}[v${i}]`).join(';');
    const filter = `${each};${takes.map((_, i) => `[v${i}]`).join('')}hstack=inputs=${takes.length}:shortest=1,scale=${takes.length * 800}:-2`;
    const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', filter, '-t', long.toFixed(2), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', out], { encoding: 'utf8' });
    if (made.status !== 0) throw new Error(made.stderr || String(made.error));
    for (const [name] of takes) remove(name);
    console.log('Made', out);
}

async function main() {
    const out = path.resolve(process.argv[2]);
    const takes = [['lab-before-', best('plain'), 'BEFORE - best plain sprint'], ['lab-after-', best('free'), 'AFTER - best run it found']];
    if (process.argv.includes('--again')) {
        sideBySide(takes, out);
        return;
    }
    const client = new Client();
    try {
        await client.open();
        await client.link.ask('release'); // or the key that shows the player from behind would stop the bot, as it should
        await tap(F5);
        await client.link.ask('take', { driver: 'movement lab', human: HUMAN });
        await client.build(build('low'));
        // a stripe every 5 blocks, to see how fast it goes
        for (let z = 6; z < 42; z += 5) await server(`fill 1 ${FLOOR_Y - 1} ${z} 3 ${FLOOR_Y - 1} ${z} red_concrete`);
        await sleep(11000); // what stands in the chat fades
        for (const [name, tape] of takes) {
            await client.toStart();
            await client.film(name);
            const { same_keys } = await client.tape(tape);
            await client.film(null);
            console.log(name, 'keys as on the tape:', same_keys);
        }
        await sleep(3000); // the last pictures are still being written
    } finally {
        await client.close();
    }
    sideBySide(takes, out);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
