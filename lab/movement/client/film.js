// Films the test client, and nothing else on the screen, while it plays the best plain sprint and the best tape in the low
// corridor. The pictures come from the game itself, one a tick, and are put side by side with ffmpeg.
//
// node C:/Users/giris/.orca/bots/mindcraft/skills/client-slot/client-slot.mjs -- node lab/movement/client/film.js out.mp4

import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { sleep } from '../../../tests/client/lib/checks.js';
import { tap } from '../../../tests/client/lib/game.js';
import { build } from '../courses.js';
import { RESULTS } from '../train.js';
import { Client, pictures } from './real.js';

const F5 = 294;

const best = (set) => JSON.parse(readFileSync(path.join(RESULTS, `${set}.json`), 'utf8')).filter(run => run.course === 'low').sort((a, b) => a.best.score - b.best.score)[0].best;
const remove = (name) => { for (const file of readdirSync(pictures)) if (file.startsWith(name)) rmSync(path.join(pictures, file)); };

async function main() {
    const out = path.resolve(process.argv[2]);
    const client = new Client();
    const takes = [['lab-before-', best('plain'), 'BEFORE - best plain sprint'], ['lab-after-', best('free'), 'AFTER - best run it found']];
    try {
        await client.open();
        await client.link.ask('release'); // or the key that shows the player from behind would stop the bot, as it should
        await tap(F5);
        await client.link.ask('take', { driver: 'movement lab' });
        await client.build(build('low'));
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
    const label = (text, ticks) => `drawtext=font=Arial:text='${text}  ${(ticks / 20).toFixed(1)} s':x=20:y=h-46:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=8`;
    const inputs = takes.flatMap(([name]) => ['-framerate', '20', '-i', path.join(pictures, `${name}%05d.png`)]);
    // the shorter one stands still on its last picture until the other is there too
    const filter = `[0]${label(takes[0][2], takes[0][1].ticks)}[a];[1]${label(takes[1][2], takes[1][1].ticks)},tpad=stop_mode=clone:stop_duration=10[b];[a][b]hstack=shortest=1,scale=1600:-2`;
    const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', filter, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', out], { encoding: 'utf8' });
    if (made.status !== 0) throw new Error(made.stderr || String(made.error));
    for (const [name] of takes) remove(name);
    console.log('Made', out);
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
