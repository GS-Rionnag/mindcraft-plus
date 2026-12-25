// Films the test client, and nothing else on the screen, while the bot glances at a cow and hits a husk on its way.
// The pictures come from the game itself, one a tick, and ffmpeg puts them together.
//
// Usage: node tests/client/film_passing.js out.mp4        through the queue for test windows
//        ... --again    only makes the film anew, from the pictures of a run that is over

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { connected, startAgent } from './lib/agent.js';
import { killAll, sleep } from './lib/checks.js';
import { driver, endGame, focus, newWorld, removeWorld, server, startGame, tap } from './lib/game.js';
import { connectApp } from './lib/outside.js';
import { game, temp } from './lib/places.js';
import { startRelay } from './lib/relay.js';
import { bringHusks, kill, summon } from './topics/passing.js';
import { build, goThere } from './topics/travel.js';

const F5 = 294;
const pictures = path.join(game, 'screenshots');
const list = path.join(game, 'film-passing.json');
const COW = { to: [0, 0, 40], build: [summon('cow', 3, 20), 'fill -1 -1 -1 1 -1 44 oak_planks'] };
const FAR_COW = { to: [0, 0, 40], build: [summon('cow', -6, 22), 'fill -1 -1 -1 1 -1 44 oak_planks'] };
const EMPTY = { to: [0, 0, 40], build: ['fill -1 -1 -1 1 -1 44 oak_planks'] };
const HUSK = { to: [0, 0, 40], build: ['fill -1 -1 -1 1 -1 44 oak_planks'] };
const TRIES = 4;
// the pictures shown again slowly, by what is done
const SLOWLY = { look: [45, 105], hit: [55, 115] };
// name, course, whether from behind, what to do beside the walk, and the caption
const TAKES = [
    ['run', EMPTY, false, null, 'runs with its eyes ahead'],
    ['look', COW, false, 'look', 'a glance at the cow, by its eyes'],
    ['look-behind', COW, true, 'look', 'the same, from behind'],
    ['far', FAR_COW, false, 'look', 'a cow further to the side'],
    ['far-behind', FAR_COW, true, 'look', 'the same, from behind'],
    ['hit', HUSK, false, 'hit', 'one hit in passing, by its eyes'],
    ['hit-behind', HUSK, true, 'hit', 'the same, from behind'],
];

const clean = (name) => { for (const file of readdirSync(pictures)) if (new RegExp(`^passing-${name}-\\d+\\.png$`).test(file)) rmSync(path.join(pictures, file)); };

/** Films one walk. What did not come off is filmed again, and it says how often. */
async function take(app, [name, course, , what]) {
    for (let i = 1; i <= TRIES; i++) {
        await kill();
        await server('difficulty peaceful');
        const { origin, to } = await build(course);
        await server('effect clear @a');
        await server('effect give @a instant_health 1 5 true');
        let more = what === 'look' ? { watch: { entity_type: 'cow' } } : {};
        if (what === 'hit') {
            await server('difficulty easy');
            await server('item replace entity @a hotbar.0 with iron_sword');
            more = { hit: await bringHusks(origin, [[1, 27]]) };
        } else await server('clear @a');
        await driver('film', { name: `passing-${name}-` });
        const { answer: { text } } = await goThere(app, { block_loc: to }, 40, 1, more);
        await driver('film');
        const came_off = text.includes('DONE') && (what !== 'look' || text.includes('You glanced at')) && (text.match(/You hit /g)?.length ?? 0) === (more.hit?.length ?? 0);
        console.log(`${name}, try ${i}: ${came_off ? 'as wanted' : 'NOT as wanted'}. ${text.replaceAll('\n', ' ')}`);
        if (came_off) return;
        await sleep(2000); // the last pictures are still being written
        if (i < TRIES) clean(name);
    }
}

async function play() {
    startRelay();
    startAgent([]);
    try {
        await startGame();
        await newWorld();
        await connected();
        await focus();
        await server('gamerule send_command_feedback false');
        await server('time set noon');
        await server('gamerule advance_time false');
        const app = await connectApp();
        await sleep(6000); // what stands in the chat fades
        for (const behind of [false, true]) {
            if (behind) {
                await app.call('stop'); // or the owner's key would stop the bot, as it should
                await tap(F5);
            }
            for (const one of TAKES.filter(([, , from_behind]) => from_behind === behind)) await take(app, one);
        }
        await sleep(3000); // the last pictures are still being written
        writeFileSync(list, JSON.stringify({ made: Date.now() }));
        await app.close();
    } finally {
        endGame();
        killAll();
        await sleep(500);
        removeWorld();
        rmSync(temp, { recursive: true, force: true });
    }
}

function ffmpeg(args) {
    const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-threads', '3', ...args], { encoding: 'utf8' });
    if (made.status !== 0) throw new Error(made.stderr || String(made.error));
}

/** Two takes side by side, each with its caption, then all pairs one after the other. The last one is alone. */
function put(out) {
    const parts = [];
    const label = (text) => `drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':text='${text}':x=20:y=45:fontsize=28:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=8`;
    const add = (takes, rate, from, to, more) => {
        const inputs = takes.flatMap(([name]) => ['-framerate', String(rate), '-start_number', String(from), '-i', path.join(pictures, `passing-${name}-%05d.png`)]);
        const side = (i) => `[${i}]scale=960:540,${label(takes[i][4] + more)},tpad=stop_mode=clone:stop_duration=60[s${i}]`;
        const part = path.join(game, `film-passing-${parts.length}.mp4`);
        ffmpeg([...inputs, '-filter_complex', `${side(0)};${side(1)};[s0][s1]hstack,scale=1600:-2`, '-t', String((to - from) / rate), '-r', '20', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '25', part]);
        parts.push(part);
    };
    for (const names of [['look', 'look-behind'], ['far', 'far-behind'], ['hit', 'hit-behind']]) {
        const takes = names.map(name => TAKES.find(([other]) => other === name));
        const longest = Math.max(...names.map(name => readdirSync(pictures).filter(file => new RegExp(`^passing-${name}-\\d+\\.png$`).test(file)).length));
        add(takes, 20, 0, longest, '');
        add(takes, 5, ...SLOWLY[takes[1][3]], ' (4 times slower)');
    }
    const all = path.join(game, 'film-passing.txt');
    writeFileSync(all, parts.map(part => `file '${part.replaceAll('\\', '/')}'`).join('\n'));
    ffmpeg(['-f', 'concat', '-safe', '0', '-i', all, '-c', 'copy', out]);
    for (const file of [...parts, all]) rmSync(file);
    console.log('Made', out);
}

async function main() {
    const out = path.resolve(process.argv[2]);
    if (!process.argv.includes('--again')) {
        if (existsSync(pictures)) for (const file of readdirSync(pictures)) if (file.startsWith('passing-') && /-\d{5}\.png$/.test(file)) rmSync(path.join(pictures, file));
        await play();
    } else console.log('From the pictures of', new Date(JSON.parse(readFileSync(list, 'utf8')).made).toString());
    put(out);
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
